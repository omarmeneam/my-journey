// M5 spike: does a YouTube embed load in the WebView2/Chromium engine from an app-like origin (http://tauri.localhost)?
// It is a proxy: Edge (same engine as WebView2) is driven by msedgedriver in a throwaway profile, headless, against a local
// page served from the host name tauri.localhost. It touches only its own browser process. Nothing is recorded or logged.
// Usage: node tests/e2e/embed-spike.mjs <msedgedriver.exe> <videoId> [host] [referrerPolicy]
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [driverExe, videoId, host = "tauri.localhost", policy = "strict-origin-when-cross-origin"] = process.argv.slice(2);
if (!driverExe || !videoId) { console.error("usage: embed-spike.mjs <msedgedriver.exe> <videoId> [host] [referrerPolicy]"); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = (src) => `<!doctype html><meta charset=utf-8><title>spike</title><body><iframe id=f width=640 height=360 src="${src}" allow="autoplay; encrypted-media" referrerpolicy="${policy}" allowfullscreen></iframe>`;
const server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(page(`https://www.youtube-nocookie.com/embed/${videoId}`)); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const drv = spawn(driverExe, ["--port=9516"], { stdio: "ignore" });
const BASE = "http://127.0.0.1:9516";
async function req(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value?.error) throw new Error(`${path}: ${j.value.error}: ${String(j.value.message).split("\n")[0]}`);
  return j.value;
}
let id; const out = { host, videoId, policy };
try {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + "/status"); break; } catch { await sleep(250); } }
  const v = await req("POST", "/session", { capabilities: { alwaysMatch: { browserName: "MicrosoftEdge", "ms:edgeOptions": { args: ["--headless=new", "--no-first-run", "--mute-audio", `--user-data-dir=${mkdtempSync(join(tmpdir(), "mj-spike-"))}`] } } } });
  id = v.sessionId; out.browser = v.capabilities?.browserVersion;
  await req("POST", `/session/${id}/url`, { url: `http://${host}:${port}/` });
  await sleep(8000);
  const frame = await req("POST", `/session/${id}/element`, { using: "css selector", value: "#f" });
  await req("POST", `/session/${id}/frame`, { id: frame });
  const text = await req("POST", `/session/${id}/execute/sync`, { script: "return {text: document.body ? document.body.innerText.slice(0, 400) : '', player: !!document.querySelector('.html5-video-player'), video: !!document.querySelector('video'), error: !!document.querySelector('.ytp-error')}", args: [] });
  out.frame = text;
} catch (e) { out.failure = String(e.message || e); }
finally {
  try { if (id) await req("DELETE", `/session/${id}`); } catch {}
  drv.kill(); server.close();
}
console.log(JSON.stringify(out, null, 1));
