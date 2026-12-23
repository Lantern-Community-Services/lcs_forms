import type { ExportDocument, ExportDocumentBlock } from "@lcs/sdk";
import { DOC, PART_LABEL, isField, visible, type Block, type Field, type Person } from "./docs";
import { UI, fill, tr, type Lang } from "./i18n";
import { answerText, numDay, varsFor } from "./text";
import type { Signed } from "./types";

/**
 * One signed document as its paper form, in the language it was signed in: the wording,
 * the answers in boxes, ticked check boxes, people in tables, and both signatures.
 * Used by the server for exports (form.json "pdf") and for the record page's Print.
 */

export interface PaperEntry {
  id: string;
  data: Signed;
  status: "active" | "voided";
  voidReason?: string | null;
  createdByName: string;
}

export function paperFor(e: PaperEntry, img: { client?: string; staff?: string }, langOverride?: Lang): ExportDocument {
  const s = e.data;
  const d = DOC[s.doc];
  const lang = langOverride ?? s.lang;
  const t = (x: Parameters<typeof tr>[0]) => tr(x, lang);
  const vars = varsFor(lang, { name: s.name, siteName: s.siteName, address: s.siteAddress, siteType: s.siteType });
  const a = s.answers ?? {};
  const blocks: ExportDocumentBlock[] = [];

  const head: { label: string; value: string; width?: number }[] = [
    { label: t(UI.client), value: s.name, width: 2 },
    { label: t(UI.building), value: s.siteName, width: 2 },
    { label: t(UI.apartment), value: s.unit ?? "" },
    { label: t(UI.date), value: numDay(s.signedOn) },
  ];
  blocks.push({ type: "fields", fields: head });
  const extra: { label: string; value: string }[] = [];
  if (s.doc === "photo") extra.push({ label: t(UI.location), value: s.siteAddress ?? "" });
  if (s.caresId) extra.push({ label: "CARES ID", value: s.caresId });
  if (s.bed) extra.push({ label: lang === "es" ? "Cama" : "Bed", value: s.bed });
  if (extra.length) blocks.push({ type: "fields", fields: extra });
  blocks.push({ type: "space", points: 6 });

  // Questions sit in rows: two halves share one, anything else has its own.
  let row: Field[] = [];
  const flush = () => {
    if (row.length) blocks.push({ type: "fields", fields: row.map((f) => ({ label: t(f.label), value: answerText(f, a, lang), lines: f.kind === "textarea" ? 3 : 1 })) });
    row = [];
  };
  const field = (f: Field) => {
    if (!visible(f, a)) return;
    switch (f.kind) {
      case "checks":
      case "radio": {
        flush();
        const picked = Array.isArray(a[f.id]) ? (a[f.id] as string[]) : typeof a[f.id] === "string" ? [a[f.id] as string] : [];
        const labels = f.options.map((o) => t(o.label));
        const short = labels.every((x) => x.length <= 28);
        blocks.push({
          type: "choices",
          label: t(f.label),
          rows: short ? [labels] : labels.map((x) => [x]),
          checked: f.options.filter((o) => picked.includes(o.value)).map((o) => t(o.label)),
          inline: short && f.kind === "radio",
        });
        return;
      }
      case "yesno":
        flush();
        blocks.push({ type: "choices", label: t(f.label), rows: [[t(UI.yes), t(UI.no)]], checked: a[f.id] === "yes" ? [t(UI.yes)] : a[f.id] === "no" ? [t(UI.no)] : [], inline: true });
        return;
      case "people": {
        flush();
        const rows = Array.isArray(a[f.id]) ? (a[f.id] as Person[]) : [];
        blocks.push({ type: "text", runs: [{ text: t(f.label), bold: true }], size: 10 });
        blocks.push({
          type: "table",
          columns: f.parts.map((p) => ({ label: t(PART_LABEL[p]), width: p === "over18" ? 1 : p === "address" ? 3 : 2 })),
          rows: rows.map((r) => f.parts.map((p) => (p === "over18" ? (r.over18 ? t(UI.yes) : t(UI.no)) : String(r[p] ?? "")))),
          minRows: rows.length ? 0 : 1,
          size: 9,
        });
        return;
      }
      default:
        if (!f.half) {
          flush();
          row = [f];
          flush();
        } else {
          row.push(f);
          if (row.length === 2) flush();
        }
    }
  };
  const block = (b: Block) => {
    flush();
    if (b.t === "p") blocks.push({ type: "text", runs: [{ text: fill(t(b.text), vars), bold: b.strong }] });
    else if (b.t === "h") blocks.push({ type: "section", title: fill(t(b.text), vars) });
    else if (b.t === "list") b.items.forEach((x, i) => blocks.push({ type: "text", text: `${b.ordered ? `${i + 1}.` : "•"}  ${fill(t(x), vars)}`, indent: 14 }));
    else if (b.t === "cols") {
      for (const c of b.cols) {
        blocks.push({ type: "text", runs: [{ text: t(c.title), bold: true }] });
        c.items.forEach((x, i) => blocks.push({ type: "text", text: `${i + 1}.  ${t(x)}`, indent: 14 }));
      }
    }
  };
  for (const item of d.content) {
    if (isField(item)) field(item);
    else block(item);
  }
  flush();

  blocks.push({ type: "space", points: 10 });
  blocks.push({
    type: "signatures",
    rows: [[
      { label: t(d.clientCaption), image: img.client, value: s.clientRefused ? (lang === "es" ? "El cliente se negó a firmar" : "Client refused to sign") : undefined, width: 3 },
      { label: t(UI.name), value: s.name, width: 2 },
      { label: t(UI.date), value: numDay(s.signedOn), width: 1 },
    ]],
  });
  if (d.staff) {
    for (const f of d.staff.fields ?? []) field(f);
    flush();
    blocks.push({
      type: "signatures",
      rows: [[
        { label: t(d.staff.caption), image: img.staff, width: 3 },
        { label: t(UI.name), value: s.staffName ?? "", width: 2 },
        ...(d.staff.title ? [{ label: lang === "es" ? "Cargo" : "Position", value: s.staffTitle ?? "", width: 2 }] : []),
        { label: t(UI.date), value: numDay(s.signedOn), width: 1 },
      ]],
    });
  }

  const foot = [d.footer, `Signed in ${lang === "es" ? "Spanish" : "English"}`, `Recorded by ${e.createdByName}`].filter(Boolean).join(" · ");
  return {
    title: t(d.title),
    org: "Lantern Community Services",
    intro: lang === "es" ? d.title.en : undefined,
    stamp: e.status === "voided" ? `VOIDED${e.voidReason ? `: ${e.voidReason}` : ""}` : undefined,
    footer: foot,
    blocks,
  };
}
