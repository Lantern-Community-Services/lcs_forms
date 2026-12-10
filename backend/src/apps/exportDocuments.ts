import { z } from "zod";

/**
 * "Paper form" pages for a code form's PDF export (spec.documents): a record
 * laid out like the form people know on paper — a title block, shaded section
 * bars, labelled boxes in rows, rows of check boxes with the chosen ones
 * ticked, and signature images — instead of a question/answer table. Each
 * document starts on its own page. Only the PDF draws them.
 *
 * Two looks. "lantern" (the default) is the app's own paper style: shaded bars
 * and boxes. "official" copies a government or agency form as it's printed —
 * black on white, Helvetica (Arial's metrics), bordered cells that touch, a
 * logo and form number in the header, a centred bold title — for records that
 * must look like the agency's own form (a DHS incident report, a DHS-31
 * notice). The extra blocks (text, pairs, table, signatures, lines, rule,
 * space, pageBreak) work in both looks.
 */

const text = (max: number) => z.string().max(max);
// Windows line breaks (text pasted into the old forms) would print as a stray glyph.
const body = (max: number) => text(max).transform((v) => v.replace(/\r\n?/g, "\n"));
const IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const image = (max: number) => z.string().max(max).regex(IMAGE, "An image is a PNG or JPEG data: URL.");
const align = z.enum(["left", "center", "right"]);
const size = z.number().min(6).max(18);
/** A share of the line: the widths in one row are relative to each other. */
const share = z.number().min(0.1).max(1000).default(1);

const docField = z.object({
  label: text(120).default(""),
  value: body(8000).default(""),
  /** Share of the row (the row's widths are relative to each other). */
  width: share,
  /** A signature or other image (PNG or JPEG data: URL), drawn inside the box. */
  image: image(600_000).optional(),
  /** The box's height in lines, at least (it grows to fit its text). */
  lines: z.number().int().min(1).max(20).optional(),
});

const run = z.object({ text: body(20_000), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional() });

const signature = z.object({
  /** Under the line ("Staff Signature"), or left of it with caption "left" ("Report Prepared By/Signature:"). */
  label: text(160).default(""),
  /** Written on the line: a printed name, a title, a date. */
  value: text(300).default(""),
  /** A signature drawn on the line (PNG or JPEG data: URL). */
  image: image(600_000).optional(),
  width: share,
});

const docBlock = z.discriminatedUnion("type", [
  /** A shaded bar: the section's title on the left, an italic note on the right. Official: bold words, the note in bold italic after them. */
  z.object({ type: z.literal("section"), title: text(160), note: text(200).optional() }),
  /** One row of labelled boxes. Official: bordered cells that touch, the label inside. */
  z.object({ type: z.literal("fields"), fields: z.array(docField).min(1).max(6) }),
  /** Check boxes: every option, the checked ones ticked. Each inner array is one printed line. */
  z.object({
    type: z.literal("choices"),
    label: text(200).optional(),
    rows: z.array(z.array(text(160)).max(10)).max(20),
    checked: z.array(text(160)).max(200).default([]),
    /** Bold options (a "none of these" line). */
    strong: z.boolean().optional(),
    /** The label on the same line as the first options ("Was the client present?  [ ] Yes  [ ] No"). */
    inline: z.boolean().optional(),
  }),
  /** An italic line of guidance. */
  z.object({ type: z.literal("note"), text: text(1000) }),
  /**
   * A paragraph: plain text, or runs of bold / italic / underlined text ("BRIEF DESCRIPTION: (Who, what…)",
   * "On <u>12/09/2026</u> at <u>3:15</u> PM, your locker was opened."). check: a check box in front of it, ticked when true.
   */
  z.object({
    type: z.literal("text"),
    text: body(20_000).optional(),
    runs: z.array(run).max(60).optional(),
    size: size.optional(),
    align: align.optional(),
    /** Points from the left. */
    indent: z.number().min(0).max(300).optional(),
    check: z.boolean().nullable().optional(),
  }),
  /** One printed line of "Label: value" pairs, no boxes (a CARES print-out's header). width: share of the line. */
  z.object({
    type: z.literal("pairs"),
    items: z.array(z.object({ label: text(160).default(""), value: body(4000).default(""), width: share })).min(1).max(6),
    size: size.optional(),
    /** Bold labels. */
    strong: z.boolean().optional(),
    /** Each value on a line that runs to the end of its share, as a filled-in blank ("Shelter Name: ______"); one line
     *  each. An item with no label or value is empty space. */
    underline: z.boolean().optional(),
  }),
  /**
   * A bordered table: a header row, then rows of cells; a row { section } is a bold line across every column.
   * minRows pads it with empty rows (a form's blank lines); lines: each row's height in lines, at least.
   */
  z.object({
    type: z.literal("table"),
    columns: z.array(z.object({ label: text(160).default(""), width: share, align: align.default("left") })).min(1).max(14),
    rows: z.array(z.union([z.array(body(4000)).max(14), z.object({ section: text(300) })])).max(600).default([]),
    minRows: z.number().int().min(0).max(40).optional(),
    lines: z.number().int().min(1).max(10).optional(),
    size: size.optional(),
    header: z.enum(["plain", "shaded", "none"]).optional(),
  }),
  /**
   * Signature lines: rows of lines with a name, title, date or signature on them. caption "below" puts each
   * label under its line (a DHS-31); "left" puts it before the line ("Date: ______"). title: a bordered box with
   * a shaded title bar around the rows ("Supervising Shelter Staff"); a row { title } is another such bar inside
   * the same box. An item with no label, value or image is empty space.
   */
  z.object({
    type: z.literal("signatures"),
    title: text(160).optional(),
    caption: z.enum(["below", "left"]).optional(),
    rows: z.array(z.union([z.array(signature).min(1).max(4), z.object({ title: text(160) })])).min(1).max(10),
    size: size.optional(),
  }),
  /** Ruled lines with text written on them ("Comments: ____"), at least count lines. */
  z.object({ type: z.literal("lines"), label: text(160).optional(), value: body(8000).default(""), count: z.number().int().min(1).max(30).default(3), size: size.optional() }),
  /** A line across the page. */
  z.object({ type: z.literal("rule"), weight: z.number().min(0.3).max(4).optional() }),
  /** Empty space, in points. */
  z.object({ type: z.literal("space"), points: z.number().min(1).max(300).default(12) }),
  /** Carry on from the top of a new page. */
  z.object({ type: z.literal("pageBreak") }),
]);

