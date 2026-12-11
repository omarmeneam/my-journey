import type { Certificate } from "../engine/certificates";
import { wrap } from "../engine/certificates";

export const CERT_W = 1200;
export const CERT_H = 800;

/** Draw a certificate on a canvas (also what is saved as the PNG, so the picture says exactly what the card says). */
export function drawCertificate(canvas: HTMLCanvasElement, cert: Certificate) {
  canvas.width = CERT_W;
  canvas.height = CERT_H;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#14102a"; g.fillRect(0, 0, CERT_W, CERT_H);
  g.strokeStyle = "#35e0ff"; g.lineWidth = 6; g.strokeRect(30, 30, CERT_W - 60, CERT_H - 60);
  g.strokeStyle = "#ff4fd8"; g.lineWidth = 2; g.strokeRect(46, 46, CERT_W - 92, CERT_H - 92);
  g.textAlign = "center";
  let y = 150;
  const put = (text: string, font: string, color: string, gap: number, max: number) => {
    g.font = font; g.fillStyle = color;
    for (const line of wrap(text, max)) { g.fillText(line, CERT_W / 2, y); y += gap; }
  };
  const [heading, title, ...rest] = cert.lines;
  put(heading!.toUpperCase(), "600 34px Consolas, monospace", "#35e0ff", 50, 40);
  y += 30;
  put(title!, "700 52px Segoe UI, sans-serif", "#ffffff", 66, 30);
  y += 30;
  for (const line of rest.slice(0, -1)) put(line, "400 26px Segoe UI, sans-serif", "#d8dcf0", 36, 64);
  g.font = "italic 22px Segoe UI, sans-serif"; g.fillStyle = "#ffcf7a";
  const note = rest[rest.length - 1]!;
  let ny = CERT_H - 130;
  for (const line of wrap(note, 80)) { g.fillText(line, CERT_W / 2, ny); ny += 30; }
  g.font = "18px Consolas, monospace"; g.fillStyle = "#8d94b8";
  g.fillText("My Journey", CERT_W / 2, CERT_H - 62);
}

export function canvasPng(canvas: HTMLCanvasElement): Promise<number[]> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) { reject(new Error("could not make the picture")); return; }
      void b.arrayBuffer().then((buf) => resolve(Array.from(new Uint8Array(buf))), reject);
    }, "image/png");
  });
}
