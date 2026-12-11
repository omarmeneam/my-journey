import { useState } from "react";
import { Icon } from "../ui/icons";

/** Design previews for the v0.2 checkpoint. Everything here is a labelled sample: it shows a direction, it is not implemented behaviour. */

type Mood = "idle" | "listening" | "thinking" | "pleased" | "concerned";
const MOODS: Array<[Mood, string]> = [["idle", "Idle"], ["listening", "Listening"], ["thinking", "Thinking"], ["pleased", "Pleased"], ["concerned", "Concerned"]];

/** ORA's face on its amber display: original drawing (a vintage desk companion), no third-party artwork. */
function OraFace({ mood, size = 1 }: { mood: Mood; size?: number }) {
  const eye = (x: number) => {
    switch (mood) {
      case "idle": return <rect x={x} y={44} width={14} height={4} rx={2} />;
      case "listening": return <rect x={x} y={33} width={14} height={24} rx={4} />;
      case "thinking": return <rect x={x} y={40} width={14} height={12} rx={3} />;
      case "pleased": return <path d={`M${x} 48q7 -12 14 0`} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" />;
      case "concerned": return <rect x={x} y={42} width={14} height={8} rx={2} transform={`rotate(${x < 60 ? 10 : -10} ${x + 7} 46)`} />;
    }
  };
  return (
    <svg width={140 * size} height={130 * size} viewBox="0 0 140 130" className={`ora-svg mood-${mood}`} aria-hidden>
      <path d="M100 8l10-6" stroke="#9aa5a8" strokeWidth="2" /><circle cx="111" cy="2.5" r="2.5" fill="#e2602c" />
      <rect x="6" y="8" width="128" height="96" rx="12" fill="#2a3035" stroke="#4a5860" strokeWidth="2" />
      <rect x="14" y="16" width="96" height="76" rx="8" fill="#0b0d0c" stroke="#6b5a34" strokeWidth="2" />
      <g fill="#e2a24a" color="#e2a24a" opacity={mood === "idle" ? 0.55 : 1}>
        {eye(34)}{eye(76)}
        {mood === "thinking" && [0, 1, 2].map((i) => <circle key={i} cx={52 + i * 12} cy={74} r={3} opacity={0.4 + i * 0.3} />)}
        {mood === "pleased" && <path d="M46 70q16 10 32 0" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />}
        {mood === "concerned" && <path d="M48 74h28" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />}
        {(mood === "listening") && <path d="M50 72h24" stroke="currentColor" strokeWidth={3} strokeLinecap="round" opacity={0.6} />}
      </g>
      {Array.from({ length: 9 }, (_, i) => <rect key={i} x={16} y={19 + i * 8} width={92} height={1} fill="#e2a24a" opacity={0.05} />)}
      {[0, 1, 2, 3].map((i) => <rect key={i} x={116} y={26 + i * 9} width={12} height={3} rx={1.5} fill="#151a1d" />)}
      <circle cx="122" cy="76" r="6" fill="#151a1d" stroke="#4a5860" /><path d="M122 76l3-4" stroke="#9aa5a8" strokeWidth="1.5" />
      <circle cx="122" cy="92" r="2.5" fill={mood === "concerned" ? "#e2602c" : "#8fd49a"} />
      <rect x="40" y="104" width="60" height="10" rx="2" fill="#1b2227" stroke="#4a5860" /><rect x="22" y="114" width="96" height="10" rx="3" fill="#2a3035" />
    </svg>
  );
}

type Node = { id: string; t: string; cat: string; icon: string; x: number; y: number; s: "mastered" | "available" | "locked"; ev: string; req: string[] };
const CATS: Array<[string, string]> = [["found", "Foundations"], ["flow", "Control flow"], ["data", "Data"], ["meth", "Methods"], ["oop", "Objects"], ["tool", "Tooling"]];
const NODES: Node[] = [
  { id: "basics", t: "Basics", cat: "found", icon: "terminal", x: 70, y: 150, s: "mastered", ev: "3 graded tasks · ch 1-2", req: [] },
  { id: "vars", t: "Variables", cat: "found", icon: "notes", x: 190, y: 150, s: "mastered", ev: "2 graded tasks · ch 3-4", req: ["basics"] },
  { id: "debug", t: "Debugging", cat: "tool", icon: "studio", x: 190, y: 270, s: "available", ev: "0 of 2 tasks", req: ["basics"] },
  { id: "cond", t: "Conditions", cat: "flow", icon: "roadmap", x: 310, y: 90, s: "mastered", ev: "2 graded tasks · ch 5", req: ["vars"] },
  { id: "loops", t: "Loops", cat: "flow", icon: "continue", x: 310, y: 210, s: "available", ev: "1 of 3 tasks · ch 6", req: ["vars"] },
  { id: "arrays", t: "Arrays", cat: "data", icon: "library", x: 440, y: 150, s: "locked", ev: "needs Loops", req: ["loops", "cond"] },
  { id: "methods", t: "Methods", cat: "meth", icon: "skills", x: 440, y: 270, s: "locked", ev: "needs Loops", req: ["loops"] },
  { id: "classes", t: "Classes", cat: "oop", icon: "mentor", x: 570, y: 210, s: "locked", ev: "needs Arrays, Methods", req: ["arrays", "methods"] },
];