export const exportDocument = z.object({
  title: text(160),
  /** "lantern" (default): the app's paper style. "official": a copy of an agency form (see above). */
  style: z.enum(["lantern", "official"]).optional(),
  /** Official: a logo at the top (PNG or JPEG data: URL), logoWidth points wide (default 150), left or centred. */
  logo: image(400_000).optional(),
  logoWidth: z.number().min(20).max(400).optional(),
  logoAlign: z.enum(["left", "center"]).optional(),
  /** Official: the form's number at the top right, small ("DHS-31 (E) 06/04/2019"). */
  formNumber: text(120).optional(),
  /** Official: the title's size in points (default 13.5). */
  titleSize: z.number().min(9).max(28).optional(),
  /** Right of the title, in small capitals (the organisation). */
  org: text(120).optional(),
  /** Under the title, above a hairline. */
  intro: text(600).optional(),
  /** Shown in red under the title, e.g. "VOIDED". */
  stamp: text(80).optional(),
  /** Left of each page's footer (the page number is on the right). */
  footer: text(160).optional(),
  blocks: z.array(docBlock).max(400),
});
export type ExportDocument = z.infer<typeof exportDocument>;
type Block = ExportDocument["blocks"][number];
type Doc = PDFKit.PDFDocument;
export type Page = { left: number; width: number; bottom: () => number };

const INK = "#111111";
const SOFT = "#555555";
const LABEL = "#777777";
const BAR_BG = "#e9edf1";
const BOX_BG = "#eceff9";
const BOX_LINE = "#a5abc4";
const TICK_OFF = "#7b8196";
const RED = "#b42318";
const BLACK = "#000000";
const GRAY_BAR = "#d9d9d9"; // a DHS form's shaded header cells

// The template's own sizes (points), so a typical record fits one page as the paper form does.
const PAD_X = 5;
const PAD_Y = 3;
const IMAGE_H = 18;
const LINE = 11.5; // one line of check boxes

/** The look being drawn, set per document. */
interface Look {
  official: boolean;
  ink: string;
  size: number; // values and labels
  labelSize: number;
  labelColor: string;
  gap: number; // between boxes in a row
  rowGap: number; // under a row of boxes
  boxFill: string | null;
  boxLine: string;
  boxLineWidth: number;
  tickSize: number;
}
const LANTERN: Look = { official: false, ink: INK, size: 9, labelSize: 8.5, labelColor: LABEL, gap: 12, rowGap: 3, boxFill: BOX_BG, boxLine: BOX_LINE, boxLineWidth: 0.6, tickSize: 7.5 };
const OFFICIAL: Look = { official: true, ink: BLACK, size: 10.5, labelSize: 10.5, labelColor: BLACK, gap: 0, rowGap: 0, boxFill: null, boxLine: BLACK, boxLineWidth: 0.8, tickSize: 9 };
let look: Look = LANTERN;

/** A page like this one (portrait, whatever the export's first page was). */
function newPage(doc: Doc) {
  doc.addPage({ size: [doc.page.width, doc.page.height], margins: doc.page.margins });
  doc.y = doc.page.margins.top;
}

/** Room for h points on this page, or a new page. */
function ensure(doc: Doc, h: number, page: Page) {
  if (doc.y + h > page.bottom()) newPage(doc);
}

function imageOf(dataUrl: string | undefined) {
  if (!dataUrl) return null;
  try {
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  } catch {
    return null;
  }
}

