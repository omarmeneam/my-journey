export type AppGroup = "study" | "progress" | "workshop";
export const GROUPS: Array<{ id: AppGroup; title: string }> = [
  { id: "study", title: "Study" },
  { id: "progress", title: "Progress" },
  { id: "workshop", title: "Workshop" },
];

export interface AppDef {
  id: string;
  title: string;
  glyph: string;
  accent: string;
  /** null = available now; otherwise the honest reason it is not built yet. */
  unavailable: string | null;
  /** Desktop group (V2-R3): study = the daily loop, shown large; progress; workshop = tools and system. */
  group?: AppGroup;
  /** Preferred window size. */
  size?: { w: number; h: number };
}

export const APPS: AppDef[] = [
  { id: "continue", title: "Continue", glyph: "▶", accent: "#8cc8dc", group: "study", unavailable: null, size: { w: 560, h: 380 } },
  { id: "library", title: "Library", glyph: "▤", accent: "#e2a24a", group: "workshop", unavailable: null, size: { w: 860, h: 580 } },
  { id: "reader", title: "Reader", glyph: "▭", accent: "#e2a24a", group: "study", unavailable: null, size: { w: 1040, h: 660 } },
  { id: "roadmap", title: "Roadmap", glyph: "◇", accent: "#e2602c", group: "progress", unavailable: null, size: { w: 880, h: 640 } },
  { id: "studio", title: "Code Studio", glyph: "{ }", accent: "#8cc8dc", group: "study", unavailable: null, size: { w: 1180, h: 700 } },
  { id: "terminal", title: "Terminal", glyph: ">_", accent: "#8fd49a", group: "workshop", unavailable: null, size: { w: 900, h: 540 } },
  { id: "quests", title: "Quest Log", glyph: "!", accent: "#e2a24a", group: "study", unavailable: null, size: { w: 900, h: 640 } },
  { id: "video", title: "Video Academy", glyph: "▷", accent: "#ff6b6b", group: "study", unavailable: null, size: { w: 820, h: 620 } },
  { id: "skills", title: "Skill Tree", glyph: "✦", accent: "#c8a574", group: "progress", unavailable: null, size: { w: 640, h: 560 } },
  { id: "achievements", title: "Achievements", glyph: "★", accent: "#e2a24a", group: "progress", unavailable: null, size: { w: 640, h: 520 } },
  { id: "mentor", title: "Mentor", glyph: "◉", accent: "#8cc8dc", group: "progress", unavailable: null, size: { w: 760, h: 620 } },
  { id: "calendar", title: "Calendar", glyph: "▦", accent: "#8cc8dc", group: "workshop", unavailable: null, size: { w: 1060, h: 640 } },
  { id: "notes", title: "Notes", glyph: "✎", accent: "#e9e4d6", group: "workshop", unavailable: null, size: { w: 800, h: 660 } },
  { id: "timer", title: "Study Timer", glyph: "◔", accent: "#8fd49a", group: "workshop", unavailable: null, size: { w: 720, h: 620 } },
  { id: "browser", title: "Research", glyph: "◎", accent: "#8fd49a", group: "workshop", unavailable: null, size: { w: 720, h: 560 } },
  { id: "shop", title: "Shop", glyph: "◈", accent: "#e2a24a", group: "progress", unavailable: null, size: { w: 720, h: 600 } },
  { id: "story", title: "My Story", glyph: "❖", accent: "#e2a24a", group: "progress", unavailable: null, size: { w: 860, h: 680 } },
  { id: "analytics", title: "Reports", glyph: "▥", accent: "#c8a574", group: "progress", unavailable: null, size: { w: 860, h: 660 } },
  { id: "editor", title: "Campaign Editor", glyph: "≡", accent: "#e2602c", group: "workshop", unavailable: null, size: { w: 860, h: 600 } },
  { id: "profile", title: "Profile", glyph: "☺", accent: "#e2a24a", group: "progress", unavailable: null },
  { id: "previews", title: "Design Previews", glyph: "▣", accent: "#e2a24a", group: "workshop", unavailable: null, size: { w: 720, h: 640 } },
  { id: "settings", title: "Settings", glyph: "⚙", accent: "#9aa4bf", group: "workshop", unavailable: null },
];
