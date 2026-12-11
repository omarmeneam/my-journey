// Generates a synthetic test PDF (no real book content): each page is a raw grayscale image whose level encodes the
// page number, plus a text label. Uncompressed on purpose, so the file is large enough to prove range loading.
import { writeFileSync } from "node:fs";

/** Gray level used to paint page n (so tests can check the right page rendered). */
export const grayFor = (n) => 20 + ((n * 7) % 200);

export function makePdf(path, { pages = 40, imgW = 640, imgH = 800 } = {}) {
  const chunks = [];
  const offsets = [];
  let pos = 0;
  const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1"); chunks.push(buf); pos += buf.length; };
  const obj = (id, body, stream) => {
    offsets[id] = pos;
    push(`${id} 0 obj\n${body}\n`);
    if (stream) { push("stream\n"); push(stream); push("\nendstream\n"); }
    push("endobj\n");
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  // ids: 1 catalog, 2 pages, 3 font, then per page: page, content, image
  const kids = Array.from({ length: pages }, (_, i) => 4 + i * 3);
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${pages} >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let i = 0; i < pages; i++) {
    const n = i + 1;
    const pid = 4 + i * 3, cid = pid + 1, iid = pid + 2;
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${cid} 0 R /Resources << /Font << /F1 3 0 R >> /XObject << /Im ${iid} 0 R >> >> >>`);
    const content = `q 612 0 0 792 0 0 cm /Im Do Q BT /F1 24 Tf 40 740 Td (SYNTHETIC PAGE ${n}) Tj ET`;
    obj(cid, `<< /Length ${content.length} >>`, content);
    const img = Buffer.alloc(imgW * imgH, grayFor(n));
    obj(iid, `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${img.length} >>`, img);
  }
  const xrefPos = pos;
  const total = 4 + pages * 3;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  writeFileSync(path, Buffer.concat(chunks));
  return pos;
}