/** How wide an image is once fitted to w × h: read from a PNG's header; anything else is taken to fill w. */
function fittedWidth(img: Buffer, w: number, h: number) {
  if (img.length > 24 && img.readUInt32BE(0) === 0x89504e47) {
    const iw = img.readUInt32BE(16);
    const ih = img.readUInt32BE(20);
    if (iw > 0 && ih > 0) return Math.min(w, (iw * h) / ih);
  }
  return w;
}

/** Draws an image fitted to w × h at (x, y); one PDFKit can't read is left out rather than failing the file. */
function drawImage(doc: Doc, img: Buffer | null, x: number, y: number, w: number, h: number) {
  if (!img) return;
  try {
    doc.image(img, x, y, { fit: [w, h], valign: "bottom" });
  } catch {
    // left out
  }
}

function lineH(doc: Doc, s = look.size) {
  return doc.font("Helvetica").fontSize(s).currentLineHeight(true);
}

const fontOf = (bold?: boolean, italic?: boolean) => (bold ? (italic ? "Helvetica-BoldOblique" : "Helvetica-Bold") : italic ? "Helvetica-Oblique" : "Helvetica");

/** The title block: title and organisation on one line, the intro under a hairline. */
function drawHead(doc: Doc, d: ExportDocument, page: Page) {
  if (look.official) return drawOfficialHead(doc, d, page);
  const { left, width } = page;
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(19).fillColor(INK).text(d.title, left, y, { width: width * 0.7, lineBreak: false });
  const titleH = doc.currentLineHeight();
  if (d.org) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(SOFT);
    doc.text(d.org.toUpperCase(), left + width * 0.4, y + titleH - doc.currentLineHeight() - 3, { width: width * 0.6, align: "right", lineBreak: false });
  }
  doc.y = y + titleH + 4;
  if (d.stamp) {
    doc.font("Helvetica-Bold").fontSize(11).fillColor(RED).text(d.stamp, left, doc.y, { width });
    doc.y += 2;
  }
  if (d.intro) {
    doc.font("Helvetica-Oblique").fontSize(8).fillColor(SOFT).text(d.intro, left, doc.y, { width });
    doc.y += 3;
  }
  doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.6).strokeColor("#bbbbbb").stroke();
  doc.y += 4;
}

/** An agency form's header: the logo and form number, then the title in bold, centred. */
function drawOfficialHead(doc: Doc, d: ExportDocument, page: Page) {
  const { left, width } = page;
  const top = doc.y;
  let bottom = top;
  const logo = imageOf(d.logo);
  if (logo) {
    try {
      // openImage is PDFKit's (its types leave it out): the logo's own size, to keep its proportions.
      const img = (doc as unknown as { openImage(src: Buffer): { width: number; height: number } }).openImage(logo);
      const w = Math.min(d.logoWidth ?? 150, width * 0.6);
      const h = Math.min(90, (w * img.height) / img.width);
      const x = d.logoAlign === "center" ? left + (width - w) / 2 : left;
      doc.image(logo, x, top, { fit: [w, h] });
      bottom = top + h;
    } catch {
      // A logo PDFKit can't read is left out.
    }
  }
  if (d.formNumber) {
    doc.font("Helvetica").fontSize(7.5).fillColor(BLACK).text(d.formNumber, left + width * 0.45, top, { width: width * 0.55, align: "right", lineBreak: false });
    bottom = Math.max(bottom, top + 10);
  }
  doc.y = bottom + (bottom > top ? 22 : 4);
  doc.font("Helvetica-Bold").fontSize(d.titleSize ?? 13.5).fillColor(BLACK).text(d.title, left, doc.y, { width, align: "center" });
  if (d.stamp) doc.font("Helvetica-Bold").fontSize(11).fillColor(RED).text(d.stamp, left, doc.y + 2, { width, align: "center" });
  if (d.intro) doc.font("Helvetica-Oblique").fontSize(9).fillColor(BLACK).text(d.intro, left, doc.y + 2, { width, align: "center" });
  doc.x = left;
  doc.y += 12;
}

function drawSection(doc: Doc, b: Extract<Block, { type: "section" }>, page: Page) {
  const { left, width } = page;
  if (look.official) {
    // Bold words with the note after them in bold italic: "DHS REVIEW: To be completed by DHS Staff".
    ensure(doc, 8 + 14 + 30, page);
    doc.y += 8;
    doc.font("Helvetica-Bold").fontSize(look.size).fillColor(BLACK).text(b.title + (b.note ? " " : ""), left, doc.y, { width, continued: Boolean(b.note) });
    if (b.note) doc.font("Helvetica-BoldOblique").text(b.note);
    doc.x = left;
    doc.y += 4;
    return;
  }
  // A bar is never the last thing on a page: keep room for what follows it.
  ensure(doc, 5 + 17 + 40, page);
  // text() moves doc.y even with lineBreak: false, so the bar's top is kept.
  const y = doc.y + 5;
  const h = 17;
  doc.rect(left, y, width, h).fill(BAR_BG);
  doc.font("Helvetica-Bold").fontSize(10).fillColor(INK).text(b.title, left + 7, y + 4, { width: width * 0.6, lineBreak: false });
  if (b.note) doc.font("Helvetica-Oblique").fontSize(8).fillColor(SOFT).text(b.note, left + width * 0.4, y + 5, { width: width * 0.6 - 7, align: "right", lineBreak: false });
  doc.x = left;
  doc.y = y + h + 3;
}

