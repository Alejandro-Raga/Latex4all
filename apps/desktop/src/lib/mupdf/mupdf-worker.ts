import type { PDFDocument } from "mupdf";
import { toTextLayer, withCharEdges } from "./structured-text";
import type { PdfMark } from "@/lib/annotations/pdf-placement";
import { addHighlightAnnotations, readPageChars } from "./pdf-annotations";

type MupdfModule = typeof import("mupdf");

type MupdfWasmModuleConfig = {
  locateFile?: (path: string) => string;
};

const wasmModuleConfig = ((
  globalThis as typeof globalThis & {
    $libmupdf_wasm_Module?: MupdfWasmModuleConfig;
  }
).$libmupdf_wasm_Module ??= {});

// In Vite dev, requests for /node_modules/.../mupdf-wasm.wasm can fall back to
// index.html. Pointing MuPDF at Vite's @fs URL keeps worker startup on the
// actual binary during local development without changing packaged builds.
if (import.meta.env.DEV) {
  const devWasmUrl = `/@fs/${__MUPDF_WASM_FS_PATH__}`;
  wasmModuleConfig.locateFile = (path: string) => {
    if (path.endsWith("mupdf-wasm.wasm")) {
      return devWasmUrl;
    }
    return path;
  };
}

const mupdf: MupdfModule = await import("mupdf");

const documentMap = new Map<number, PDFDocument>();
let nextDocId = 1;

const methods: Record<string, (...args: any[]) => any> = {};

methods.openDocument = (buffer: ArrayBuffer, magic: string): number => {
  const docId = nextDocId++;
  const doc = mupdf.Document.openDocument(
    buffer,
    magic,
  ) as unknown as PDFDocument;
  documentMap.set(docId, doc);
  return docId;
};

methods.closeDocument = (docId: number): void => {
  const doc = documentMap.get(docId);
  if (doc) {
    documentMap.delete(docId);
  }
  for (const key of [...pageCache.keys()])
    if (key.startsWith(`${docId}:`)) pageCache.delete(key);
};

/**
 * Pages loaded lately, kept (a page drawn again — scrolled past, zoomed,
 * its part in view drawn sharper — isn't loaded again each time).
 */
const DOCUMENT_CLOSED = "document closed";

const pageCache = new Map<string, ReturnType<PDFDocument["loadPage"]>>();
function pageOf(docId: number, pageIndex: number) {
  const key = `${docId}:${pageIndex}`;
  let page = pageCache.get(key);
  if (page) {
    pageCache.delete(key);
  } else {
    const doc = documentMap.get(docId);
    // Closed while this draw waited its turn (a new build of the PDF, or
    // another document opened): nothing to draw, and no fault.
    if (!doc) throw new Error(DOCUMENT_CLOSED);
    page = doc.loadPage(pageIndex);
  }
  pageCache.set(key, page);
  while (pageCache.size > 12) {
    const first = pageCache.keys().next().value as string;
    pageCache.delete(first);
  }
  return page;
}

/**
 * A page, or an area of it (`area`, in points from its top left), drawn at
 * `dpi` straight into a picture ready to show: an opaque RGBA pixmap
 * (cleared white, the page drawn on it), no pixel turned from RGB to RGBA
 * one by one. An area is what's in view of a page zoomed in: drawn sharp
 * at any zoom, and quickly, being only that much.
 */
