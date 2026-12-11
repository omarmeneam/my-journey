/** The code font (JetBrains Mono) is an @font-face that the browser fetches only when something first uses it. Monaco and
 *  xterm measure character widths once, when they are created: created before the font arrived, they measure the fallback
 *  and the cursor and selection drift from the text. Wait for it (bounded, so a missing font never blocks the editor). */
export const MONO_FAMILY = "'JetBrains Mono', Consolas, 'Cascadia Mono', monospace";

let pending: Promise<boolean> | null = null;
export function monoFontReady(timeoutMs = 2000): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve(false);
  if (document.fonts.check("14px 'JetBrains Mono'")) return Promise.resolve(true);
  pending ??= Promise.race([
    document.fonts.load("14px 'JetBrains Mono'").then((f) => f.length > 0, () => false),
    new Promise<boolean>((r) => setTimeout(() => r(false), timeoutMs)),
  ]).finally(() => { pending = null; });
  return pending;
}
