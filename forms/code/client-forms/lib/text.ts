import { timeText } from "@lcs/components/DateText";
import { fieldsOf, PART_LABEL, type Answers, type DocDef, type Field, type Part, type Person } from "./docs";
import { UI, tr, type L, type Lang } from "./i18n";

/** "12/23/2026": the same in English and Spanish forms. */
export function numDay(day: string | null | undefined): string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const [y, m, d] = day.split("-");
  return `${m}/${d}/${y}`;
}

const STAFF_KIND: Record<string, L> = {
  shelter: { en: "shelter staff", es: "el personal del albergue" },
  other: { en: "site staff", es: "el personal del sitio" },
};

/** What {name}, {site}, {address} and {staffKind} stand for in a document's wording. */
export function varsFor(lang: Lang, who: { name: string; siteName: string; address: string | null; siteType: string }): Record<string, string> {
  return {
    name: who.name || "________",
    site: who.siteName || "________",
    address: who.address || who.siteName || "",
    staffKind: tr(STAFF_KIND[who.siteType === "shelter" ? "shelter" : "other"], lang),
  };
}

/** A question's label in the language it's shown in (staff questions in English on screen). */
export const labelOf = (f: Field, lang: Lang, screen: boolean, staffPart = false) => tr(f.label, screen && (f.staffOnly || staffPart) ? "en" : lang);

/** An answer as words, in a language. */
export function answerText(f: Field, a: Answers, lang: Lang): string {
  const v = a[f.id];
  switch (f.kind) {
    case "date":
      return typeof v === "string" ? numDay(v) : "";
    case "time":
      return typeof v === "string" ? timeText(v) : "";
    case "yesno":
      return v === "yes" ? tr(UI.yes, lang) : v === "no" ? tr(UI.no, lang) : "";
    case "radio":
    case "checks": {
      const list = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
      const words = list.map((x) => f.options.find((o) => o.value === x)?.label).filter(Boolean).map((x) => tr(x!, lang));
      return words.join(", ");
    }
    case "people":
      return (Array.isArray(v) ? (v as Person[]) : []).map((r) => personText(r, f.parts, lang)).join("\n");
    default:
      return typeof v === "string" ? v : "";
  }
}

export function personText(r: Person, parts: Part[], lang: Lang): string {
  return parts
    .map((p) => (p === "over18" ? (r.over18 ? tr(PART_LABEL.over18, lang) : "") : typeof r[p] === "string" ? String(r[p]) : ""))
    .filter(Boolean)
    .join(" · ");
}

/** Every question with its answer, for a record page or a check. */
export const answered = (d: DocDef, a: Answers) => fieldsOf(d).filter((f) => f.id in a);
