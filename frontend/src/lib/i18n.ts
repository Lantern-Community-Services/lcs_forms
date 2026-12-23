import { Fragment, createElement, type ReactNode } from "react";

/**
 * The site in the signed-in person's language (Profile → Language, User.language).
 *
 *   t("Save")                      → "Guardar" for someone who picked Español, "Save" for everyone else
 *   t("{n} residents", { n: 12 })  → placeholders in braces are filled in after translating
 *
 * Every page passes the English itself, as a literal: `npm run sync:engine` (backend) collects each
 * t("…"), tx("…") and tKey("…") in the files that import this one into backend/src/services/siteText.ts, the
 * list a language's words are checked against (MCP get_language). So never t(someVariable) for a
 * word that isn't marked with tKey() where it's written, and never build a sentence out of pieces.
 * Words a language doesn't have yet show in English.
 *
 * Not for what people typed or the site stores (names, answers), nor for a form's own words: a form
 * follows its own language switch (lib/languages.tsx useFormText). Form titles and the catalog's cards
 * and categories, which admins write, go through tc() instead.
 *
 * The words live in this module, set by <SiteLanguage> (lib/siteLanguage.tsx) before anything
 * renders, and the app under it is remounted when the language changes, so t() can be called anywhere a page renders, hooks
 * or not. Module-level constants are built once: mark their words with tKey() and call t() where
 * they're shown.
 */

type Words = Record<string, string>;

export interface Current {
  lang: string;
  dir: "ltr" | "rtl";
  words: Words;
  /** What people wrote that the site shows around forms (form titles, catalog cards, categories): as written → this language. */
  content?: Words;
}

export const english: Current = { lang: "en", dir: "ltr", words: {} };
let current: Current = english;

function fill(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (vars[key] === undefined || vars[key] === null ? whole : String(vars[key])));
}

/**
 * Where one English word needs two translations ("Open" the button, "Open" the status), the key
 * starts with what it is in square brackets: t("[status] Open"). English shows without the brackets.
 */
const CONTEXT = /^\[[^\]]+\]\s*/;
const lookup = (text: string) => current.words[text] || (text.startsWith("[") ? text.replace(CONTEXT, "") : text);

/** The words in the person's language (English when it has none for them), placeholders filled in. */
export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  const words = lookup(text);
  return vars ? fill(words, vars) : words;
}

/**
 * What people wrote that the site shows around forms — a form's title, a catalog card's title or
 * description, a category's name — in the person's language when the language has words for it
 * (MCP save_language content), as written otherwise. Never for what's saved: it's only for showing.
 */
export function tc<T extends string | null | undefined>(text: T): T {
  if (!text) return text;
  return (current.content?.[text.trim()] || text) as T;
}

/**
 * t() for a sentence with a link, a bold word or a count badge in the middle: the parts are React
 * nodes, put where their {key} lands in the translated sentence (word order differs by language).
 *   tx("Pinned to {where}.", { where: <b>{t("Home")}</b> })
 */
export function tx(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  const words = lookup(text);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of words.matchAll(/\{(\w+)\}/g)) {
    if (!(m[1] in parts)) continue;
    if (m.index! > last) out.push(words.slice(last, m.index));
    out.push(createElement(Fragment, { key: `p${i++}` }, parts[m[1]]));
    last = m.index! + m[0].length;
  }
  if (last < words.length) out.push(words.slice(last));
  return out;
}

/** Marks English shown later through t(variable), so it's collected with the rest. Returns it as is. */
export function tKey<T extends string>(text: T): T {
  return text;
}

/** The site's language now ("en", "es"…). */
export const siteLang = () => current.lang;

/** For dates and numbers shown to people: the language, read as used in the US (dates in New York's order). */
export function siteLocale(): string[] {
  return current.lang === "en" ? ["en-US"] : [`${current.lang}-US`, current.lang, "en-US"];
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** A date formatter in the site's language, built once per language and options (formatting thousands of dates is slow otherwise). */
export function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = current.lang + JSON.stringify(options);
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(siteLocale(), options);
    formats.set(key, f);
  }
  return f;
}

const numbers = new Map<string, Intl.NumberFormat>();
/** A number formatter in the site's language, built once per language and options. */
export function numberFormat(options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = current.lang + JSON.stringify(options ?? {});
  let f = numbers.get(key);
  if (!f) {
    f = new Intl.NumberFormat(siteLocale(), options);
    numbers.set(key, f);
  }
  return f;
}

/** Sets the site's language (lib/siteLanguage.tsx, before the app renders). */
export function setSiteLanguage(next: Current) {
  if (current.lang === next.lang && current.words === next.words && current.content === next.content && current.dir === next.dir) return;
  current = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = next.lang;
    document.documentElement.dir = next.dir;
  }
}
