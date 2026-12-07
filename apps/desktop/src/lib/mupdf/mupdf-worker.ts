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
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    rgba[j] = rgb[i];
    rgba[j + 1] = rgb[i + 1];
    rgba[j + 2] = rgb[i + 2];
    rgba[j + 3] = 255; // fully opaque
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
methods.drawPageBitmap = (docId: number, pageIndex: number, dpi: number) =>
  createImageBitmap(methods.drawPage(docId, pageIndex, dpi) as ImageData);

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