methods.drawPageArea = (
  docId: number,
  pageIndex: number,
  dpi: number,
  area: [number, number, number, number] | null,
  recolor?: { paper: number[]; ink: number[] },
) => {
  const page = pageOf(docId, pageIndex);
  const scale = dpi / 72;
  const matrix = mupdf.Matrix.scale(scale, scale);
  const b = page.getBounds();
  const [x0, y0, x1, y1] = area
    ? [b[0] + area[0], b[1] + area[1], b[0] + area[2], b[1] + area[3]]
    : b;
  const box: [number, number, number, number] = [
    Math.floor(x0 * scale),
    Math.floor(y0 * scale),
    Math.ceil(x1 * scale),
    Math.ceil(y1 * scale),
  ];
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, box, true);
  pixmap.clear(255);
  const device = new mupdf.DrawDevice(mupdf.Matrix.identity, pixmap);
  page.run(device, matrix);
  device.close();
  const w = pixmap.getWidth();
  const h = pixmap.getHeight();
  // A copy (the pixmap's own pixels are in the module's memory).
  const rgba = new Uint8ClampedArray(pixmap.getPixels());
  pixmap.destroy();
  if (recolor) {
    const [pr, pg, pb] = recolor.paper;
    const [ir, ig, ib] = recolor.ink;
    for (let j = 0; j < rgba.length; j += 4) {
      const r = rgba[j];
      const g = rgba[j + 1];
      const bl = rgba[j + 2];
      const l = (r * 299 + g * 587 + bl * 114) / 255000;
      const grey = l * 255;
      rgba[j] = ir + (pr - ir) * l + (r - grey);
      rgba[j + 1] = ig + (pg - ig) * l + (g - grey);
      rgba[j + 2] = ib + (pb - ib) * l + (bl - grey);
    }
  }
  return createImageBitmap(new ImageData(rgba, w, h));
};

methods.countPages = (docId: number): number => {
  const doc = documentMap.get(docId)!;
  return doc.countPages();
};

methods.getPageSize = (
  docId: number,
  pageIndex: number,
): { width: number; height: number } => {
  const doc = documentMap.get(docId)!;
  const page = doc.loadPage(pageIndex);
  const bounds = page.getBounds();
  return {
    width: bounds[2] - bounds[0],
    height: bounds[3] - bounds[1],
  };
};

methods.getAllPageSizes = (
  docId: number,
): { width: number; height: number }[] => {
  const doc = documentMap.get(docId)!;
  const count = doc.countPages();
  const sizes: { width: number; height: number }[] = [];
  for (let i = 0; i < count; i++) {
    const page = doc.loadPage(i);
    const bounds = page.getBounds();
    sizes.push({
      width: bounds[2] - bounds[0],
      height: bounds[3] - bounds[1],
    });
  }
  return sizes;
};

methods.drawPage = (
  docId: number,
  pageIndex: number,
  dpi: number,
  /** Two colors to draw it in (paper and ink, RGB): every shade of the
   *  page goes between them, as on a two-tone e-reader. */
  recolor?: { paper: number[]; ink: number[] },
): ImageData => {
  const doc = documentMap.get(docId)!;
  const page = doc.loadPage(pageIndex);
  const scale = dpi / 72;
  const matrix = mupdf.Matrix.scale(scale, scale);
  // alpha=false so the PDF's white background is rendered opaquely (RGB, 3 bytes/pixel)
  const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, true);
  const w = pixmap.getWidth();
  const h = pixmap.getHeight();
  const rgb = pixmap.getPixels();
  pixmap.destroy();
  // Convert RGB (3 bytes/pixel) → RGBA (4 bytes/pixel) for ImageData
  const rgba = new Uint8ClampedArray(w * h * 4);
  if (recolor) {
    const [pr, pg, pb] = recolor.paper;
    const [ir, ig, ib] = recolor.ink;
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      const r = rgb[i];
      const g = rgb[i + 1];
      const b = rgb[i + 2];
      // How light this pixel is (0 ink … 1 paper): black and white and the
      // greys between take the two colors.
      const l = (r * 299 + g * 587 + b * 114) / 255000;
      // Its color apart from that lightness (a blue link, a red mark, a
      // figure) is kept on top, so colored text stays colored.
      const grey = l * 255;
      rgba[j] = ir + (pr - ir) * l + (r - grey);
      rgba[j + 1] = ig + (pg - ig) * l + (g - grey);
      rgba[j + 2] = ib + (pb - ib) * l + (b - grey);
      rgba[j + 3] = 255;
    }
  } else {
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      rgba[j] = rgb[i];
      rgba[j + 1] = rgb[i + 1];
      rgba[j + 2] = rgb[i + 2];
      rgba[j + 3] = 255; // fully opaque
    }
  }
  return new ImageData(rgba, w, h);
};

