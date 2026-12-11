import { describe, expect, it } from "vitest";
import { evictionVictim } from "./audio";

// V2-R5.4 review finding: the decoded-audio cache evicted by insertion order and could drop a track that was still loading.
describe("audio cache eviction", () => {
  it("keeps everything while under the limit", () => {
    expect(evictionVictim(["room1", "rain"], new Set(), 3)).toBeNull();
  });
  it("drops the least recently used unpinned file", () => {
    expect(evictionVictim(["room1", "rain", "focus1", "roomtone"], new Set(["focus1", "roomtone"]), 3)).toBe("room1");
  });
  it("never drops a file a slot is playing or still loading, even if it is the oldest", () => {
    expect(evictionVictim(["room1", "rain", "focus1", "roomtone"], new Set(["room1", "rain", "roomtone"]), 3)).toBe("focus1");
  });
  it("evicts nothing when every cached file is pinned (the cache may briefly exceed the limit)", () => {
    expect(evictionVictim(["a", "b", "c", "d"], new Set(["a", "b", "c", "d"]), 3)).toBeNull();
  });
});
