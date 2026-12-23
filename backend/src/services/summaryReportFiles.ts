import { buildExport, type ExportSpec } from "../apps/exports.js";
import { today } from "../apps/time.js";
import { exactly, say } from "./smallNumbers.js";
import { formulaSafe } from "./spreadsheetSafe.js";
import { HOW_HIDDEN, type Cell, type Report, type ReportSection, type ReportTable } from "./summaryReports.js";

/**
 * A summary report as a PDF or CSV. Made from the same Report the page is sent,
 * so a download can't hold a number the page doesn't show.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-03" → March 2026; "2026-Q1" → January to March 2026; "2026" as it is. */
export function periodName(p: string): string {
  const q = /^(\d{4})-Q([1-4])$/.exec(p);
  if (q) return `${MONTHS[(Number(q[2]) - 1) * 3]} to ${MONTHS[Number(q[2]) * 3 - 1]} ${q[1]}`;
  const m = /^(\d{4})-(\d\d)(?:-(\d\d))?$/.exec(p);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[3] ? `${Number(m[3])}, ` : ""}${m[1]}` : p;
}

const NOT_SHOWN = "Not shown";
/** A cell in words, as the page says it (frontend/src/screens/Reports.tsx). */
export function cellText(c: Cell): string {
  if ("text" in c) return c.text;
  if ("percent" in c) return c.percent === null ? NOT_SHOWN : `${c.percent}%`;
  if ("days" in c) return c.days === null ? NOT_SHOWN : say(exactly(c.days));
  return say(c.told);
}

export function coverage(r: Report): string {
  const when = r.asOf ? `As of ${periodName(r.asOf)}` : r.from && r.to ? (r.from === r.to ? periodName(r.from) : `${periodName(r.from)} to ${periodName(r.to)}`) : "";
  return [r.site?.name ?? "All sites", when].filter(Boolean).join(" · ");
}

const heading = (s: ReportSection, t: string) => (s.title ? `${s.title}: ${t.toLowerCase()}` : t);
const nameOf = (s: ReportSection, t: ReportTable) => heading(s, t.title);
const labelOf = (row: ReportTable["rows"][number]) => (row.period ? periodName(row.period) : row.label);

function notesOf(r: Report): string[] {
  const notes = r.sections.flatMap((s) => [
    ...(s.empty ? [heading(s, s.empty)] : []),
    ...s.tables.flatMap((t) => (t.note ? [`${heading(s, t.title)}: ${t.note}`] : [])),
    ...s.notes.map((n) => (s.title ? `${s.title}. ${n}` : n)),
  ]);
  return [...new Set([...notes, HOW_HIDDEN])];
}

function csv(r: Report): Buffer {
  const cell = (s: string) => {
    const t = formulaSafe(s);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const line = (cells: string[]) => cells.map(cell).join(",");
  const lines = [line([r.title]), line([coverage(r)])];
  for (const s of r.sections) {
    if (s.tiles.length) lines.push("", line([heading(s, "Totals")]), ...s.tiles.map((t) => line([t.label, cellText(t.cell)])));
    for (const t of s.tables) {
      lines.push("", line([nameOf(s, t)]), line(t.columns), ...t.rows.map((row) => line([labelOf(row), ...row.cells.map(cellText)])));
    }
  }
  lines.push("", line(["Notes"]), ...notesOf(r).map((n) => line([n])));
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join("\r\n") + "\r\n", "utf8")]);
}

function pdfSpec(r: Report, filename: string): ExportSpec {
  const cut = (s: string) => (s.length > 31 ? `${s.slice(0, 30).trimEnd()}…` : s);
  return {
    format: "pdf",
    filename,
    title: r.title,
    subtitle: coverage(r),
    // "Supportive: incidents": a tile has room for about that much.
    stats: r.sections.flatMap((s) => s.tiles.map((t) => ({ label: s.title ? `${s.title.replace(" housing", "")}: ${t.label}` : t.label, value: cellText(t.cell) }))).slice(0, 12),
    sheets: [
      ...r.sections.flatMap((s) =>
        s.tables.map((t) => ({
          name: cut(heading(s, t.title)),
          columns: t.columns.map((label, i) => ({ key: `c${i}`, label, width: i ? 14 : 36 })),
          rows: t.rows.map((row) => Object.fromEntries([labelOf(row), ...row.cells.map(cellText)].map((v, i) => [`c${i}`, v]))),
        }))
      ),
      { name: "Notes", columns: [{ key: "n", label: "About these numbers" }], rows: notesOf(r).map((n) => ({ n })) },
    ],
    footer: "Lantern Community Services. Totals only.",
  };
}

export async function reportFile(r: Report, format: "pdf" | "csv", by: string): Promise<{ body: Buffer; mime: string; filename: string }> {
  const span = r.asOf ?? (r.from === r.to ? r.from : `${r.from} to ${r.to}`) ?? today();
  const name = `${r.title} - ${r.site?.name ?? "All sites"} - ${span}`.replace(/[\\/:*?"<>|]+/g, "-");
  if (format === "csv") return { body: csv(r), mime: "text/csv; charset=utf-8", filename: `${name}.csv` };
  return buildExport(pdfSpec(r, name), by);
}