methods.getPageText = (docId: number, pageIndex: number): unknown => {
  const doc = documentMap.get(docId)!;
  const page = doc.loadPage(pageIndex);
  const stext = page.toStructuredText("preserve-whitespace");
  const raw = JSON.parse(stext.asJSON());
  // Each character's edges too, per line, one entry per UTF-16 unit.
  const edges: [number, number][][] = [];
  stext.walk({
    beginLine: () => {
      edges.push([]);
    },
    onChar: (c: string, _o: unknown, _f: unknown, _s: number, q: number[]) => {
      const x0 = Math.min(q[0], q[2], q[4], q[6]);
      const x1 = Math.max(q[0], q[2], q[4], q[6]);
      const box: [number, number] = [
        Math.round(x0 * 10) / 10,
        Math.round(x1 * 10) / 10,
      ];
      for (let i = 0; i < c.length; i++) edges[edges.length - 1]?.push(box);
    },
  });
  return withCharEdges(toTextLayer(raw), edges);
};

/** Every character with its box, for placing highlights over the page. */
methods.getPageChars = (docId: number, pageIndex: number): unknown => {
  const doc = documentMap.get(docId)!;
  return readPageChars(doc.loadPage(pageIndex));
};

/** A copy of a PDF with highlights and notes written in, for export. */
methods.addAnnotations = (pdf: ArrayBuffer, marks: PdfMark[]): ArrayBuffer => {
  const out = addHighlightAnnotations(mupdf, new Uint8Array(pdf), marks);
  return out.buffer.slice(
    out.byteOffset,
    out.byteOffset + out.byteLength,
  ) as ArrayBuffer;
};

methods.getPageLinks = (docId: number, pageIndex: number): unknown[] => {
  const doc = documentMap.get(docId)!;
  const page = doc.loadPage(pageIndex);
  const links = page.getLinks();
  return links.map((link: any) => {
    const bounds = link.getBounds();
    const uri: string = link.getURI() || "";
    const isExternal: boolean = link.isExternal?.() ?? uri.startsWith("http");
    let href: string;
    if (isExternal) {
      href = uri;
    } else {
      try {
        // Where on the page it points (a bibliography entry, a figure), so
        // following it lands there rather than at the top of the page.
        const dest = doc.resolveLinkDestination?.(uri) as any;
        const resolved =
          dest && typeof dest.page === "number"
            ? dest.page
            : (doc.resolveLink(uri) as any);
        const page =
          typeof resolved === "number"
            ? resolved
            : resolved && typeof resolved.page === "number"
              ? resolved.page
              : null;
        if (page === null) {
          href = uri;
        } else {
          href = `#page=${page + 1}`;
          if (dest && Number.isFinite(dest.y))
            href += `&y=${Math.round(dest.y)}`;
        }
      } catch {
        href = uri;
      }
    }
    return {
      x: bounds[0],
      y: bounds[1],
      w: bounds[2] - bounds[0],
      h: bounds[3] - bounds[1],
      href,
      isExternal,
    };
  });
};

methods.renderThumbnail = (
  docId: number,
  pageIndex: number,
  targetWidth: number,
): ArrayBuffer => {
  const doc = documentMap.get(docId)!;
  const page = doc.loadPage(pageIndex);
  const bounds = page.getBounds();
  const pageWidth = bounds[2] - bounds[0];
  const retinaScale = 2;
  const scale = (targetWidth * retinaScale) / pageWidth;
  const matrix = mupdf.Matrix.scale(scale, scale);
  const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, true);
  const png = pixmap.asPNG();
  pixmap.destroy();
  return png.buffer as ArrayBuffer;
};

