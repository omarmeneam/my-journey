import { describe, expect, it } from "vitest";
import Ajv from "ajv/dist/2020";
import schema from "../../../schemas/campaign.v1.schema.json";
import sample from "../../../campaigns/sample-synthetic/campaign.json";
import {
  chapterAtPdfPage, pageLabel, parsePageInput, pdfPageOf, printedPageOf, rankForXp, tasksOfChapter, tasksOfPart, xpTotals,
  type Campaign,
} from "./campaign";

const c = sample as unknown as Campaign;

describe("campaign helpers", () => {
  it("converts between printed and PDF pages with the offset", () => {
    expect(pdfPageOf(c, 14)).toBe(18);
    expect(printedPageOf(c, 18)).toBe(14);
    expect(printedPageOf(c, pdfPageOf(c, 7))).toBe(7);
  });
  it("labels pages and finds the chapter for a PDF page", () => {
    expect(pageLabel(c, 3)).toBe("front matter (PDF 3)");
    expect(pageLabel(c, 18)).toBe("p. 14");
    expect(chapterAtPdfPage(c, 18)?.id).toBe("ch-2");
    expect(chapterAtPdfPage(c, 5)?.id).toBe("ch-1");
    expect(chapterAtPdfPage(c, 3)).toBeNull();
  });
  it("derives rank from cumulative thresholds", () => {
    expect(rankForXp(c.levels, 0)).toBe(1);
    expect(rankForXp(c.levels, 99)).toBe(1);
    expect(rankForXp(c.levels, 100)).toBe(2);
    expect(rankForXp(c.levels, 10_000)).toBe(3);
  });
  it("totals XP without guessing unknown values", () => {
    const t = xpTotals(c.tasks);
    expect(t).toEqual({ known: 400, unknownTasks: 1, tasks: 6 });
  });
  it("groups tasks by chapter and part", () => {
    expect(tasksOfChapter(c, "ch-1").map((t) => t.id)).toEqual(["ch-1-check", "ch-1-echo"]);
    expect(tasksOfPart(c, "part-1")).toHaveLength(3);
  });
  it("parses typed page numbers", () => {
    expect(parsePageInput(c, "14", 40)).toBe(18);
    expect(parsePageInput(c, "p. 14", 40)).toBe(18);
    expect(parsePageInput(c, "pdf 18", 40)).toBe(18);
    expect(parsePageInput(c, "#18", 40)).toBe(18);
    expect(parsePageInput(c, "99", 40)).toBeNull();
    expect(parsePageInput(c, "abc", 40)).toBeNull();
    expect(parsePageInput(null, "5", 40)).toBe(5);
  });
});

describe("campaign.v1 JSON schema", () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  it("accepts the synthetic sample", () => {
    expect(validate(sample), JSON.stringify(validate.errors)).toBe(true);
  });
  it("rejects unknown fields, commands and bad ids", () => {
    const bad = structuredClone(sample) as Record<string, unknown>;
    (bad.tasks as Record<string, unknown>[])[0]!.run = "calc.exe";
    expect(validate(bad)).toBe(false);
    const badId = structuredClone(sample);
    badId.id = "Bad Id";
    expect(validate(badId)).toBe(false);
    const wrongAdapter = structuredClone(sample);
    (wrongAdapter.tasks[0]!.assessment as { adapter: string }).adapter = "shell";
    expect(validate(wrongAdapter)).toBe(false);
  });
});
