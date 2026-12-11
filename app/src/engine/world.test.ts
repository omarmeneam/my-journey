import { describe, expect, it } from "vitest";
import type { Achievement, Skill } from "./progression";
import { homelabLockedNote, homelabUnlocked, labLook } from "./world";

const skill = (name: string, level: Skill["level"]): Skill => ({ campaignId: "c", name, chapters: [], prerequisite: null, tasksDone: 0, tasksPlayable: 1, tasksPendingContent: 0, level });
const ach = (id: string, unlocked: boolean): Achievement => ({ id, title: "Five down", description: "Complete 5 tasks.", unlocked, unlockedAt: null });

describe("Homelab derivation", () => {
  it("starts bare with no evidence", () => {
    expect(labLook([])).toEqual({ software: 0, networking: false, security: false });
    expect(labLook([skill("Basics", "none")])).toEqual({ software: 0, networking: false, security: false });
  });
  it("software follows the best level reached", () => {
    expect(labLook([skill("A", "started"), skill("B", "none")]).software).toBe(1);
    expect(labLook([skill("A", "started"), skill("B", "solid")]).software).toBe(2);
    expect(labLook([skill("A", "complete")]).software).toBe(3);
  });
  it("networking and security need a matching skill that has been started, not just any skill", () => {
    expect(labLook([skill("Objects", "complete")]).networking).toBe(false);
    expect(labLook([skill("Networking basics", "none")]).networking).toBe(false);
    expect(labLook([skill("Networking basics", "started")]).networking).toBe(true);
    expect(labLook([skill("Security fundamentals", "started")]).security).toBe(true);
    expect(labLook([skill("Networking basics", "started")]).security).toBe(false);
    expect(labLook([skill("Neural networks", "complete")]).networking).toBe(false);
    expect(labLook([skill("Network programming in C#", "started")]).networking).toBe(false);
  });
  it("the door opens only with the Five down achievement", () => {
    expect(homelabUnlocked([ach("five-down", false), ach("ten-down", true)])).toBe(false);
    expect(homelabUnlocked([ach("five-down", true)])).toBe(true);
    expect(homelabUnlocked([])).toBe(false);
    expect(homelabLockedNote([ach("five-down", false)])).toMatch(/Five down.*Complete 5 tasks/);
  });
});
