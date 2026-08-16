import { extractJsonArray, type Intent, validateResponse } from "@auto-hwp/ai-protocol";
import { z } from "zod";

const INDEX_MAX = 1_000_000;
const TEXT_MAX = 20_000;
const COLLECTION_MAX = 1_000;
const index = z.number().int().min(0).max(INDEX_MAX);
const positiveInteger = z.number().int().min(1).max(INDEX_MAX);
const text = z.string().max(TEXT_MAX);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const optionalColor = color.nullable().optional();
const optionalIndex = index.nullable().optional();
const finiteNumber = z.number().finite().min(-1_000_000_000_000).max(1_000_000_000_000);
const positiveNumber = z.number().finite().positive().max(1_000_000_000);
const nonNegativeNumber = z.number().finite().min(0).max(1_000_000_000);
const align = z.enum(["left", "center", "right", "justify", "distribute"]);

const run = z
  .object({
    text: text.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    size_pt: positiveNumber.max(1_000).optional(),
    color: color.optional(),
    highlight: color.optional(),
    font: z.string().max(512).optional(),
  })
  .strict();

const runs = z.array(run).max(COLLECTION_MAX);
const cellPath = z
  .array(z.object({ block: index, row: index, col: index }).strict())
  .min(1)
  .max(16);
const cell = z
  .object({
    text: text.optional(),
    col_span: z.number().int().min(1).max(100).optional(),
    row_span: z.number().int().min(1).max(100).optional(),
    bold: z.boolean().optional(),
    shade: optionalColor,
  })
  .strict();
const rows = z.array(z.array(cell).min(1).max(100)).min(1).max(100);

const para = z
  .object({
    style: z.string().max(512).optional(),
    align: z.enum(["left", "center", "right", "justify", "distribute", "distribute_space"]).optional(),
    line_spacing_pct: z.number().int().min(1).max(1_000).optional(),
    indent_pt: finiteNumber.min(-10_000).max(10_000).optional(),
    margin_left_pt: finiteNumber.min(-10_000).max(10_000).optional(),
    margin_right_pt: finiteNumber.min(-10_000).max(10_000).optional(),
    space_before_pt: finiteNumber.min(-10_000).max(10_000).optional(),
    space_after_pt: finiteNumber.min(-10_000).max(10_000).optional(),
  })
  .strict();

const chartSeries = z
  .object({ name: z.string().max(512), values: z.array(finiteNumber).min(1).max(COLLECTION_MAX) })
  .strict();
const chart = z
  .object({
    type: z.enum(["bar", "pie", "line"]),
    title: z.string().max(2_000).optional(),
    categories: z.array(z.string().max(2_000)).min(1).max(COLLECTION_MAX),
    series: z.array(chartSeries).min(1).max(100),
    width: positiveNumber.optional(),
    height: positiveNumber.optional(),
  })
  .strict();

const intentSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("SetTableCell"), section: index, index, row: index, col: index, text }).strict(),
  z.object({ intent: z.literal("SetTableCellRuns"), section: index, index, row: index, col: index, runs, path: cellPath.optional() }).strict(),
  z.object({ intent: z.literal("SetParagraphText"), section: index, block: index, text }).strict(),
  z.object({ intent: z.literal("SetCellRangeShade"), section: index, index, r0: index, c0: index, r1: index, c1: index, shade: optionalColor }).strict(),
  z
    .object({
      intent: z.literal("SetCellRangeFmt"),
      section: index,
      index,
      r0: index,
      c0: index,
      r1: index,
      c1: index,
      bold: z.boolean().nullable().optional(),
      italic: z.boolean().nullable().optional(),
      size_pt: positiveNumber.max(1_000).nullable().optional(),
      font: z.string().max(512).nullable().optional(),
      color: optionalColor,
      align: align.nullable().optional(),
    })
    .strict(),
  z.object({ intent: z.literal("ApplyContent"), json: z.string().max(200_000) }).strict(),
  z.object({ intent: z.literal("InsertTableAt"), section: index, index: optionalIndex, rows }).strict(),
  z.object({ intent: z.literal("InsertParagraphAt"), section: index, index: optionalIndex, runs, para: para.optional() }).strict(),
  z
    .object({
      intent: z.literal("InsertImage"),
      section: index,
      block: optionalIndex,
      data_b64: z.string().min(1).max(14_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/),
      width: positiveInteger.max(100_000_000),
      height: positiveInteger.max(100_000_000),
    })
    .strict(),
  z.object({ intent: z.literal("InsertChartAt"), section: index, index: optionalIndex, chart }).strict(),
  z.object({ intent: z.literal("TableInsertRows"), section: index, index, at: index, count: positiveInteger, cols: positiveInteger }).strict(),
  z.object({ intent: z.literal("TableAppendRow"), section: index, index }).strict(),
  z.object({ intent: z.literal("DeleteBlock"), section: index, index }).strict(),
  z.object({ intent: z.literal("MoveBlock"), section: index, from: index, to: index }).strict(),
  z.object({ intent: z.literal("MoveImage"), section: index, from: index, to: index, width: positiveInteger.max(100_000_000), height: positiveInteger.max(100_000_000) }).strict(),
  z
    .object({
      intent: z.literal("Replace"),
      query: z.string().min(1).max(TEXT_MAX),
      replacement: text,
      case_sensitive: z.boolean(),
      whole_word: z.boolean(),
      all: z.boolean(),
    })
    .strict(),
  z
    .object({
      intent: z.literal("SetCharFmt"),
      section: index,
      block: index,
      cell: z.tuple([index, index]).nullable().optional(),
      bold: z.boolean().nullable().optional(),
      italic: z.boolean().nullable().optional(),
      size_pt: positiveNumber.max(1_000).nullable().optional(),
      font: z.string().max(512).nullable().optional(),
    })
    .strict(),
  z.object({ intent: z.literal("SetTableColWidths"), section: index, index, widths: z.array(positiveInteger).min(1).max(COLLECTION_MAX) }).strict(),
  z.object({ intent: z.literal("SetPageMargins"), section: index, left_mm: nonNegativeNumber.max(1_000), right_mm: nonNegativeNumber.max(1_000), top_mm: nonNegativeNumber.max(1_000), bottom_mm: nonNegativeNumber.max(1_000) }).strict(),
]);

function hasValidCrossFieldBounds(intent: z.infer<typeof intentSchema>): boolean {
  switch (intent.intent) {
    case "SetCellRangeShade":
    case "SetCellRangeFmt":
      return intent.r0 <= intent.r1 && intent.c0 <= intent.c1;
    case "InsertChartAt":
      return intent.chart.series.every((series) => series.values.length === intent.chart.categories.length);
    case "SetTableCell":
    case "SetTableCellRuns":
    case "SetParagraphText":
    case "ApplyContent":
    case "InsertTableAt":
    case "InsertParagraphAt":
    case "InsertImage":
    case "TableInsertRows":
    case "TableAppendRow":
    case "DeleteBlock":
    case "MoveBlock":
    case "MoveImage":
    case "Replace":
    case "SetCharFmt":
    case "SetTableColWidths":
    case "SetPageMargins":
      return true;
  }
}

export function parseExactIntents(input: unknown, onDrop?: (reason: string) => void): Intent[] {
  const candidates = typeof input === "string" ? extractJsonArray(input) : input;
  if (!Array.isArray(candidates)) return [];
  const exact: Intent[] = [];
  for (const candidate of candidates) {
    const parsed = intentSchema.safeParse(candidate);
    if (parsed.success && hasValidCrossFieldBounds(parsed.data)) exact.push(parsed.data);
    else onDrop?.("dropped invalid intent schema");
  }
  return validateResponse(exact, { onDrop });
}
