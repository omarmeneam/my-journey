import { memo, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { enqueue, thumbCache } from "./pdf";

interface PageProps { doc: PDFDocumentProxy; pageNum: number; width: number; height: number; onError(msg: string): void }

/** One page canvas. It exists only while the page is near the viewport; unmounting frees the bitmap. */
export const PageView = memo(function PageView({ doc, pageNum, width, height, onError }: PageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: RenderTask | null = null;
    const el = canvas.current;
    setDone(false);
    (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled || !el) { page.cleanup(); return; }
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (width / base.width) * dpr });
        el.width = Math.floor(viewport.width);
        el.height = Math.floor(viewport.height);
        task = page.render({ canvas: el, viewport });
        await task.promise;
        page.cleanup();
        if (!cancelled) setDone(true);
      } catch (e) {
        if (!cancelled && (e as { name?: string }).name !== "RenderingCancelledException") onError(`Page ${pageNum}: ${(e as Error).message}`);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
      if (el) { el.width = 0; el.height = 0; } // release the bitmap right away
    };
  }, [doc, pageNum, width, onError]);

  return (
    <canvas ref={canvas} className="pdf-page" data-page={pageNum} data-done={done ? "1" : "0"}
      style={{ width, height }} aria-label={`PDF page ${pageNum}`} role="img" />
  );
});

interface ThumbProps { doc: PDFDocumentProxy; bookId: string; pageNum: number; aspect: number; active: boolean; label: string; onGo(p: number): void }

/** Lazy thumbnail: rendered once when scrolled into view, then cached as a small JPEG data URL. */
export const Thumb = memo(function Thumb({ doc, bookId, pageNum, aspect, active, label, onGo }: ThumbProps) {
  const box = useRef<HTMLButtonElement>(null);
  const key = `${bookId}:${pageNum}`;
  const [src, setSrc] = useState<string | undefined>(() => thumbCache.get(key));

  useEffect(() => {
    if (src || !box.current) return;
    let cancelled = false;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      enqueue(async () => {
        if (cancelled) return;
        const page = await doc.getPage(pageNum);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 96 / base.width });
        const c = document.createElement("canvas");
        c.width = Math.floor(viewport.width);
        c.height = Math.floor(viewport.height);
        await page.render({ canvas: c, viewport }).promise;
        page.cleanup();
        const url = c.toDataURL("image/jpeg", 0.6);
        c.width = 0;
        thumbCache.set(key, url);
        if (!cancelled) setSrc(url);
      }).catch(() => undefined);
    }, { rootMargin: "200px" });
    io.observe(box.current);
    return () => { cancelled = true; io.disconnect(); };
  }, [doc, key, pageNum, src]);

  return (
    <button ref={box} className={`thumb ${active ? "on" : ""}`} onClick={() => onGo(pageNum)} aria-label={`Go to ${label}`}
      aria-current={active ? "page" : undefined} style={{ height: 96 * aspect + 28 }}>
      <span className="thumb-img" style={{ height: 96 * aspect }}>{src && <img src={src} alt="" width={96} height={96 * aspect} />}</span>
      <span className="thumb-label">{label}</span>
    </button>
  );
});