function drawNote(doc: Doc, b: Extract<Block, { type: "note" }>, page: Page) {
  doc.font("Helvetica-Oblique").fontSize(look.official ? 9.5 : 8.5);
  const h = doc.heightOfString(b.text, { width: page.width });
  ensure(doc, h + 4, page);
  doc.y += 1;
  doc.fillColor(look.official ? BLACK : SOFT).text(b.text, page.left, doc.y, { width: page.width });
  doc.y += 2;
}

/** One check box, ticked or not, at (x, y): a square with an X when checked. */
function tick(doc: Doc, x: number, y: number, on: boolean) {
  const s = look.tickSize;
  doc.rect(x, y, s, s).lineWidth(0.7).strokeColor(on || look.official ? look.ink : TICK_OFF).stroke();
  if (on) {
    const p = s * 0.2;
    doc.moveTo(x + p, y + p).lineTo(x + s - p, y + s - p).moveTo(x + s - p, y + p).lineTo(x + p, y + s - p).lineWidth(1).strokeColor(look.ink).stroke();
  }
}

function drawChoices(doc: Doc, b: Extract<Block, { type: "choices" }>, page: Page) {
  const { left, width } = page;
  const on = new Set(b.checked);
  const font = b.strong ? "Helvetica-Bold" : "Helvetica";
  const BOX = look.tickSize;
  const SPACE = look.official ? 22 : 16; // between options on a line
  const lineStep = look.official ? lineH(doc) + 4 : LINE;
  const labelFont = look.official ? "Helvetica" : "Helvetica-BoldOblique";
  const labelSize = look.official ? look.size : look.labelSize;

  // An inline label starts the first line; the options follow it.
  doc.font(labelFont).fontSize(labelSize);
  const inlineW = b.label && b.inline ? doc.widthOfString(b.label) + 14 : 0;

  // Lay the options out first (a printed line that's too long wraps), so the group never splits.
  doc.font(font).fontSize(look.size);
  const lines: { label: string; x: number }[][] = [];
  for (const row of b.rows) {
    let line: { label: string; x: number }[] = [];
    let x = lines.length === 0 ? inlineW : 0;
    for (const label of row) {
      const w = BOX + 4 + doc.widthOfString(label);
      if (line.length && x + w > width) {
        lines.push(line);
        line = [];
        x = 0;
      }
      line.push({ label, x });
      x += w + SPACE;
    }
    if (line.length) lines.push(line);
  }
  const labelH = b.label && !b.inline ? lineStep : 0;
  ensure(doc, 2 + labelH + Math.max(1, lines.length) * lineStep + 2, page);
  doc.y += 2;
  if (b.label) {
    const y = doc.y;
    doc.font(labelFont).fontSize(labelSize).fillColor(look.official ? BLACK : SOFT).text(b.label, left, y, { width: b.inline ? inlineW : width, lineBreak: false });
    doc.y = y + labelH;
  }
  const boxDrop = (lineH(doc) - BOX) / 2 - 0.5;
  for (const line of lines) {
    const y = doc.y;
    doc.font(font).fontSize(look.size);
    for (const o of line) {
      const checked = on.has(o.label);
      tick(doc, left + o.x, y + Math.max(1, boxDrop), checked);
      doc.fillColor(look.ink).text(o.label, left + o.x + BOX + 4, y, { lineBreak: false });
    }
    doc.x = left;
    doc.y = y + lineStep;
  }
  if (!lines.length && b.inline) doc.y += lineStep;
  doc.y += 2;
}

type Laid = { label: string; x: number; w: number; value: string; image: Buffer | null; minH: number };

/** Official cells print their label inside, above the value. */
function insideLabelH(doc: Doc, f: Laid) {
  return look.official && f.label ? doc.font("Helvetica").fontSize(look.labelSize).heightOfString(f.label, { width: f.w - PAD_X * 2 }) + 3 : 0;
}

/** The height a box needs for this text (or image), at its width. */
function boxHeight(doc: Doc, f: Laid, value: string, first: boolean) {
  const inside = first ? insideLabelH(doc, f) : 0;
  doc.font("Helvetica").fontSize(look.size);
  const textH = value ? doc.heightOfString(value, { width: f.w - PAD_X * 2 }) : 0;
  return Math.max(f.minH, inside + (f.image ? IMAGE_H : textH) + PAD_Y * 2);
}

/** The longest start of `value` (whole words) that fits `h` points of box. */
function fitText(doc: Doc, value: string, w: number, h: number) {
  doc.font("Helvetica").fontSize(look.size);
  const words = value.split(/(\s+)/);
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (doc.heightOfString(words.slice(0, mid).join(""), { width: w }) <= h) lo = mid;
    else hi = mid - 1;
  }
  return { head: words.slice(0, lo).join("").trimEnd(), rest: words.slice(lo).join("").trimStart() };
}

