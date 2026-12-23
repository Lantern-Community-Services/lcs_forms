import { addDays } from "@lcs/components/DateText";
import { DOC, fieldsOf, visible, type Answers, type DocDef, type Field, type Part, type Person } from "./docs";
import { UI, tr, type L, type Lang } from "./i18n";

/**
 * The checks the Sign page runs before saving and the server runs again (its word is
 * final), plus clean(): what the server keeps of the answers, and the derived bits.
 */

export type Errors = Record<string, string>;
const blank = (v: unknown) => typeof v !== "string" || !v.trim();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/** A staff question's messages are in English; the client's are in their language. */
const msgLang = (f: Field, staffPart: boolean, lang: Lang): Lang => (f.staffOnly || staffPart ? "en" : lang);

const NOT_AFTER_TODAY: L = { en: "Pick today or an earlier day.", es: "Elija hoy o un día anterior." };
const WITHIN: L = { en: "Pick a day within the next year.", es: "Elija una fecha dentro del próximo año." };

export function check(d: DocDef, a: Answers, lang: Lang, today: string): Errors {
  const e: Errors = {};
  const staffIds = new Set((d.staff?.fields ?? []).map((f) => f.id));
  for (const f of fieldsOf(d)) {
    if (!visible(f, a)) continue;
    const L = msgLang(f, staffIds.has(f.id), lang);
    const v = a[f.id];
    switch (f.kind) {
      case "people": {
        const rows = Array.isArray(v) ? (v as Person[]) : [];
        rows.forEach((r, i) => {
          if (blank(r.name)) e[`${f.id}.${i}`] = tr(UI.rowName, L);
        });
        if (rows.length < (f.min ?? 0)) e[f.id] = tr(UI.addOne, L);
        break;
      }
      case "checks":
        if (f.required && !(Array.isArray(v) && v.length)) e[f.id] = tr(UI.pickOne, L);
        break;
      case "date":
        if (blank(v)) {
          if (f.required) e[f.id] = tr(UI.answer, L);
        } else if (!DAY.test(String(v))) e[f.id] = tr(UI.answer, L);
        else if (f.max === "today" && String(v) > today) e[f.id] = tr(NOT_AFTER_TODAY, L);
        else if ((f.minDays != null && String(v) < addDays(today, f.minDays)) || (f.maxDays != null && String(v) > addDays(today, f.maxDays))) e[f.id] = tr(WITHIN, L);
        break;
      default:
        if (f.required && blank(v)) e[f.id] = tr(UI.answer, L);
    }
  }
  return e;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Only the questions the document shows, each as its kind of answer. Hidden answers are dropped. */
export function clean(d: DocDef, raw: Answers): Answers {
  const out: Answers = {};
  for (const f of fieldsOf(d)) {
    if (!visible(f, raw)) continue;
    const v = raw[f.id];
    switch (f.kind) {
      case "text":
      case "phone":
        if (text(v, 300)) out[f.id] = text(v, 300);
        break;
      case "textarea":
        if (text(v, 4000)) out[f.id] = text(v, 4000);
        break;
      case "date":
        if (typeof v === "string" && DAY.test(v)) out[f.id] = v;
        break;
      case "time":
        if (typeof v === "string" && TIME.test(v)) out[f.id] = v;
        break;
      case "checks": {
        const ok = new Set(f.options.map((o) => o.value));
        const list = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && ok.has(x)))] : [];
        if (list.length) out[f.id] = list;
        break;
      }
      case "radio":
        if (typeof v === "string" && f.options.some((o) => o.value === v)) out[f.id] = v;
        break;
      case "yesno":
        if (v === "yes" || v === "no") out[f.id] = v;
        break;
      case "people": {
        const rows = (Array.isArray(v) ? v : []).slice(0, f.max).map((r) => {
          const row: Person = {};
          for (const part of f.parts as Part[]) {
            const x = (r as Person | null)?.[part];
            if (part === "over18") row.over18 = x === true;
            else if (text(x, 300)) row[part] = text(x, 300);
          }
          return row;
        });
        const kept = rows.filter((r) => Object.entries(r).some(([k, x]) => k !== "over18" && x));
        if (kept.length) out[f.id] = kept;
        break;
      }
    }
  }
  // Re-check visibility on what's kept: a question shown by an answer that was dropped goes too.
  for (const f of fieldsOf(d)) if (f.id in out && !visible(f, out)) delete out[f.id];
  return out;
}

/** The last day it's good, or null for no end. */
export function expiryOf(d: DocDef, signedOn: string, a: Answers): string | null {
  if (!d.validDays) return null;
  const year = addDays(signedOn, d.validDays);
  const until = d.untilField ? a[d.untilField] : null;
  return typeof until === "string" && DAY.test(until) && until < year ? until : year;
}

/** One line for lists. */
export function summaryOf(d: DocDef, a: Answers): string {
  const label = (fid: string, value: string) => {
    const f = fieldsOf(d).find((x) => x.id === fid);
    const o = f && "options" in f ? f.options.find((x) => x.value === value) : null;
    return o ? o.label.en : value;
  };
  if (d.id === "roi") return [a.to_name, a.to_relationship].filter(Boolean).join(" · ");
  if (d.id === "medical") return (Array.isArray(a.reasons) ? a.reasons : []).map((r) => label("reasons", String(r)).replace(/ Concern$/, "")).join(", ");
  if (d.id === "emergency") {
    const n = Array.isArray(a.contacts) ? a.contacts.length : 0;
    return n ? `${n} emergency contact${n === 1 ? "" : "s"}` : "";
  }
  return "";
}

export { DOC };
