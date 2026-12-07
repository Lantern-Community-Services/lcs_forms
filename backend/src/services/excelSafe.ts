/**
 * What Excel insists on in an .xlsx, so a file the site writes opens without
 * Excel offering to repair it. Excel doesn't say what was wrong; it rebuilds
 * the workbook and drops what it didn't like (a whole table, often). Each rule
 * here is one that has caused that:
 *
 * - Text: XML 1.0 can't hold most control characters (a pasted bell or escape,
 *   a NUL from a scanner) or a lone surrogate; a cell holds at most 32,767
 *   characters.
 * - Sheet names: 1–31 characters, none of \ / ? * [ ] :, no apostrophe at
 *   either end, unique ignoring case, and never "History" (Excel's own).
 * - Table names: unique in the workbook, a letter first, then letters, digits,
 *   _ or . — and not something Excel could read as a cell, so not "T1" or
 *   "TBL1" (columns run to XFD) or "R1C1". An underscore rules that out.
 * - A table's column names: non-empty, one line, unique ignoring case.
 */

const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Excel's limit on one cell's text. */
export const CELL_MAX = 32_767;

/** Text an .xlsx cell can hold: characters XML forbids taken out, and cut (with …) at Excel's limit. */
export function excelText(s: string): string {
  const t = s.replace(XML_BAD, "");
  if (t.length <= CELL_MAX) return t;
  const cut = t.slice(0, CELL_MAX - 1);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

/** A row of cells with its text made safe for an .xlsx (excelText); numbers, dates and blanks as they are. */
export const excelRow = <T>(cells: T[]) => cells.map((c) => (typeof c === "string" ? excelText(c) : c));

/** One line of text: tabs and line breaks become spaces, runs of space one. */
const oneLine = (s: string) => excelText(s).replace(/\s+/g, " ").trim();

/** Worksheet names for one workbook: each call returns a valid name not used yet. */
export function sheetNamer() {
  const used = new Set<string>();
  const tidy = (s: string) => s.replace(/^'+|'+$/g, "").trim();
  return (wanted: string, fallback = "Sheet"): string => {
    let base = tidy(tidy(oneLine(wanted).replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ")).slice(0, 31));
    if (!base) base = fallback;
    if (base.toLowerCase() === "history") base = "History (sheet)";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = `${tidy(base.slice(0, 31 - suffix.length))}${suffix}`;
    }
    used.add(name.toLowerCase());
    return name;
  };
}

/** Table names for one workbook, from what the sheet is called: "Meals per day" → "Table_Meals_per_day". */
export function tableNamer() {
  const used = new Set<string>();
  return (from: string): string => {
    const words = from.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
    const base = `Table_${words.join("_") || "Data"}`.slice(0, 200);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    used.add(name.toLowerCase());
    return name;
  };
}

/** A table's column names: "Site", "site" and "Site" become "Site", "site (2)" and "Site (3)". */
export function headerNames(labels: string[]): string[] {
  const used = new Set<string>();
  return labels.map((label, i) => {
    const base = oneLine(label).slice(0, 240) || `Column ${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** A column name inside a structured reference (Table_X[Unit #]): ' # [ ] are escaped with '. */
export const structuredRef = (column: string) => column.replace(/['#[\]]/g, "'$&");