function drawFields(doc: Doc, b: Extract<Block, { type: "fields" }>, page: Page) {
  const { left, width } = page;
  const GAP = look.gap;
  const total = b.fields.reduce((a, f) => a + f.width, 0);
  const free = width - GAP * (b.fields.length - 1);
  const minLine = lineH(doc);
  let x = left;
  const fields: Laid[] = b.fields.map((f) => {
    const w = (free * f.width) / total;
    // An official cell has room for its label and a line of writing, as the printed form does.
    const lines = f.lines ?? (look.official ? 2 : 1);
    const laid = { label: f.label, x, w, value: f.value, image: imageOf(f.image), minH: Math.max(1, lines) * minLine + PAD_Y * 2 + (look.official ? 8 : 0) };
    if (f.image && !f.lines) laid.minH = Math.max(laid.minH, IMAGE_H + PAD_Y * 2);
    x += w + GAP;
    return laid;
  });
  const labelled = !look.official && fields.some((f) => f.label);
  const LABEL_H = labelled ? 11 : 0;

  // A row that's longer than a page (a long narrative) carries on, box and all, on the next.
  let pending = fields.map((f) => f.value);
  let first = true;
  for (;;) {
    const need = Math.max(...fields.map((f, i) => boxHeight(doc, f, pending[i], first)));
    // A box that won't fit starts here anyway (and carries on) when there's room for a few lines.
    const start = Math.min(need, 3 * minLine + PAD_Y * 2);
    ensure(doc, start + LABEL_H + look.rowGap, page);
    const room = page.bottom() - doc.y - LABEL_H - look.rowGap;
    const h = Math.min(need, room);
    const y = doc.y;
    if (labelled) {
      doc.font("Helvetica").fontSize(look.labelSize).fillColor(LABEL);
      for (const f of fields) if (f.label) doc.text(first ? f.label : `${f.label} (continued)`, f.x, y, { width: f.w, lineBreak: false });
    }
    const top = y + LABEL_H;
    const next: string[] = [];
    fields.forEach((f, i) => {
      if (look.boxFill) doc.rect(f.x, top, f.w, h).lineWidth(look.boxLineWidth).fillAndStroke(look.boxFill, look.boxLine);
      else doc.rect(f.x, top, f.w, h).lineWidth(look.boxLineWidth).strokeColor(look.boxLine).stroke();
      let inside = 0;
      if (look.official && f.label) {
        doc.font("Helvetica").fontSize(look.labelSize).fillColor(look.labelColor).text(first ? f.label : `${f.label} (continued)`, f.x + PAD_X, top + PAD_Y + 1, { width: f.w - PAD_X * 2 });
        inside = insideLabelH(doc, f);
      }
      if (f.image && first) drawImage(doc, f.image, f.x + PAD_X, top + inside + PAD_Y, f.w - PAD_X * 2, Math.max(IMAGE_H, h - inside - PAD_Y * 2));
      const avail = h - inside - PAD_Y * 2;
      const { head, rest } = need > h ? fitText(doc, pending[i], f.w - PAD_X * 2, avail) : { head: pending[i], rest: "" };
      if (head) doc.font("Helvetica").fontSize(look.size).fillColor(look.ink).text(head, f.x + PAD_X, top + inside + PAD_Y + (look.official ? 1 : 0), { width: f.w - PAD_X * 2 });
      next.push(rest);
    });
    doc.x = left;
    doc.y = top + h + look.rowGap;
    pending = next;
    first = false;
    if (!pending.some(Boolean)) break;
    newPage(doc);
  }
}

/** A paragraph of runs. PDFKit flows a long one onto new pages itself, each like the current page. */
function drawText(doc: Doc, b: Extract<Block, { type: "text" }>, page: Page) {
  const runs = (b.runs ?? [{ text: b.text ?? "" }]).filter((r) => r.text !== "");
  const s = b.size ?? look.size;
  const boxed = b.check !== undefined;
  const indent = (b.indent ?? 0) + (boxed ? look.tickSize + 7 : 0);
  const x = page.left + indent;
  const width = page.width - indent;
  doc.font("Helvetica").fontSize(s);
  const all = runs.map((r) => r.text).join("") || " ";
  const h = doc.heightOfString(all, { width, lineGap: 1.5 });
  ensure(doc, Math.min(h, 3 * lineH(doc, s)) + 3, page);
  doc.y += 1.5;
  const y = doc.y;
  if (boxed) tick(doc, page.left + (b.indent ?? 0), y + (lineH(doc, s) - look.tickSize) / 2 - 0.5, b.check === true);
  if (!runs.length) {
    doc.y = y + lineH(doc, s);
  } else {
    runs.forEach((r, i) => {
      const opts = { width, align: b.align ?? "left", lineGap: 1.5, underline: Boolean(r.underline), continued: i < runs.length - 1 };
      doc.font(fontOf(r.bold, r.italic)).fontSize(s).fillColor(look.ink);
      if (i === 0) doc.text(r.text, x, y, opts);
      else doc.text(r.text, opts);
    });
  }
  doc.x = page.left;
  doc.y += 1.5;
}

