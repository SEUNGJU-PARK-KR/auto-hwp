import { describe, expect, it } from "vitest";
import { parseExactIntents } from "./exact-intent";

const cases: ReadonlyArray<{ readonly required: string; readonly candidate: Readonly<Record<string, unknown>> }> = [
  { required: "text", candidate: { intent: "SetTableCell", section: 0, index: 1, row: 0, col: 0, text: "x" } },
  { required: "runs", candidate: { intent: "SetTableCellRuns", section: 0, index: 1, row: 0, col: 0, runs: [{ text: "x" }] } },
  { required: "text", candidate: { intent: "SetParagraphText", section: 0, block: 1, text: "x" } },
  { required: "r1", candidate: { intent: "SetCellRangeShade", section: 0, index: 1, r0: 0, c0: 0, r1: 1, c1: 1 } },
  { required: "c1", candidate: { intent: "SetCellRangeFmt", section: 0, index: 1, r0: 0, c0: 0, r1: 1, c1: 1, bold: true } },
  { required: "json", candidate: { intent: "ApplyContent", json: '{"blocks":[]}' } },
  { required: "rows", candidate: { intent: "InsertTableAt", section: 0, index: null, rows: [[{}]] } },
  { required: "runs", candidate: { intent: "InsertParagraphAt", section: 0, index: null, runs: [{ text: "x" }] } },
  { required: "data_b64", candidate: { intent: "InsertImage", section: 0, block: null, data_b64: "aGVsbG8=", width: 100, height: 100 } },
  { required: "chart", candidate: { intent: "InsertChartAt", section: 0, index: null, chart: { type: "bar", categories: ["x"], series: [{ name: "s", values: [1] }] } } },
  { required: "count", candidate: { intent: "TableInsertRows", section: 0, index: 1, at: 0, count: 1, cols: 2 } },
  { required: "index", candidate: { intent: "TableAppendRow", section: 0, index: 1 } },
  { required: "index", candidate: { intent: "DeleteBlock", section: 0, index: 1 } },
  { required: "from", candidate: { intent: "MoveBlock", section: 0, from: 1, to: 2 } },
  { required: "height", candidate: { intent: "MoveImage", section: 0, from: 1, to: 2, width: 100, height: 100 } },
  { required: "all", candidate: { intent: "Replace", query: "a", replacement: "b", case_sensitive: false, whole_word: false, all: true } },
  { required: "block", candidate: { intent: "SetCharFmt", section: 0, block: 1, bold: true } },
  { required: "widths", candidate: { intent: "SetTableColWidths", section: 0, index: 1, widths: [2, 1] } },
  { required: "bottom_mm", candidate: { intent: "SetPageMargins", section: 0, left_mm: 20, right_mm: 20, top_mm: 20, bottom_mm: 15 } },
];

function withoutKey(candidate: Readonly<Record<string, unknown>>, key: string): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(candidate).filter(([candidateKey]) => candidateKey !== key));
}

describe("parseExactIntents", () => {
  it("accepts every supported Intent variant without changing bytes or order", () => {
    const candidates = cases.map((entry) => entry.candidate);

    expect(parseExactIntents(JSON.stringify(candidates))).toEqual(candidates);
  });

  it.each(cases)("rejects an unknown key on $candidate.intent", ({ candidate }) => {
    expect(parseExactIntents([{ ...candidate, unexpected: true }])).toEqual([]);
  });

  it.each(cases)("rejects a missing required field on $candidate.intent", ({ candidate, required }) => {
    expect(parseExactIntents([withoutKey(candidate, required)])).toEqual([]);
  });

  it("rejects nested unknown keys, mistyped scalars, unsafe indices, reversed ranges, and mismatched chart data", () => {
    const malformed = [
      { intent: "SetTableCellRuns", section: 0, index: 1, row: 0, col: 0, runs: [{ text: "x", unknown: true }] },
      { intent: "SetParagraphText", section: 0, block: "1", text: "x" },
      { intent: "DeleteBlock", section: 0, index: Number.MAX_SAFE_INTEGER },
      { intent: "SetCellRangeShade", section: 0, index: 1, r0: 2, c0: 0, r1: 1, c1: 1 },
      { intent: "InsertChartAt", section: 0, chart: { type: "bar", categories: ["x", "y"], series: [{ name: "s", values: [1] }] } },
    ];

    expect(parseExactIntents(malformed)).toEqual([]);
  });
});
