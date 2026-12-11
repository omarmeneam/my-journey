import { describe, expect, it } from "vitest";
import { seriesPrefix, stripSeries } from "./titles";

// V2-R5.4 review finding: a C#-specific prefix was hard-coded in seven places of a campaign-agnostic app.
describe("series prefix of playlist lesson titles", () => {
  const cs = ["C# Fundamentals: Variables", "C# Fundamentals: Loops", "C# Fundamentals: Arrays", "Debugger Basics", "C# Fundamentals: Methods"];
  it("finds the prefix most lessons share", () => { expect(seriesPrefix(cs)).toBe("C# Fundamentals"); });
  it("works for any campaign's series, not only the C# one", () => {
    expect(seriesPrefix(["Rust Basics: Ownership", "Rust Basics: Borrowing", "Rust Basics: Traits"])).toBe("Rust Basics");
  });
  it("ignores a prefix only a few lessons have", () => {
    expect(seriesPrefix(["Type Casting: Part 1", "Type Casting: Part 2", "Loops", "Arrays", "Methods", "Classes"])).toBeNull();
    expect(seriesPrefix(["Intro: Hello", "Intro: World"])).toBeNull();   // fewer than three is not a series
  });
  it("strips only a known prefix and never leaves an empty title", () => {
    expect(stripSeries("C# Fundamentals: Loops", ["C# Fundamentals"])).toBe("Loops");
    expect(stripSeries("Type Casting: Part 2", ["C# Fundamentals"])).toBe("Type Casting: Part 2");
    expect(stripSeries("C# Fundamentals:", ["C# Fundamentals"])).toBe("C# Fundamentals:");
  });
});