/** One line of "Label: value" pairs; each wraps inside its share of the line. */
function drawPairs(doc: Doc, b: Extract<Block, { type: "pairs" }>, page: Page) {
  const s = b.size ?? look.size;
  const GAP = 10;
  const total = b.items.reduce((a, f) => a + f.width, 0);
  const free = page.width - GAP * (b.items.length - 1);
  let x = page.left;
  const items = b.items.map((it) => {
    const w = (free * it.width) / total;
    const laid = { ...it, x, w };
    x += w + GAP;
    return laid;
  });
  const join = (it: { label: string; value: string }) => (it.label && it.value ? `${it.label} ${it.value}` : it.label || it.value || " ");
  if (b.underline) {
    // A filled-in blank: the label, then a line to the end of its share with the value on it.
    const h = lineH(doc, s) + 4;
    ensure(doc, h + 4, page);
    const y = doc.y + 3;
    for (const it of items) {
      if (!it.label && !it.value) continue; // empty space
      doc.font(b.strong ? "Helvetica-Bold" : "Helvetica").fontSize(s).fillColor(look.ink);
      const lw = it.label ? Math.min(doc.widthOfString(it.label) + 5, it.w * 0.7) : 0;
      if (it.label) doc.text(it.label, it.x, y, { width: lw, lineBreak: false });
      const base = y + lineH(doc, s) - 1;
      doc.moveTo(it.x + lw, base).lineTo(it.x + it.w, base).lineWidth(0.7).strokeColor(look.official ? BLACK : BOX_LINE).stroke();
      if (it.value) doc.font("Helvetica").fontSize(s).fillColor(look.ink).text(it.value.replace(/\s+/g, " "), it.x + lw + 3, y, { width: Math.max(10, it.w - lw - 6), lineBreak: false, ellipsis: true });
    }
    doc.x = page.left;
    doc.y = y + h;
    return;
  }
  doc.font(b.strong ? "Helvetica-Bold" : "Helvetica").fontSize(s);
  const h = Math.max(...items.map((it) => doc.heightOfString(join(it), { width: it.w, lineGap: 1 })));
  ensure(doc, h + 3, page);
  const y = doc.y + 1.5;
  for (const it of items) {
    if (it.label) {
      doc.font(b.strong ? "Helvetica-Bold" : "Helvetica").fontSize(s).fillColor(look.ink).text(it.value ? `${it.label} ` : it.label, it.x, y, { width: it.w, lineGap: 1, continued: Boolean(it.value) });
      if (it.value) doc.font("Helvetica").text(it.value);
    } else if (it.value) {
      doc.font("Helvetica").fontSize(s).fillColor(look.ink).text(it.value, it.x, y, { width: it.w, lineGap: 1 });
    }
  }
  doc.x = page.left;
  doc.y = y + h + 1.5;
}

/** A bordered table; the header row is drawn again at the top of each new page. */
function drawTable(doc: Doc, b: Extract<Block, { type: "table" }>, page: Page) {
  const s = b.size ?? (look.official ? 10 : look.size);
  const total = b.columns.reduce((a, c) => a + c.width, 0);
  let x = page.left;
  const cols = b.columns.map((c) => {
    const w = (page.width * c.width) / total;
    const laid = { ...c, x, w };
    x += w;
    return laid;
  });
  const rows: (string[] | { section: string })[] = [...b.rows];
  while (rows.length < (b.minRows ?? 0)) rows.push(cols.map(() => ""));
  const header = b.header ?? (look.official ? "plain" : "shaded");
  const line = look.official ? BLACK : BOX_LINE;
  const minRow = (b.lines ?? 1) * doc.font("Helvetica").fontSize(s).currentLineHeight(true) + PAD_Y * 2 + 2;
  const cellH = (texts: string[], bold: boolean) =>
    Math.max(minRow, ...texts.map((t, i) => (t ? doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(s).heightOfString(t, { width: cols[i].w - PAD_X * 2 }) + PAD_Y * 2 + 2 : 0)));
  const headH = header === "none" ? 0 : cellH(cols.map((c) => c.label), true);

  const drawHeader = () => {
    if (header === "none") return;
    const y = doc.y;
    for (const c of cols) {
      if (header === "shaded") doc.rect(c.x, y, c.w, headH).fill(look.official ? GRAY_BAR : BAR_BG);
      doc.rect(c.x, y, c.w, headH).lineWidth(0.8).strokeColor(line).stroke();
      doc.font("Helvetica-Bold").fontSize(s).fillColor(look.ink).text(c.label, c.x + PAD_X, y + PAD_Y + 1, { width: c.w - PAD_X * 2, align: c.align });
    }
    doc.y = y + headH;
  };

  const firstH = rows.length ? (Array.isArray(rows[0]) ? cellH(rows[0] as string[], false) : minRow) : 0;
  ensure(doc, headH + firstH + 2, page);
  doc.y += 2;
  drawHeader();
  for (const r of rows) {
    if (!Array.isArray(r)) {
      const h = Math.max(minRow, doc.font("Helvetica-Bold").fontSize(s).heightOfString(r.section, { width: page.width - PAD_X * 2 }) + PAD_Y * 2 + 2);
      if (doc.y + h > page.bottom()) {
        newPage(doc);
        drawHeader();
      }
      const y = doc.y;
      doc.rect(page.left, y, page.width, h).lineWidth(0.8).strokeColor(line).stroke();
      doc.font("Helvetica-Bold").fontSize(s).fillColor(look.ink).text(r.section, page.left + PAD_X, y + PAD_Y + 1, { width: page.width - PAD_X * 2 });
      doc.y = y + h;
      continue;
    }
    const h = cellH(r, false);
    if (doc.y + h > page.bottom()) {
      newPage(doc);
      drawHeader();
    }
    const y = doc.y;
    cols.forEach((c, i) => {
      doc.rect(c.x, y, c.w, h).lineWidth(0.8).strokeColor(line).stroke();
      const t = r[i] ?? "";
      if (t) doc.font("Helvetica").fontSize(s).fillColor(look.ink).text(t, c.x + PAD_X, y + PAD_Y + 1, { width: c.w - PAD_X * 2, align: c.align });
    });
    doc.y = y + h;
  }
  doc.x = page.left;
  doc.y += 3;
}