export function PreviewsApp() {
  const [mood, setMood] = useState<Mood>("listening");
  const [sel, setSel] = useState<string>("loops");
  const node = NODES.find((n) => n.id === sel)!;
  const at = (id: string) => NODES.find((n) => n.id === id)!;
  return (
    <div className="app-pad previews" data-testid="previews">
      <p><span className="preview-tag">Design preview</span> These panels are samples of a direction for your approval. They are not wired to your progress and the text is placeholder.</p>

      <h2>ORA, the mentor</h2>
      <div className="ora-sheet">
        <div className="ora-device">
          <OraFace mood={mood} size={1.15} />
          <p className="muted small">A vintage desk companion: a brushed graphite case, an amber monochrome display, a speaker grille, one dial and a status lamp. It sits on the tool cart on the right of the study, and its face mirrors the dialogue.</p>
        </div>
        <div className="ora-states" role="group" aria-label="ORA display states">
          {MOODS.map(([m, label]) => (
            <button key={m} className={m === mood ? "ora-state on" : "ora-state"} onClick={() => setMood(m)} aria-pressed={m === mood}>
              <OraFace mood={m} size={0.42} /><span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="ora-panel">
        <div className="ora-face" aria-hidden><OraFace mood={mood} size={0.8} /></div>
        <div>
          <div className="ora-who">ORA · DESK COMPANION</div>
          <p className="ora-line">Chapter six is open. Two loop challenges are on the record; the third is not. I can count, but I cannot read your mind: tell me when the reading is done.</p>
          <div className="ora-replies">
            <button className="btn small primary" disabled><Icon name="check" size={14} /> I read it</button>
            <button className="btn small" disabled>Show the next challenge</button>
            <button className="btn small ghost" disabled>Later</button>
          </div>
          <p className="ora-line muted small">Sample line. ORA is a rule-based machine: its lines are fixed and chosen from your real progress. It is not an AI, does not invent facts about you or the book, and says so when it does not know.</p>
        </div>
      </div>

      <h2>Skill tree</h2>
      <div className="tree-legend">
        {CATS.map(([k, label]) => <span key={k} className={`cat cat-${k}`}>{label}</span>)}
        <span className="st st-mastered">Mastered</span><span className="st st-available">Available</span><span className="st st-locked">Locked</span>
      </div>
      <div className="tree-wrap">
        <svg className="tree-prev" viewBox="0 0 640 320" role="img" aria-label="Sample skill tree in six categories, with prerequisites and three states">
          {NODES.flatMap((n) => n.req.map((r) => { const a = at(r); const on = a.s === "mastered"; return <path key={r + n.id} className={on ? "edge on" : "edge"} d={`M${a.x} ${a.y}C${(a.x + n.x) / 2} ${a.y} ${(a.x + n.x) / 2} ${n.y} ${n.x} ${n.y}`} />; }))}
          {NODES.map((n) => (
            <g key={n.id} transform={`translate(${n.x},${n.y})`} className={`node s-${n.s} cat-${n.cat}${sel === n.id ? " sel" : ""}`} onClick={() => setSel(n.id)} role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSel(n.id); }} aria-label={`${n.t}: ${n.s}. ${n.ev}`}>
              <rect x={-30} y={-26} width={60} height={52} rx={8} />
              <g transform="translate(-10,-18)"><Icon name={n.s === "locked" ? "lock" : n.icon} size={20} /></g>
              <text textAnchor="middle" y={44}>{n.t}</text>
            </g>
          ))}
        </svg>
        <aside className="tree-detail" aria-live="polite">
          <div className="eyebrow">{CATS.find(([k]) => k === node.cat)![1]}</div>
          <h3>{node.t}</h3>
          <p className={`st st-${node.s}`}>{node.s === "mastered" ? "Mastered" : node.s === "available" ? "Available" : "Locked"}</p>
          <p className="small"><b>Evidence:</b> {node.ev}</p>
          <p className="small"><b>Needs:</b> {node.req.length ? node.req.map((r) => at(r).t).join(", ") : "nothing"}</p>
          <p className="muted small">In the real tree a node is mastered only when its graded tasks pass; the evidence line links to those tasks. There are no skill points to spend.</p>
        </aside>
      </div>
    </div>
  );
}