/**
 * A page drawn and made ready to paint here, off the page's thread (its
 * thread only paints it): turning the pixels into a picture there took
 * time from touches and scrolling, most of all on the iPad after a zoom.
 */
methods.drawPageBitmap = (
  docId: number,
  pageIndex: number,
  dpi: number,
  recolor?: { paper: number[]; ink: number[] },
) =>
  createImageBitmap(
    methods.drawPage(docId, pageIndex, dpi, recolor) as ImageData,
  );

/**
 * Every place a text is found in a document (case-insensitive, as mupdf
 * searches), page by page: each hit's boxes (one a line it spans), in page
 * points from the top left, and a little of the text around it.
 */
methods.searchDocument = (docId: number, query: string, maxHits = 1000) => {
  const doc = documentMap.get(docId);
  if (!doc || !query.trim()) return [];
  const hits: {
    page: number;
    rects: [number, number, number, number][];
    snippet: string;
  }[] = [];
  const needle = query.trim();
  const lower = needle.toLowerCase();
  for (let i = 0; i < doc.countPages() && hits.length < maxHits; i++) {
    const page = doc.loadPage(i);
    const found = page.search(needle, maxHits - hits.length);
    if (!found.length) continue;
    // The page's text, to show each hit in its words.
    const text = page.toStructuredText().asText().replace(/\s+/g, " ");
    const low = text.toLowerCase();
    let from = 0;
    for (const quads of found) {
      const at = low.indexOf(lower, from);
      from = at < 0 ? from : at + lower.length;
      const snippet =
        at < 0
          ? needle
          : `${at > 50 ? "…" : ""}${text.slice(Math.max(0, at - 50), at + lower.length + 70).trim()}…`;
      hits.push({
        page: i,
        rects: quads.map((q) => {
          const xs = [q[0], q[2], q[4], q[6]];
          const ys = [q[1], q[3], q[5], q[7]];
          return [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ] as [number, number, number, number];
        }),
        snippet,
      });
    }
  }
  return hits;
};

/**
 * The document's table of contents, when it has one: each entry's title,
 * its depth, and where it goes (page index, and how far down in points).
 */
methods.getOutline = (docId: number) => {
  const doc = documentMap.get(docId);
  if (!doc) return [];
  const out: { title: string; depth: number; page: number; y: number }[] = [];
  const walk = (items: ReturnType<typeof doc.loadOutline>, depth: number) => {
    for (const item of items ?? []) {
      let page = item.page ?? -1;
      let y = 0;
      if (item.uri) {
        try {
          const dest = doc.resolveLinkDestination(item.uri);
          page = dest.page ?? page;
          y = Number.isFinite(dest.y) ? dest.y : 0;
        } catch {
          // Only its page, then.
        }
      }
      if (item.title && page >= 0) {
        out.push({ title: item.title.trim(), depth, page, y });
      }
      if (item.down) walk(item.down, depth + 1);
    }
  };
  try {
    walk(doc.loadOutline(), 0);
  } catch {
    return [];
  }
  return out;
};

// RPC message handler
self.onmessage = async (event: MessageEvent) => {
  const [func, id, args] = event.data as [string, number, unknown[]];
  try {
    const result = await methods[func](...args);
    if (typeof ImageBitmap !== "undefined" && result instanceof ImageBitmap) {
      postMessage(["RESULT", id, result], { transfer: [result] });
    } else if (result instanceof ImageData) {
      postMessage(["RESULT", id, result], { transfer: [result.data.buffer] });
    } else if (result instanceof ArrayBuffer) {
      postMessage(["RESULT", id, result], { transfer: [result] });
    } else {
      postMessage(["RESULT", id, result]);
    }
  } catch (error: any) {
    postMessage(["ERROR", id, { name: error.name, message: error.message }]);
  }
};

postMessage(["INIT", 0, Object.keys(methods)]);
