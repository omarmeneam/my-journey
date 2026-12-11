import type { Achievement, Skill } from "./progression";

/** What the Homelab shows, derived from the skill evidence in the app (never stored, so it cannot drift from the ledgers). */
export interface LabLook {
  /** 0 = bare desk; 1 started, 2 solid, 3 complete: the best level reached in any installed campaign's skills. */
  software: 0 | 1 | 2 | 3;
  /** Racks are populated only when a networking skill has been started. No networking campaign exists yet, so today this is false. */
  networking: boolean;
  /** The security locker opens only when a security skill has been started. None exists yet, so today this is false. */
  security: boolean;
}

const RANK: Record<Skill["level"], 0 | 1 | 2 | 3> = { none: 0, started: 1, solid: 2, complete: 3 };

export function labLook(skills: readonly Skill[]): LabLook {
  let software: 0 | 1 | 2 | 3 = 0;
  for (const s of skills) if (RANK[s.level] > software) software = RANK[s.level];
  // A discipline's campaign is expected to name its skills "Networking ..." / "Security ..." (matched at the start, so e.g. "Neural networks" does not count).
  const started = (re: RegExp) => skills.some((s) => re.test(s.name.trim()) && s.level !== "none");
  return { software, networking: started(/^networking\b/i), security: started(/^(security|cybersecurity|pentest)/i) };
}

/** The Homelab opens with the "Five down" achievement (five tasks completed and verified in the app). */
export const HOMELAB_ACHIEVEMENT = "five-down";
export function homelabUnlocked(achievements: readonly Achievement[]): boolean {
  return achievements.some((a) => a.id === HOMELAB_ACHIEVEMENT && a.unlocked);
}
export function homelabLockedNote(achievements: readonly Achievement[]): string {
  const a = achievements.find((x) => x.id === HOMELAB_ACHIEVEMENT);
  return `The door is locked. The Homelab opens with the achievement "${a?.title ?? "Five down"}": ${a?.description ?? "complete 5 tasks"}`;
}
