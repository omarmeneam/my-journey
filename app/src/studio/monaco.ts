// Monaco is bundled locally and loaded lazily, so the room and the other apps never pay for it.
import EditorWorker from "@monaco/editor/editor.worker.js?worker";

type MonacoModule = typeof import("./monacoEntry");
let loading: Promise<MonacoModule> | null = null;

export function loadMonaco(): Promise<MonacoModule> {
  loading ??= import("./monacoEntry").then((m) => {
    (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new EditorWorker() };
    m.editor.defineTheme("journey", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "keyword", foreground: "e8845a" },
        { token: "string", foreground: "e2c07a" },
        { token: "comment", foreground: "6f8085", fontStyle: "italic" },
        { token: "number", foreground: "8fd49a" },
        { token: "type", foreground: "8cc8dc" },
      ],
      colors: { "editor.background": "#080c0f", "editor.lineHighlightBackground": "#1b222780", "editorLineNumber.foreground": "#5f6e73", "editorCursor.foreground": "#8cc8dc" },
    });
    return m;
  });
  return loading;
}

export type { MonacoModule };
