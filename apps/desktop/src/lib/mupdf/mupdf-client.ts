import type {
  StructuredTextData,
  LinkData,
  PageSize,
  WorkerResponse,
} from "./types";
import { createLogger } from "@/lib/debug/logger";
import type { PageChar, PdfMark } from "@/lib/annotations/pdf-placement";

const log = createLogger("mupdf-worker");

export interface MupdfClient {
  openDocument(buffer: ArrayBuffer, magic?: string): Promise<number>;
  closeDocument(docId: number): Promise<void>;
  countPages(docId: number): Promise<number>;
  getPageSize(docId: number, pageIndex: number): Promise<PageSize>;
  getAllPageSizes(docId: number): Promise<PageSize[]>;
  drawPage(docId: number, pageIndex: number, dpi: number): Promise<ImageData>;
  /** Its table of contents, when it has one (see the worker). */
  getOutline(docId: number): Promise<PdfOutlineEntry[]>;
  /** Every place a text is found, page by page (see the worker). */
  searchDocument(docId: number, query: string): Promise<PdfSearchHit[]>;
  /** The page drawn and made into a picture in the worker, ready to paint. */
  drawPageBitmap(
    docId: number,
    pageIndex: number,
    dpi: number,
    recolor?: { paper: number[]; ink: number[] },
  ): Promise<ImageBitmap>;
  /** A page, or an area of it (points from its top left), drawn at `dpi`
   *  (see the worker's drawPageArea). */
  drawPageArea(
    docId: number,
    pageIndex: number,
    dpi: number,
    area: [number, number, number, number] | null,
    recolor?: { paper: number[]; ink: number[] },
    /** A quick first picture: drawn before anything else waiting. */
    quick?: boolean,
  ): Promise<ImageBitmap>;
  getPageText(docId: number, pageIndex: number): Promise<StructuredTextData>;
  getPageLinks(docId: number, pageIndex: number): Promise<LinkData[]>;
  getPageChars(docId: number, pageIndex: number): Promise<PageChar[]>;
  /** `pdf` is transferred to the worker; pass a copy you don't need back. */
  addAnnotations(pdf: ArrayBuffer, marks: PdfMark[]): Promise<ArrayBuffer>;
  renderThumbnail(
    docId: number,
    pageIndex: number,
    targetWidth: number,
  ): Promise<ArrayBuffer>;
  destroy(): void;
}

type PendingRequest = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
};

