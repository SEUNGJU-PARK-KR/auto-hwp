import type { Anchor, Intent } from "@auto-hwp/ai-protocol";

function parseGridCells(docContext: string): Array<{ readonly row: number; readonly col: number; readonly empty: boolean }> {
  const cells: Array<{ readonly row: number; readonly col: number; readonly empty: boolean }> = [];
  const pattern = /\(r(\d+)c(\d+)\)([^|\n]*)/g;
  let match = pattern.exec(docContext);
  while (match !== null) {
    const row = match[1];
    const col = match[2];
    const value = match[3];
    if (row !== undefined && col !== undefined && value !== undefined) {
      cells.push({ row: Number.parseInt(row, 10), col: Number.parseInt(col, 10), empty: value.trim() === "_빈칸_" });
    }
    match = pattern.exec(docContext);
  }
  return cells;
}

export function mockIntents(instruction: string, anchors: readonly Anchor[], docContext: string): Intent[] {
  const anchor = anchors[0];
  const instructionText = instruction.trim();
  if (/삭제/.test(instructionText) && anchor) {
    return [{ intent: "DeleteBlock", section: anchor.section, index: anchor.block }];
  }

  const replacement = instructionText.match(/['"“”]?([^'"“”\s]+?)['"“”]?\s*(?:을|를)\s*['"“”]?([^'"“”\s]+?)['"“”]?\s*(?:로|으로)\s*(?:전부\s*|모두\s*)?(?:바꿔|바꾸|치환)/);
  const query = replacement?.[1];
  const replacementText = replacement?.[2];
  if (query !== undefined && replacementText !== undefined) {
    return [{ intent: "Replace", query, replacement: replacementText, case_sensitive: false, whole_word: false, all: true }];
  }

  if (/(차트|그래프)/.test(instructionText) && /(만들|삽입|넣|그려|생성|추가)/.test(instructionText)) {
    const type = /원|파이|pie/i.test(instructionText) ? "pie" : /선|꾾은|라인|line/i.test(instructionText) ? "line" : "bar";
    return [
      {
        intent: "InsertChartAt",
        section: anchor?.section ?? 0,
        index: anchor ? anchor.block : null,
        chart: {
          type,
          title: "연도별 매출",
          categories: ["2024", "2025", "2026"],
          series: [{ name: "매출", values: [10, 18, 30] }],
        },
      },
    ];
  }

  if (/표/.test(instructionText) && /(삽입|넣|추가|만들)/.test(instructionText) && !/행/.test(instructionText)) {
    const dimensions = instructionText.match(/(\d+)\s*[x×]\s*(\d+)/);
    const rows = Math.max(1, Math.min(20, dimensions?.[1] === undefined ? 2 : Number.parseInt(dimensions[1], 10)));
    const columns = Math.max(1, Math.min(20, dimensions?.[2] === undefined ? 2 : Number.parseInt(dimensions[2], 10)));
    const grid = Array.from({ length: rows }, () => Array.from({ length: columns }, () => ({})));
    return [{ intent: "InsertTableAt", section: anchor?.section ?? 0, index: anchor ? anchor.block : null, rows: grid }];
  }

  if (/행/.test(instructionText) && /(추가|삽입|넣)/.test(instructionText) && anchor && (anchor.kind === "table" || anchor.kind === "cell" || anchor.kind === "range")) {
    return [{ intent: "TableAppendRow", section: anchor.section, index: anchor.block }];
  }

  if (/(채워|채우|입력|작성)/.test(instructionText) && anchor && (anchor.kind === "table" || anchor.kind === "cell")) {
    const blanks = parseGridCells(docContext).filter((cell) => cell.empty);
    if (blanks.length > 0) {
      return blanks.map((cell) => ({ intent: "SetTableCell", section: anchor.section, index: anchor.block, row: cell.row, col: cell.col, text: "PoC ✔" }));
    }
  }

  if (!anchor) return [];
  if (anchor.kind === "table" || anchor.kind === "range" || anchor.kind === "cell") {
    return [{ intent: "SetTableCell", section: anchor.section, index: anchor.block, row: anchor.rows?.[0] ?? 0, col: anchor.cols?.[0] ?? 0, text: "PoC ✔" }];
  }
  if (anchor.kind === "paragraph") {
    return [{ intent: "SetParagraphText", section: anchor.section, block: anchor.block, text: instructionText.slice(0, 60) || "PoC ✔" }];
  }
  return [];
}
