import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

type PdfJs = typeof import("pdfjs-dist");
let lib: Promise<PdfJs> | null = null;

/** pdf.js and its worker are bundled locally and loaded only when a book is opened (no CDN, no room-time cost). */
export function loadPdfJs(): Promise<PdfJs> {
  lib ??= (async () => {
    const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  })();
  return lib;
}

export interface OpenedPdf {
  doc: PDFDocumentProxy;
  /** Destroy this to abort network requests and stop the worker. */
  task: PDFDocumentLoadingTask;
  numPages: number;
  /** Page size in PDF units, taken from page 1 (the book's pages are uniform scans). */
  width: number;
  height: number;
}

const FIRST_CHUNK = 256 * 1024;

async function fetchRange(url: string, begin: number, endExclusive: number): Promise<{ bytes: Uint8Array; total: number }> {
  const r = await fetch(url, { headers: { Range: `bytes=${begin}-${endExclusive - 1}` } });
  if (r.status !== 206) throw new Error(`the book could not be read (HTTP ${r.status})`);
  const total = Number(/\/(\d+)$/.exec(r.headers.get("content-range") ?? "")?.[1]);
  if (!Number.isFinite(total) || total <= 0) throw new Error("the book server did not report the file size");
  return { bytes: new Uint8Array(await r.arrayBuffer()), total };
}

/**
 * Opens the book over the range-serving book:// protocol. pdf.js asks us for byte ranges through a custom transport,
 * so the whole file is never requested (a plain URL load starts with an un-ranged request, which would mean
 * reading a 200 MB file just to learn its size).
 */
export async function openPdf(url: string, onFetchError?: (e: Error) => void): Promise<OpenedPdf> {
  const pdfjs = await loadPdfJs();
  const first = await fetchRange(url, 0, FIRST_CHUNK);

  class BookRanges extends pdfjs.PDFDataRangeTransport {
    requestDataRange(begin: number, end: number) {
      fetchRange(url, begin, Math.min(end, first.total)).then(
        (r) => this.onDataRange(begin, r.bytes),
        (e: Error) => onFetchError?.(e),
      );
    }
  }
  const task = pdfjs.getDocument({
    range: new BookRanges(first.total, first.bytes.subarray(0, Math.min(first.bytes.length, first.total))),
    rangeChunkSize: 64 * 1024,
    disableAutoFetch: true,
    disableStream: true,
    enableXfa: false,
  });
  const doc = await task.promise;
  const page1 = await doc.getPage(1);
  const v = page1.getViewport({ scale: 1 });
  page1.cleanup();
  return { doc, task, numPages: doc.numPages, width: v.width, height: v.height };
}

/** Runs thumbnail renders one at a time so they never starve the page being read. */
let chain: Promise<unknown> = Promise.resolve();
export function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

const THUMBS_MAX = 240;
const thumbs = new Map<string, string>();
export const thumbCache = {
  get: (k: string) => {
    const v = thumbs.get(k);
    if (v !== undefined) { thumbs.delete(k); thumbs.set(k, v); }
    return v;
  },
  set: (k: string, v: string) => {
    thumbs.set(k, v);
    while (thumbs.size > THUMBS_MAX) thumbs.delete(thumbs.keys().next().value as string);
  },
  clear: () => thumbs.clear(),
  size: () => thumbs.size,
};

// Test-only probe (VITE_TEST builds): lets the WebDriver suite open a document and read the real error.
if (import.meta.env.VITE_TEST === "1") {
  (window as unknown as Record<string, unknown>).__openPdf = async (url: string) => {
    try { const o = await openPdf(url); const n = o.numPages; await o.task.destroy(); return { pages: n }; }
    catch (e) { return { error: `${(e as Error).name}: ${(e as Error).message}` }; }
  };
}