/** Signature lines, in rows, optionally in a bordered box under a shaded title bar. */
function drawSignatures(doc: Doc, b: Extract<Block, { type: "signatures" }>, page: Page) {
  const s = b.size ?? look.size;
  const below = (b.caption ?? "below") === "below";
  const GAP = below ? 28 : 18;
  const SIG_H = 24; // room above the line for a signature or a name
  const capH = lineH(doc, s);
  const rowH = below ? SIG_H + 2 + capH + 12 : SIG_H + 10;
  const barH = capH + 6;
  const boxed = Boolean(b.title) || b.rows.some((r) => !Array.isArray(r));
  const PAD = boxed ? 18 : 0;
  const titleH = barH + 10; // a bar, and room under it
  const totalH = (b.title ? titleH : 0) + b.rows.reduce((a, r) => a + (Array.isArray(r) ? rowH : titleH), 0) + (boxed ? 2 : 0);
  ensure(doc, totalH + 4, page);
  const top = doc.y + 2;
  const left = page.left + PAD;
  const width = page.width - PAD * 2;
  const bar = (title: string, y: number) => {
    doc.rect(page.left, y, page.width, barH).fill(GRAY_BAR);
    doc.rect(page.left, y, page.width, barH).lineWidth(0.8).strokeColor(BLACK).stroke();
    doc.font("Helvetica-Bold").fontSize(s).fillColor(BLACK).text(title, page.left, y + 3.5, { width: page.width, align: "center", lineBreak: false });
  };
  let y = top;
  if (b.title) {
    bar(b.title, y);
    y += titleH;
  }
  for (const row of b.rows) {
    if (!Array.isArray(row)) {
      bar(row.title, y);
      y += titleH;
      continue;
    }
    const total = row.reduce((a, it) => a + it.width, 0);
    const free = width - GAP * (row.length - 1);
    let x = left;
    for (const it of row) {
      const w = (free * it.width) / total;
      if (!it.label && !it.value && !it.image) {
        x += w + GAP; // empty space
        continue;
      }
      const lineY = y + SIG_H;
      let lx = x;
      if (!below && it.label) {
        doc.font("Helvetica").fontSize(s).fillColor(look.ink);
        const lw = doc.widthOfString(it.label) + 6;
        doc.text(it.label, x, lineY - capH + 1, { width: lw, lineBreak: false });
        lx = x + Math.min(lw, w * 0.6);
      }
      doc.moveTo(lx, lineY).lineTo(x + w, lineY).lineWidth(0.7).strokeColor(look.official ? "#555555" : BOX_LINE).stroke();
      const img = imageOf(it.image);
      // A signature and a printed name on one line ("Report Prepared By/Signature: ___"): the name keeps the room
      // it needs, the signature gets the rest (at least 40pt), and the name follows the signature as drawn, on one
      // line: a long one is set smaller (down to 7pt), and cut short only if even that doesn't fit.
      const room = x + w - lx;
      doc.font("Helvetica").fontSize(s);
      const nameW = it.value ? doc.widthOfString(it.value) + 8 : 0;
      const box = img ? Math.max(0, Math.min(160, it.value ? Math.max(40, room - 6 - nameW) : room - 4)) : 0;
      const imgW = img ? fittedWidth(img, box, SIG_H - 2) : 0;
      if (img) drawImage(doc, img, lx + 2, y + 1, box, SIG_H - 2);
      if (it.value) {
        const vx = img ? lx + 2 + imgW + 6 : lx + 2;
        const vw = Math.max(10, x + w - vx - 2);
        const full = doc.font("Helvetica").fontSize(s).widthOfString(it.value);
        const vs = full > vw ? Math.max(7, (s * vw) / full) : s;
        const vh = lineH(doc, vs);
        doc.fontSize(vs).fillColor(look.ink).text(it.value, vx, lineY - vh + 1, { width: vw, height: vh, lineBreak: false, ellipsis: true });
      }
      if (below && it.label) doc.font("Helvetica").fontSize(s).fillColor(look.ink).text(it.label, x, lineY + 3, { width: w, lineBreak: false });
      x += w + GAP;
    }
    y += rowH;
  }
  if (boxed) {
    y += 2;
    doc.rect(page.left, top, page.width, y - top).lineWidth(1).strokeColor(BLACK).stroke();
  }
  doc.x = page.left;
  doc.y = y + 4;
}

