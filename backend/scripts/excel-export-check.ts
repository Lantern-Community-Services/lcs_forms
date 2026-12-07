/**
 * Writes Excel files through the code-form export (apps/exports.ts) — a Hot
 * Foods–style report and the awkward cases (headers that repeat, a sheet named
 * Summary or History, control characters, very long text, old dates) — so they
 * can be opened in Excel to check none of them needs repairing.
 *
 *   npx tsx scripts/excel-export-check.ts <out-dir>
 *   powershell -File scripts/excel-open-check.ps1 <out-dir>
 *
 * The second step needs Excel on the machine; it opens each file and reports
 * any that Excel had to repair.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ExcelJS from "exceljs";
import { buildExport, exportSpec, type ExportSpec } from "../src/apps/exports.js";

const out = resolve(process.argv[2] ?? "excel-check");
mkdirSync(out, { recursive: true });

const sites = ["Prospect House", "Kenmore Hall", "Narragansett", "Ruppert House"];
const types = ["Individual Meals", "Holiday Meals", "Family Style Meal"];
const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);

const hotFoods: ExportSpec = {
  format: "xlsx",
  filename: "hot-foods-report-2026-11-01-to-2026-11-30",
  title: "Hot Foods report",
  subtitle: "All my sites · Nov 1 – 30, 2026",
  stats: [
    { label: "Meals served", value: "4,210" },
    { label: "Entries", value: 3100 },
  ],
  sheets: [
    {
      name: "Meals per day",
      columns: [{ key: "day", label: "Day", type: "date" }, { key: "entries", label: "Entries", type: "number" }, ...types.map((t, i) => ({ key: `m${i}`, label: t, type: "number" as const })), { key: "meals", label: "Meals", type: "number" }],
      rows: days.map((day, d) => ({ day, entries: 90 + d, m0: 80 + d, m1: d % 3, m2: 10, meals: 90 + d + (d % 3) })),
      totals: true,
    },
    {
      name: "By site",
      columns: [{ key: "name", label: "Site", width: 22 }, { key: "type", label: "Type" }, ...types.map((t, i) => ({ key: `m${i}`, label: t, type: "number" as const })), { key: "meals", label: "Meals", type: "number" }, { key: "residents", label: "Residents", type: "number" }],
      rows: sites.map((name, i) => ({ name, type: i % 2 ? "Shelter" : "Supportive", m0: 900 - i * 50, m1: 60, m2: 40, meals: 1000 - i * 50, residents: 60 + i })),
      totals: true,
    },
    {
      name: "Daily detail",
      columns: [{ key: "day", label: "Day", type: "date" }, { key: "weekday", label: "Weekday" }, { key: "site", label: "Site", width: 22 }, { key: "type", label: "Site type" }, { key: "item", label: "Meal type", width: 20 }, { key: "meals", label: "Meals", type: "number" }],
      rows: days.flatMap((day) => sites.flatMap((site, s) => types.map((item, t) => ({ day, weekday: "Monday", site, type: s % 2 ? "Shelter" : "Supportive", item, meals: 1 + ((s + t) % 7) })))),
      totals: true,
    },
    {
      name: "Meal types by site",
      columns: [{ key: "site", label: "Site" }, { key: "type", label: "Meal type" }, { key: "meals", label: "Meals", type: "number" }],
      rows: sites.flatMap((site) => types.map((type, i) => ({ site, type, meals: 100 * (i + 1) }))),
      totals: true,
    },
    {
      name: "When served",
      columns: [{ key: "day", label: "Day" }, { key: "hour", label: "Hour" }, { key: "meals", label: "Meals", type: "number" }],
      rows: [],
    },
  ],
};

// What a form's own page might hand over: repeated and clashing headers, Excel's reserved sheet name,
// a sheet called Summary next to the stats' Summary, characters XML can't hold, and text past Excel's cell limit.
const awkward: ExportSpec = {
  format: "xlsx",
  filename: "awkward",
  title: "Awkward export",
  stats: [{ label: "Rows", value: 3 }],
  sheets: [
    {
      name: "Summary",
      columns: [
        { key: "a", label: "Site" },
        { key: "b", label: "site" },
        { key: "c", label: "Site" },
        { key: "d", label: "Notes\nmore" },
        { key: "e", label: "When", type: "datetime" },
        { key: "f", label: "Born", type: "date" },
        { key: "g", label: "Amount", type: "number" },
      ],
      rows: [
        { a: "=HYPERLINK(\"x\")", b: "tab\there", c: "bell\u0007 and nul\u0000 and \u001b esc", d: "x".repeat(40_000), e: "2026-11-30T23:30:00Z", f: "1899-12-25", g: "12.5" },
        { a: "ok", b: "￾ odd", c: "\uD800 lone surrogate", d: "", e: "not a date", f: "2026-02-30", g: Number.NaN },
        { a: { nested: true }, b: [1, 2], c: null, d: undefined, e: null, f: null, g: Infinity },
      ],
    },
    { name: "History", columns: [{ key: "x", label: "X" }], rows: [{ x: 1 }] },
    { name: "'Quoted'", columns: [{ key: "x", label: "X" }], rows: [{ x: 1 }] },
    { name: "A1", columns: [{ key: "x", label: "X" }], rows: [{ x: 1 }] },
    { name: "a1", columns: [{ key: "x", label: "X" }], rows: [{ x: 1 }] },
    { name: "Table: [one]/two*?", columns: [{ key: "x", label: "X" }], rows: [{ x: 1 }] },
    // Totals over columns whose names need escaping in a formula.
    {
      name: "Tom's totals",
      columns: [{ key: "a", label: "Unit #", type: "number" }, { key: "b", label: "Tom's [count]", type: "number" }, { key: "c", label: "Plain", type: "number" }],
      rows: [{ a: 1, b: 2.5, c: 3 }, { a: 4, b: 5, c: 6 }],
      totals: true,
    },
  ],
};

for (const spec of [hotFoods, awkward]) {
  const parsed = exportSpec.safeParse(spec);
  if (!parsed.success) {
    console.error(`${spec.filename}: the spec doesn't parse:`, parsed.error.issues);
    process.exitCode = 1;
    continue;
  }
  const file = await buildExport(parsed.data, "Excel check");
  writeFileSync(join(out, file.filename), file.body);
  // Read it back, as a second opinion on what was written.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.body as unknown as ArrayBuffer);
  console.log(`${file.filename}: ${wb.worksheets.map((w) => `"${w.name}"`).join(", ")}`);
}
console.log(`Wrote to ${out}`);
