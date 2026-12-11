import type { ReactNode } from "react";

/**
 * Original icon set for Journey OS: 24 px grid, 1.6 px strokes, round joins. Drawn for this project (no third-party artwork).
 * Every glyph is a few plain shapes so it stays legible at 20 px; colour comes from `currentColor`.
 */
const G: Record<string, ReactNode> = {
  continue: <><path d="M8 5.5v13l10.5-6.5z" /><path d="M4.5 5v14" /></>,
  library: <><path d="M4 5v14M8.5 5v14" /><path d="M12.5 6l4.2-1 3 13.4-4.2 1z" /></>,
  reader: <><path d="M5 5.5h6.5c.3 0 .5.2.5.5v12.5H6a1 1 0 0 1-1-1z" /><path d="M19 5.5h-6.5c-.3 0-.5.2-.5.5v12.5H18a1 1 0 0 0 1-1z" /></>,
  roadmap: <><circle cx="6" cy="17.5" r="2" /><circle cx="18" cy="6.5" r="2" /><path d="M8 17.5h5.5a3 3 0 0 0 0-6h-3a3 3 0 0 1 0-6H16" /></>,
  studio: <><path d="M9 7l-5 5 5 5M15 7l5 5-5 5" /><path d="M13.3 5.5l-2.6 13" /></>,
  terminal: <><rect x="3.5" y="5" width="17" height="14" rx="1.5" /><path d="M7 10l3 2.5L7 15M12.5 15H17" /></>,
  quests: <><path d="M6 20V4.5" /><path d="M6 5h11l-2.2 3.5L17 12H6" /></>,
  video: <><rect x="3.5" y="6" width="17" height="12" rx="1.5" /><path d="M10.2 9.4v5.2l4.4-2.6z" /></>,
  skills: <><circle cx="12" cy="5.5" r="2" /><circle cx="5.5" cy="17.5" r="2" /><circle cx="18.5" cy="17.5" r="2" /><path d="M11 7.3L6.5 15.6M13 7.3l4.5 8.3M7.7 17.5h8.6" /></>,
  achievements: <><path d="M8 4.5h8v5a4 4 0 0 1-8 0z" /><path d="M8 6.5H5v1.5a3 3 0 0 0 3 3M16 6.5h3V8a3 3 0 0 1-3 3" /><path d="M12 13.5V17M8.5 19.5h7" /></>,
  mentor: <><rect x="4" y="5" width="16" height="11" rx="2" /><circle cx="9" cy="10.5" r="1.4" /><circle cx="15" cy="10.5" r="1.4" /><path d="M9 19.5h6M12 16v3.5" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14" rx="1.5" /><path d="M4 10h16M8.5 4v3M15.5 4v3" /><path d="M8 13.5h2M12 13.5h2M8 16.5h2" /></>,
  notes: <><path d="M6 4.5h9l3 3v12H6z" /><path d="M9 11h6M9 14h6M9 17h3.5" /></>,
  timer: <><circle cx="12" cy="13.5" r="6.5" /><path d="M12 10v3.8l2.4 1.4M9.5 4.5h5" /></>,
  browser: <><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c2.4 2.2 3.4 5 3.4 8s-1 5.8-3.4 8c-2.4-2.2-3.4-5-3.4-8s1-5.8 3.4-8z" /></>,
  shop: <><path d="M5 9.5h14l-1 9.5H6z" /><path d="M9 9.5V8a3 3 0 0 1 6 0v1.5" /></>,
  story: <><path d="M5.5 19.5V6a1.5 1.5 0 0 1 1.5-1.5h10.5V17H7a1.5 1.5 0 0 0-1.5 1.5z" /><path d="M9.5 8.5h5M9.5 11.5h3.5" /></>,
  analytics: <><path d="M4.5 19.5h15" /><path d="M7.5 19.5v-6M12 19.5V8M16.5 19.5v-9.5" /></>,
  editor: <><path d="M5 19l1-4 9.5-9.5 3 3L9 18z" /><path d="M13.5 7.5l3 3" /></>,
  profile: <><circle cx="12" cy="9" r="3.4" /><path d="M5.5 19.5c.6-3.3 3.1-5 6.5-5s5.9 1.7 6.5 5" /></>,
  settings: <><circle cx="12" cy="12" r="2.8" /><path d="M12 4v2.4M12 17.6V20M4 12h2.4M17.6 12H20M6.3 6.3L8 8M16 16l1.7 1.7M6.3 17.7L8 16M16 8l1.7-1.7" /></>,
  previews: <><rect x="4" y="4.5" width="16" height="11" rx="1.5" /><path d="M8 19.5h8M12 15.5v4" /><path d="M8 9.5l2.5 2 5-3.5" /></>,
  // interface glyphs
  min: <path d="M6 16h12" />,
  max: <rect x="6.5" y="6.5" width="11" height="11" rx="1" />,
  restore: <><rect x="6.5" y="9" width="8.5" height="8.5" rx="1" /><path d="M9 9V6.5h8.5V15H15" /></>,
  close: <path d="M7 7l10 10M17 7L7 17" />,
  room: <><path d="M5 11.5l7-6 7 6" /><path d="M7 10.5V19h10v-8.5" /><path d="M10.5 19v-4.5h3V19" /></>,
  check: <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />,
  lock: <><rect x="6" y="11" width="12" height="8.5" rx="1.5" /><path d="M8.5 11V8.5a3.5 3.5 0 0 1 7 0V11" /></>,
  speaker: <><path d="M5 10h3l4-3.5v11L8 14H5z" /><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M17.8 7.5a6.5 6.5 0 0 1 0 9" /></>,
  muted: <><path d="M5 10h3l4-3.5v11L8 14H5z" /><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" /></>,
  arrow: <path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" />,
  book: <><path d="M5 5.5h6.5c.3 0 .5.2.5.5v12.5H6a1 1 0 0 1-1-1z" /><path d="M19 5.5h-6.5c-.3 0-.5.2-.5.5v12.5H18a1 1 0 0 0 1-1z" /></>,
  star: <path d="M12 4.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" />,
  coin: <><circle cx="12" cy="12" r="7.5" /><path d="M12 8v8M9.5 10.2c.6-.8 1.5-1.2 2.5-1.2 1.4 0 2.5.7 2.5 1.8 0 2.4-5 1.2-5 3.6 0 1.1 1.1 1.8 2.5 1.8 1 0 1.9-.4 2.5-1.2" /></>,
};

export type IconName = keyof typeof G;

export function Icon({ name, size = 20, className, title }: { name: string; size?: number; className?: string; title?: string }) {
  return (
    <svg className={`ico ${className ?? ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      {G[name] ?? G.settings}
    </svg>
  );
}