function createClient(): MupdfClient {
  const worker = new Worker(new URL("./mupdf-worker.ts", import.meta.url), {
    type: "module",
  });

  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let ready: Promise<void>;
  let resolveReady: () => void;
  let rejectReady: (error: Error) => void;

  ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as WorkerResponse;
    const [type, id, payload] = data;

    if (type === "INIT") {
      log.info("Worker initialized");
      resolveReady();
      return;
    }

    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);

    if (type === "RESULT") {
      request.resolve(payload);
    } else if (type === "ERROR") {
      const err = payload as { name: string; message: string };
      request.reject(new Error(`${err.name}: ${err.message}`));
    }
  };

  worker.onerror = (event) => {
    log.error("Worker fatal error", { message: event.message });
    // Nullify singleton so next getMupdfClient() creates a fresh worker
    instance = null;
    // Without this, a failure before the INIT message arrives leaves `ready`
    // permanently pending — every call() through this client would hang
    // forever rather than fail, since the timeout only starts once `ready`
    // resolves. Reject it (harmlessly a no-op if already resolved) and fail
    // out any requests already in flight.
    rejectReady(
      new Error(`MuPDF worker failed to initialize: ${event.message}`),
    );
    for (const [id, request] of pending) {
      pending.delete(id);
      request.reject(new Error(`MuPDF worker crashed: ${event.message}`));
    }
  };

  const CALL_TIMEOUT_MS = 30_000;

  /**
   * One call at a time goes to the worker (it does one thing at a time
   * anyway), the most urgent first: a page's quick first picture (0), then
   * pictures and everything else (1), then text layers and links (2). Sent
   * as they came, a page's text held up the next page's picture.
   */
  const queue: Array<{ level: number; seq: number; send: () => void }> = [];
  let busy = false;
  let seq = 0;
  const pump = () => {
    if (busy || !queue.length) return;
    queue.sort((a, b) => a.level - b.level || a.seq - b.seq);
    busy = true;
    queue.shift()?.send();
  };
  const LATER = new Set(["getPageText", "getPageLinks", "getPageChars"]);

  function call(method: string, ...args: unknown[]): Promise<any> {
    return callAt(LATER.has(method) ? 2 : 1, method, ...args);
  }

  function callAt(
    level: number,
    method: string,
    ...args: unknown[]
  ): Promise<any> {
    return ready.then(
      () =>
        new Promise((resolve, reject) => {
          queue.push({
            level,
            seq: seq++,
            send: () => post(method, args, resolve, reject),
          });
          pump();
        }),
    );
  }

  function post(
    method: string,
    args: unknown[],
    resolve: (value: any) => void,
    reject: (error: Error) => void,
  ) {
    const id = nextId++;
    const finish = () => {
      busy = false;
      pump();
    };

    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        finish();
        reject(
          new Error(
            `MuPDF worker timeout: ${method} took longer than ${CALL_TIMEOUT_MS}ms`,
          ),
        );
      }
    }, CALL_TIMEOUT_MS);

    pending.set(id, {
      resolve: (value: any) => {
        clearTimeout(timer);
        finish();
        resolve(value);
      },
      reject: (error: Error) => {
        clearTimeout(timer);
        finish();
        reject(error);
      },
    });

    const transferables: Transferable[] = [];
    for (const arg of args) {
      if (arg instanceof ArrayBuffer) {
        transferables.push(arg);
      }
    }

    worker.postMessage([method, id, args], { transfer: transferables });
  }

  return {
    openDocument: (buffer, magic = "application/pdf") =>
      call("openDocument", buffer, magic),
    closeDocument: (docId) => call("closeDocument", docId),
    countPages: (docId) => call("countPages", docId),
    getPageSize: (docId, pageIndex) => call("getPageSize", docId, pageIndex),
    getAllPageSizes: (docId) => call("getAllPageSizes", docId),
    drawPage: (docId, pageIndex, dpi) =>
      call("drawPage", docId, pageIndex, dpi),
    searchDocument: (docId, query) => call("searchDocument", docId, query),
    getOutline: (docId) => call("getOutline", docId),
    drawPageBitmap: (docId, pageIndex, dpi, recolor) =>
      call("drawPageBitmap", docId, pageIndex, dpi, recolor),
    drawPageArea: (docId, pageIndex, dpi, area, recolor, quick) =>
      callAt(
        quick ? 0 : 1,
        "drawPageArea",
        docId,
        pageIndex,
        dpi,
        area,
        recolor,
      ),
    getPageText: (docId, pageIndex) => call("getPageText", docId, pageIndex),
    getPageLinks: (docId, pageIndex) => call("getPageLinks", docId, pageIndex),
    getPageChars: (docId, pageIndex) => call("getPageChars", docId, pageIndex),
    addAnnotations: (pdf, marks) => call("addAnnotations", pdf, marks),
    renderThumbnail: (docId, pageIndex, targetWidth) =>
      call("renderThumbnail", docId, pageIndex, targetWidth),
    destroy: () => worker.terminate(),
  };
}

let instance: MupdfClient | null = null;

export function getMupdfClient(): MupdfClient {
  if (!instance) {
    instance = createClient();
  }
  return instance;
}

/** Terminate the current worker and clear the singleton, forcing recreation on next use. */
export function resetMupdfClient(): void {
  if (instance) {
    instance.destroy();
    instance = null;
  }
}

/** A place a search found: its page, its boxes (page points, top left),
 * and the words around it. */
export interface PdfSearchHit {
  page: number;
  rects: [number, number, number, number][];
  snippet: string;
}

/** An entry of a document's table of contents. */
export interface PdfOutlineEntry {
  title: string;
  depth: number;
  /** Page index, and how far down it in points. */
  page: number;
  y: number;
}
