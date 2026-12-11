// Shared WebDriver harness for the e2e tests (application-scoped: tauri-driver + msedgedriver, no global input).
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const BASE = "http://127.0.0.1:4444";
export const E = "element-6066-11e4-a52e-4f735466cecf";
export const K = { ALT: "", CTRL: "", LEFT: "", UP: "", RIGHT: "", DOWN: "", ESC: "", TAB: "", F11: "" };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The suites written for the v0.1 room run it through the documented recovery switch (Settings > ui.legacyRoom); the studio is the default room. */
export async function useLegacyRoom(s) {
  await s.jsAsync("const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke('set_setting', { key: 'ui.legacyRoom', value: 'true' }).then(()=>done(1),()=>done(0))");
  await s.js("location.reload()");
  await sleep(600);
  await s.js("window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)))");   // the reload cleared the error collector
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    if ((await s.js("return window.__journey?.state()?.studio === undefined && !!window.__journey?.state()")).valueOf() === true) return;
    await sleep(200);
  }
  throw new Error("the v0.1 recovery room did not load");
}

export function startDriver(edge, dataDir, extraEnv = {}) {
  return spawn(join(homedir(), ".cargo", "bin", "tauri-driver.exe"), ["--native-driver", edge, "--port", "4444"], {
    env: { ...process.env, MYJOURNEY_WINDOWED: "1", MYJOURNEY_DATA_DIR: dataDir, ...extraEnv }, stdio: "ignore",
  });
}

export function harness({ app, outDir }) {
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); };

async function req(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value?.error) throw new Error(`${method} ${path.replace(/\/session\/[0-9a-f]+/, "")}: ${j.value.error}: ${j.value.message?.split("\n")[0]}`);
  return j.value;
}
async function waitFor(fn, ms = 15000, label = "condition") {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${label}`);
    await sleep(150);
  }
}

class Session {
  async start() {
    for (let i = 0; i < 40; i++) { try { await fetch(BASE + "/status"); break; } catch { await sleep(250); } }
    const v = await req("POST", "/session", { capabilities: { alwaysMatch: { browserName: "wry", "tauri:options": { application: app } } } });
    this.id = v.sessionId;
    await waitFor(() => this.js("return !!document.getElementById('root') && document.getElementById('root').children.length > 0"), 30000, "app root");
    await this.js("window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)))");
    return this;
  }
  p(path) { return `/session/${this.id}${path}`; }
  js(script, ...args) { return req("POST", this.p("/execute/sync"), { script, args }); }
  jsAsync(script, ...args) { return req("POST", this.p("/execute/async"), { script, args }); }
  invoke(cmd) { return this.jsAsync(`const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke('${cmd}').then(done)`); }
  async find(using, value) { const el = await req("POST", this.p("/element"), { using, value }); return el[E]; }
  async exists(css) { try { await this.find("css selector", css); return true; } catch { return false; } }
  async click(using, value) { const id = await this.find(using, value); await req("POST", this.p(`/element/${id}/click`), {}); }
  clickText(tag, text) { return this.click("xpath", `//${tag}[contains(normalize-space(.), '${text}')]`); }
  // the grouped desktop (V2-R3) puts some icons under open windows: minimise them first, as a user would
  async minimiseAll() {
    for (let i = 0; i < 12; i++) {
      const ids = await this.js("return [...document.querySelectorAll('.win')].filter((w) => !w.hidden).map((w) => w.getAttribute('aria-label'))");
      if (!ids.length) return;
      await this.click("css selector", `.win[aria-label='${ids[0]}'] .titlebar button[aria-label='Minimize']`);
      await waitFor(async () => this.js("return !!document.querySelector(`.win[aria-label='${arguments[0]}']`)?.hidden", ids[0]), 5000, `${ids[0]} minimised`);
    }
  }
  clickLabel(text) { return this.click("xpath", `//label[contains(., '${text}')]//input`); }
  async shot(name) { writeFileSync(join(outDir, name), Buffer.from(await req("GET", this.p("/screenshot")), "base64")); }
  state() { return this.js("return window.__journey.state()"); }
  chord(...keys) {
    const down = keys.map((value) => ({ type: "keyDown", value }));
    const up = [...keys].reverse().map((value) => ({ type: "keyUp", value }));
    return req("POST", this.p("/actions"), { actions: [{ type: "key", id: "k", actions: [...down, { type: "pause", duration: 60 }, ...up] }] });
  }
  hold(key, ms) { return req("POST", this.p("/actions"), { actions: [{ type: "key", id: "k", actions: [{ type: "keyDown", value: key }, { type: "pause", duration: ms }, { type: "keyUp", value: key }] }] }); }
  pointer(actions) { return req("POST", this.p("/actions"), { actions: [{ type: "pointer", id: "m", parameters: { pointerType: "mouse" }, actions }] }); }
  async drag(elementCss, dx, dy) {
    const el = await this.find("css selector", elementCss);
    return this.pointer([{ type: "pointerMove", duration: 0, origin: { [E]: el }, x: 0, y: 0 }, { type: "pointerDown", button: 0 },
      { type: "pointerMove", duration: 300, origin: "pointer", x: dx, y: dy }, { type: "pointerUp", button: 0 }]);
  }
  async dragToViewport(elementCss, x, y) {
    const el = await this.find("css selector", elementCss);
    return this.pointer([{ type: "pointerMove", duration: 0, origin: { [E]: el }, x: 0, y: 0 }, { type: "pointerDown", button: 0 },
      { type: "pointerMove", duration: 300, origin: "viewport", x, y }, { type: "pointerUp", button: 0 }]);
  }
  rect(css) { return this.js(`const r=document.querySelector(${JSON.stringify(css)}).getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}`); }
  async gone() { // true once the app process has closed the session
    for (let i = 0; i < 40; i++) {
      try { await req("GET", this.p("/title")); } catch { return true; }
      await sleep(250);
    }
    return false;
  }
  async end() { try { await req("DELETE", this.p("")); } catch { /* app already closed */ } }
}


  return { results, check, req, waitFor, Session };
}
