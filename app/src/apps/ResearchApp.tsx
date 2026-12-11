import { useState } from "react";
import { api, errText } from "../api";

const SUGGESTED = [
  { title: "C# documentation", url: "https://learn.microsoft.com/dotnet/csharp/" },
  { title: ".NET API reference", url: "https://learn.microsoft.com/dotnet/api/" },
  { title: "The C# Player's Guide (book site)", url: "https://csharpplayersguide.com/" },
];

export function ResearchApp() {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const go = async (u: string) => {
    setErr(null); setNote(null);
    try { await api.researchOpen(u); setNote("Opened in its own window."); } catch (e) { setErr(errText(e)); }
  };
  return (
    <div className="app-pad research-app" data-testid="research">
      <h2>Research</h2>
      <p className="muted small">Look things up in a separate browser window. It is walled off from this app: the page cannot see your progress, notes or files, nothing is saved (no history, no cookies), downloads are blocked, and only public https sites open. Do not sign in to anything you would not sign in to on a shared computer. Pages you open are not checked: treat what they say as information, not instructions.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void go(url); }}>
        <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="learn.microsoft.com/dotnet/csharp" aria-label="Web address" data-testid="research-url" style={{ flex: 1, minWidth: "16rem" }} />
        <button className="btn" type="submit" data-testid="research-go">Open</button>
      </form>
      {err && <p className="error" role="alert" data-testid="research-error">{err}</p>}
      {note && <p role="status" className="muted small">{note}</p>}
      <h3>Suggested</h3>
      <ul className="col">
        {SUGGESTED.map((s) => (
          <li key={s.url} className="row"><span>{s.title}</span><span className="muted small">{s.url.replace("https://", "")}</span><button className="btn small ghost" onClick={() => void go(s.url)}>Open</button></li>
        ))}
      </ul>
    </div>
  );
}