/** The longest start of `value` (whole words) that fits one printed line of width w; a word longer than the line is cut. */
function oneLine(doc: Doc, value: string, w: number) {
  const nl = value.indexOf("\n");
  const para = nl >= 0 ? value.slice(0, nl) : value;
  const after = nl >= 0 ? value.slice(nl + 1) : "";
  if (doc.widthOfString(para) <= w) return { head: para, rest: after, broke: nl >= 0 };
  const words = para.split(/(\s+)/);
  let head = "";
  let i = 0;
  for (; i < words.length; i++) {
    if (doc.widthOfString(head + words[i]) > w) break;
    head += words[i];
  }
  if (!head.trim()) {
    // One long word: cut it to the line.
    let n = para.length;
    while (n > 1 && doc.widthOfString(para.slice(0, n)) > w) n--;
    return { head: para.slice(0, n), rest: para.slice(n) + (nl >= 0 ? "\n" + after : ""), broke: false };
  }
  return { head: head.trimEnd(), rest: words.slice(i).join("").trimStart() + (nl >= 0 ? "\n" + after : ""), broke: false };
}

/** Ruled lines with the text written on them, the label before the first. */
function drawLines(doc: Doc, b: Extract<Block, { type: "lines" }>, page: Page) {
  const s = b.size ?? look.size;
  const step = s * 1.9;
  doc.font("Helvetica").fontSize(s);
  const labelW = b.label ? doc.font("Helvetica-Bold").fontSize(s).widthOfString(b.label) + 8 : 0;
  doc.font("Helvetica").fontSize(s);
  // Break the text into printed lines first.
  const printed: string[] = [];
  let rest = b.value.trim();
  while (rest && printed.length < 400) {
    const w = page.width - (printed.length === 0 ? labelW : 0) - 4;
    const { head, rest: more } = oneLine(doc, rest, w);
    printed.push(head);
    rest = more;
  }
  const count = Math.max(b.count, printed.length);
  ensure(doc, Math.min(count, 3) * step + 4, page);
  doc.y += 2;
  for (let i = 0; i < count; i++) {
    if (doc.y + step > page.bottom()) newPage(doc);
    const base = doc.y + step - 3;
    const x0 = page.left + (i === 0 ? labelW : 0);
    if (i === 0 && b.label) doc.font("Helvetica-Bold").fontSize(s).fillColor(look.ink).text(b.label, page.left, base - lineH(doc, s) + 2, { lineBreak: false });
    doc.moveTo(x0, base).lineTo(page.left + page.width, base).lineWidth(0.6).strokeColor(look.official ? "#555555" : BOX_LINE).stroke();
    if (printed[i]) doc.font("Helvetica").fontSize(s).fillColor(look.ink).text(printed[i], x0 + 2, base - lineH(doc, s) + 2, { lineBreak: false });
    doc.y += step;
  }
  doc.x = page.left;
  doc.y += 3;
}

function drawRule(doc: Doc, b: Extract<Block, { type: "rule" }>, page: Page) {
  const w = b.weight ?? 1;
  ensure(doc, w + 8, page);
  doc.y += 4;
  doc.moveTo(page.left, doc.y).lineTo(page.left + page.width, doc.y).lineWidth(w).strokeColor(look.official ? BLACK : "#bbbbbb").stroke();
  doc.y += 4 + w;
}

/** Draws one document from the top of the current page. */
export function drawDocument(doc: Doc, d: ExportDocument, page: Page) {
  look = d.style === "official" ? OFFICIAL : LANTERN;
  // A paragraph PDFKit flows onto a new page gets a page like the current one (continueOnNewPage), so it stays portrait.
  try {
    drawHead(doc, d, page);
    for (const b of d.blocks) {
      if (b.type === "section") drawSection(doc, b, page);
      else if (b.type === "fields") drawFields(doc, b, page);
      else if (b.type === "choices") drawChoices(doc, b, page);
      else if (b.type === "note") drawNote(doc, b, page);
      else if (b.type === "text") drawText(doc, b, page);
      else if (b.type === "pairs") drawPairs(doc, b, page);
      else if (b.type === "table") drawTable(doc, b, page);
      else if (b.type === "signatures") drawSignatures(doc, b, page);
      else if (b.type === "lines") drawLines(doc, b, page);
      else if (b.type === "rule") drawRule(doc, b, page);
      else if (b.type === "space") {
        if (doc.y + b.points > page.bottom()) newPage(doc);
        else doc.y += b.points;
      } else if (b.type === "pageBreak") newPage(doc);
    }
  } finally {
    look = LANTERN;
  }
}
