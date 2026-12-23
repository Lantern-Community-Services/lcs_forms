import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { translator, type FormTutorial, type Tr } from "./formEngine";

/**
 * Languages on forms (backend services/languages.ts). A form is offered in the languages the site
 * has on that the form has words for; the fill API and a code form's runtime send them, each with
 * the form's own words around the questions (Next, Submit, "This is required."…) in `ui`.
 *
 * Which one a form opens in: ?lang= when the form has it (a link sent to someone), else what this
 * tab last chose on that form, else the person's Profile language, else — not signed in — the
 * browser's, else the form's own. The switch on the form changes it for that form in this tab.
 */
export interface LanguageInfo {
  code: string;
  name: string;
  native: string;
  dir: "ltr" | "rtl";
  ui: Record<string, string>;
}

/** The site's switched-on languages, English first, with the forms' words in each (Profile's Language, a form's switch). */
export function useSiteLanguages(enabled = true) {
  return useQuery({ queryKey: ["languages"], queryFn: () => api.get<LanguageInfo[]>("/users/languages"), staleTime: 5 * 60_000, enabled });
}

/** One language's words for the site itself (lib/siteLanguage.tsx). A 404: switched off or gone. */
export function useSiteWords(code: string, enabled = true) {
  return useQuery({
    queryKey: ["languages", code, "site"],
    queryFn: () => api.get<{ code: string; dir: "ltr" | "rtl"; site: Record<string, string>; content?: Record<string, string> }>(`/users/languages/${encodeURIComponent(code)}/site`),
    staleTime: 5 * 60_000,
    retry: false,
    enabled,
  });
}

/** The browser's languages, without their regions ("es-US" → "es"). */
function browserLanguages(): string[] {
  const list = typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return list.filter(Boolean).flatMap((l) => {
    const lower = l.toLowerCase();
    return [lower, lower.split("-")[0]];
  });
}

const STORE = "ln.formLang:";
const remembered = (key: string) => {
  try {
    return sessionStorage.getItem(STORE + key);
  } catch {
    return null;
  }
};

/** The language a form opens in (see the note at the top). `offered` is the form's, its own first. */
export function openingLanguage(offered: string[], opts: { url?: string | null; key?: string; profile?: string | null; signedIn: boolean }): string {
  const has = (c: string | null | undefined): c is string => Boolean(c) && offered.includes(c!);
  if (has(opts.url)) return opts.url;
  const kept = opts.key ? remembered(opts.key) : null;
  if (has(kept)) return kept;
  if (opts.signedIn) return has(opts.profile) ? opts.profile : offered[0] ?? "en";
  return browserLanguages().find(has) ?? offered[0] ?? "en";
}

/**
 * The language a form is shown in, and the switch to change it. `key` is the form (its slug), so
 * the choice holds while the person moves around it in this tab.
 */
export function useFormLanguage(key: string, offered: LanguageInfo[] | undefined, opts: { url?: string | null; profile?: string | null; signedIn: boolean }) {
  const codes = useMemo(() => (offered ?? []).map((l) => l.code), [offered]);
  const [chosen, setChosen] = useState<string | null>(null);
  const lang = chosen && codes.includes(chosen) ? chosen : openingLanguage(codes, { ...opts, key });
  const info = (offered ?? []).find((l) => l.code === lang) ?? null;
  const own = codes[0] ?? "en";
  const tr = useMemo(() => translator(lang === own ? null : info?.ui), [lang, own, info]);
  const keep = (code: string) => {
    try {
      sessionStorage.setItem(STORE + key, code);
    } catch {
      /* private mode: it holds until the page is left */
    }
  };
  const setLang = (code: string) => {
    setChosen(code);
    keep(code);
  };
  // A link with ?lang= holds while the person moves around the form (its other tabs drop the parameter).
  useEffect(() => {
    if (opts.url && codes.includes(opts.url)) keep(opts.url);
  }, [opts.url, codes]); // eslint-disable-line react-hooks/exhaustive-deps
  return { lang, own, info, languages: offered ?? [], setLang, tr, dir: info?.dir ?? "ltr", multiple: codes.length > 1 };
}

/**
 * A code form's own words for what the site shows around its page — its title, tab names and tutorial —
 * in the language the form is shown in (its lang/<code>.json, the same words its page gets). In its own
 * language, or for a word the file doesn't have, the text as written.
 */
export function formWordsFor(strings: Record<string, Record<string, string>> | undefined, lang: string, own: string): (text: string) => string {
  const words = lang === own ? undefined : strings?.[lang];
  return (text: string) => (words && words[text]?.trim() ? words[text] : text);
}

/** A code form's tutorial in the language the form is shown in: its title and each step's title and body (formWordsFor). */
export function tutorialIn(tutorial: FormTutorial, ft: (text: string) => string): FormTutorial {
  return {
    ...tutorial,
    title: tutorial.title === undefined ? undefined : ft(tutorial.title),
    steps: tutorial.steps.map((s) => ({ ...s, title: ft(s.title), body: s.body === undefined ? undefined : ft(s.body) })),
  };
}

const FormTextContext = createContext<Tr>(translator(null));
/** The form's words around the questions in the language it's shown in (FormRenderer and its parts). */
export const FormTextProvider = FormTextContext.Provider;
export const useFormText = () => useContext(FormTextContext);
