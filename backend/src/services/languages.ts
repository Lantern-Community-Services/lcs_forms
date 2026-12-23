import { z } from "zod";
import { HttpError, badRequest } from "../http.js";
import { BASE_LANGUAGE, FORM_UI_TEXT, LANGUAGE_CODE_RE, type UiText } from "../forms/engine.js";
import { audit, type Actor } from "./audit.js";
import { getSetting, setSetting } from "./settings.js";
import { prisma } from "../prisma.js";
import { SITE_TEXT } from "./siteText.js";
import { SPANISH_SITE } from "./siteSpanish/index.js";

/**
 * The languages of this site: the site's own words in each (`site`: menus, pages, buttons — every
 * t("…") in the frontend, listed in siteText.ts) and the words forms show around their questions
 * (`ui`, FORM_UI_TEXT: Next, Submit, "This is required."…). Kept in the database (the "languages"
 * setting), so a language is added or its words changed from the MCP (save_language) without a
 * release. English is the site's own language and always there; Spanish comes with its words.
 *
 * People pick their language on their Profile (User.language): the whole site is shown in it, and
 * forms open in it when they have it. A form is offered in a language when the language is here,
 * switched on, and the form has words for it (a basic form's "translations", a code form's form.json
 * "languages"); the switch in a form's header changes that one form.
 */

export interface Language {
  /** "es", "ht", "zh-hans". */
  code: string;
  /** In English, for staff screens: "Spanish". */
  name: string;
  /** In itself, for the switch on a form: "Español". */
  native: string;
  /** Right to left (Arabic, Urdu): the form is laid out that way. */
  dir: "ltr" | "rtl";
  /** Off: offered nowhere, its words kept. English is always on. */
  enabled: boolean;
  /** The form's words around the questions, English → this language. Missing ones show in English. */
  ui: Record<string, string>;
  /** The site's own words (menus, pages, buttons), English → this language. Missing ones show in English. */
  site: Record<string, string>;
  /**
   * What people wrote that the site shows around forms — form titles, the catalog's cards and
   * categories (names and descriptions) — as written → this language (save_language content). Not
   * checked against a list: it's whatever the catalog says today. Missing ones show as written.
   */
  content: Record<string, string>;
  /** Comes with the site (English, Spanish): can be switched off, not removed. */
  builtIn: boolean;
}

/** What a page needs to show a language: no staff-only details. */
export type LanguageInfo = Pick<Language, "code" | "name" | "native" | "dir" | "ui">;

const ENGLISH: Language = { code: BASE_LANGUAGE, name: "English", native: "English", dir: "ltr", enabled: true, ui: {}, site: {}, content: {}, builtIn: true };

/**
 * Spanish for every FORM_UI_TEXT line ("usted", as staff speak to residents). Written for the first
 * version; a Spanish speaker should read it over. Any line can be changed with save_language.
 */
export const SPANISH_UI: Record<UiText, string> = {
  "Next": "Siguiente",
  "Back": "Atrás",
  "Submit": "Enviar",
  "Start": "Inicio",
  "Page {n}": "Página {n}",
  "Step {n} of {total}": "Paso {n} de {total}",
  "Steps": "Pasos",
  "Sections": "Secciones",
  "(done)": "(listo)",
  "Progress through this form": "Progreso en este formulario",
  "Some answers need a look.": "Revise algunas respuestas.",
  "We kept your unfinished answers from last time.": "Guardamos las respuestas que dejó sin terminar la última vez.",
  "Start over": "Empezar de nuevo",
  "Discard draft": "Descartar borrador",
  "Language": "Idioma",
  "Show me how": "Muéstreme cómo",
  "Fill in another": "Llenar otro",
  "Your answers were sent.": "Se enviaron sus respuestas.",
  "Saved on this device. It will be sent when you're back online.": "Se guardó en este dispositivo. Se enviará cuando vuelva a tener conexión.",
  "This form isn't taking entries right now.": "Este formulario no está recibiendo respuestas en este momento.",
  "Site": "Sitio",
  "Pick the site this is for.": "Elija el sitio al que corresponde.",
  "Choose…": "Elija…",
  "Other": "Otro",
  "Please say…": "Especifique…",
  "Pick up to {n}.": "Elija hasta {n}.",
  "Search…": "Buscar…",
  "Search the choices": "Buscar entre las opciones",
  "Remove {name}": "Quitar {name}",
  "Add row": "Agregar fila",
  "Remove this row": "Quitar esta fila",
  "Add a file": "Agregar un archivo",
  "Add files": "Agregar archivos",
  "Uploading…": "Subiendo…",
  "You can add 1 file at most.": "Puede agregar 1 archivo como máximo.",
  "You can add {n} files at most.": "Puede agregar {n} archivos como máximo.",
  "Sign with your finger, a pen or the mouse.": "Firme con el dedo, un lápiz o el ratón.",
  "Clear": "Borrar",
  "Sign again": "Firmar de nuevo",
  "Signed": "Firmado",
  "Yes": "Sí",
  "No": "No",
  "Search name or room…": "Buscar nombre o habitación…",
  "Loading the roster…": "Cargando la lista de residentes…",
  "Nobody matches.": "Nadie coincide.",
  "Pick a site above first.": "Primero elija un sitio arriba.",
  "Prefix": "Prefijo",
  "First": "Nombre",
  "Middle": "Segundo nombre",
  "Last": "Apellido",
  "Suffix": "Sufijo",
  "Street address": "Dirección",
  "Address line 2": "Línea 2 de la dirección",
  "City": "Ciudad",
  "State": "Estado",
  "ZIP code": "Código postal",
  "Country": "País",
  "This is required.": "Esta respuesta es obligatoria.",
  "Please tick to agree.": "Marque la casilla para aceptar.",
  "Expected text.": "Se esperaba texto.",
  "At least {n} characters.": "Al menos {n} caracteres.",
  "At most {n} characters.": "Como máximo {n} caracteres.",
  "That isn't in the expected format.": "No tiene el formato esperado.",
  "That's too long.": "Es demasiado largo.",
  "Enter an email address, like name@example.org.": "Escriba un correo electrónico, como nombre@ejemplo.org.",
  "Enter a phone number with area code.": "Escriba un número de teléfono con código de área.",
  "Enter a full link starting with https://.": "Escriba un enlace completo que empiece con https://.",
  "Enter a number.": "Escriba un número.",
  "At least {n}.": "Al menos {n}.",
  "At most {n}.": "Como máximo {n}.",
  "Enter a date.": "Escriba una fecha.",
  "On or after {date}.": "El {date} o después.",
  "On or before {date}.": "El {date} o antes.",
  "Enter a time.": "Escriba una hora.",
  "Pick one.": "Elija una opción.",
  "Pick one of the options.": "Elija una de las opciones.",
  "Pick from the options.": "Elija entre las opciones.",
  "Pick at most {n}.": "Elija como máximo {n}.",
  "Enter a name.": "Escriba un nombre.",
  "Enter the first name.": "Escriba el nombre.",
  "Enter the last name.": "Escriba el apellido.",
  "Enter the first and last name.": "Escriba el nombre y el apellido.",
  "Enter an address.": "Escriba una dirección.",
  "Enter the {parts}.": "Falta: {parts}.",
  "Enter a 5-digit ZIP code.": "Escriba un código postal de 5 dígitos.",
  "Upload a file.": "Suba un archivo.",
  "At most 1 file.": "Como máximo 1 archivo.",
  "At most {n} files.": "Como máximo {n} archivos.",
  "Please sign.": "Firme, por favor.",
  "Answer each row.": "Responda cada fila.",
  "Pick from the scale.": "Elija un valor de la escala.",
  "Expected rows.": "Se esperaban filas.",
  "Add at least 1 row.": "Agregue al menos 1 fila.",
  "Add at least {n} rows.": "Agregue al menos {n} filas.",
  "At most {n} rows.": "Como máximo {n} filas.",
  "Pick a site.": "Elija un sitio.",
  "Pick a resident.": "Elija un residente.",
  "That's too much data.": "Son demasiados datos.",
  // The site picker, files, the tenant picker and the answers
  "Loading…": "Cargando…",
  "Pick a site…": "Elija un sitio…",
  "Finding your location…": "Buscando su ubicación…",
  "Finding your location": "Buscando su ubicación",
  "Picked from your location": "Elegido según su ubicación",
  "Location is off — tap to try again": "La ubicación está desactivada: toque para intentarlo de nuevo",
  "Location is off. Try again": "La ubicación está desactivada. Intentar de nuevo",
  "You seem to be at {site} — tap to switch": "Parece que está en {site}: toque para cambiar",
  "You seem to be at {site}. Switch to it": "Parece que está en {site}. Cambiar a ese sitio",
  "Start typing a job title": "Empiece a escribir un puesto",
  "Nothing matches.": "No hay coincidencias.",
  "On this device": "En este dispositivo",
  "Kept on this device; it uploads with the entry": "Guardado en este dispositivo; se sube con la respuesta",
  "Change": "Cambiar",
  "any size": "cualquier tamaño",
  "up to {mb} MB": "hasta {mb} MB",
  "up to {mb} MB (photos any size)": "hasta {mb} MB (fotos de cualquier tamaño)",
  "{n} files": "{n} archivos",
  "{name} is bigger than {mb} MB.": "{name} pesa más de {mb} MB.",
  "{name} didn't upload.": "{name} no se subió.",
  "Signature": "Firma",
  "Waiting for sign-off": "Esperando la firma",
  // Whether the answers are saved
  "Saving…": "Guardando…",
  "Saved {when}": "Guardado {when}",
  "Saved {when} (signatures and files stay on this device)": "Guardado {when} (las firmas y los archivos se quedan en este dispositivo)",
  "Saved {when} as a separate draft, because it was also changed on another device": "Guardado {when} como un borrador aparte, porque también se cambió en otro dispositivo",
  "Saved on this device": "Guardado en este dispositivo",
  "These answers are too long to save to your account. They're kept on this device.": "Estas respuestas son demasiado largas para guardarlas en su cuenta. Se quedan en este dispositivo.",
};

const BUILT_IN: Record<string, Omit<Language, "code">> = {
  es: { name: "Spanish", native: "Español", dir: "ltr", enabled: true, ui: SPANISH_UI, site: SPANISH_SITE, content: {}, builtIn: true },
};

/** One language as kept in the setting: only what differs from the built-in one (or all of a new one). */
const storedLanguage = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  native: z.string().trim().min(1).max(60).optional(),
  dir: z.enum(["ltr", "rtl"]).optional(),
  enabled: z.boolean().optional(),
  ui: z.record(z.string().max(500)).optional(),
  site: z.record(z.string().max(1000)).optional(),
  content: z.record(z.string().max(2000)).optional(),
});
type Stored = z.infer<typeof storedLanguage>;

async function readStored(): Promise<Record<string, Stored>> {
  const raw = await getSetting("languages");
  if (!raw.trim()) return {};
  try {
    const parsed = z.record(storedLanguage).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function combine(code: string, stored: Stored | undefined): Language | null {
  const base = BUILT_IN[code];
  if (!base && !stored?.name) return null;
  return {
    code,
    name: stored?.name ?? base?.name ?? code,
    native: stored?.native ?? base?.native ?? stored?.name ?? code,
    dir: stored?.dir ?? base?.dir ?? "ltr",
    enabled: stored?.enabled ?? base?.enabled ?? true,
    ui: { ...(base?.ui ?? {}), ...(stored?.ui ?? {}) },
    site: { ...(base?.site ?? {}), ...(stored?.site ?? {}) },
    content: { ...(base?.content ?? {}), ...(stored?.content ?? {}) },
    builtIn: Boolean(base),
  };
}

/** Every language on the site, English first, then by name (switched-off ones too). */
export async function siteLanguages(): Promise<Language[]> {
  const stored = await readStored();
  const codes = new Set([...Object.keys(BUILT_IN), ...Object.keys(stored)]);
  codes.delete(BASE_LANGUAGE);
  const rest = [...codes].map((c) => combine(c, stored[c])).filter((l): l is Language => Boolean(l));
  rest.sort((a, b) => a.name.localeCompare(b.name));
  return [ENGLISH, ...rest];
}

/** The switched-on languages among `codes`, in that order, as a page shows them. Unknown or off ones are left out. */
export async function languageInfo(codes: string[]): Promise<LanguageInfo[]> {
  const all = new Map((await siteLanguages()).filter((l) => l.enabled).map((l) => [l.code, l]));
  const out: LanguageInfo[] = [];
  for (const code of new Set(codes)) {
    const l = all.get(code);
    if (l) out.push({ code: l.code, name: l.name, native: l.native, dir: l.dir, ui: l.ui });
  }
  return out;
}

/** A language someone may choose on their Profile: on, or English. */
export async function isChoosable(code: string): Promise<boolean> {
  return (await siteLanguages()).some((l) => l.code === code && l.enabled);
}

const UI_KEYS = new Set<string>(FORM_UI_TEXT);
const SITE_KEYS = new Set<string>(SITE_TEXT);

export const saveLanguageInput = z.object({
  code: z.string().trim().toLowerCase().regex(LANGUAGE_CODE_RE, "A language code is 2 or 3 letters, like \"es\" (Spanish) or \"ht\" (Haitian Creole)."),
  name: z.string().trim().min(1).max(60).optional(),
  native: z.string().trim().min(1).max(60).optional(),
  dir: z.enum(["ltr", "rtl"]).optional(),
  enabled: z.boolean().optional(),
  /** English → this language, merged over what's there; null takes one back to the built-in (or English). */
  ui: z.record(z.string().max(500).nullable()).optional(),
  /** The site's own words, the same way: English → this language; null takes one back. */
  site: z.record(z.string().max(1000).nullable()).optional(),
  /** What people wrote (form titles, catalog cards, categories), as written → this language; null takes one out. */
  content: z.record(z.string().max(2000).nullable()).optional(),
});

/** English → words merged over `before`: null or blank takes one out (back to the built-in, or English). */
function mergeWords(before: Record<string, string> | undefined, changes: Record<string, string | null> | undefined) {
  const out: Record<string, string> = { ...(before ?? {}) };
  for (const [k, v] of Object.entries(changes ?? {})) {
    if (v === null || !v.trim()) delete out[k];
    else out[k] = v.trim();
  }
  return out;
}

/** Add a language or change one (its names, on/off, any of its words). */
export async function saveLanguage(input: z.infer<typeof saveLanguageInput>, actor: Actor): Promise<Language> {
  const { code } = input;
  if (code === BASE_LANGUAGE) throw badRequest("English is the site's own language: its words are the site's and forms' own, so there's nothing to change.");
  const unknown = Object.keys(input.ui ?? {}).filter((k) => !UI_KEYS.has(k));
  if (unknown.length) {
    throw badRequest(`These aren't words the forms show: ${unknown.slice(0, 10).map((k) => JSON.stringify(k)).join(", ")}. get_language lists every one (its English is the key).`);
  }
  const unknownSite = Object.keys(input.site ?? {}).filter((k) => !SITE_KEYS.has(k));
  if (unknownSite.length) {
    throw badRequest(`These aren't words the site shows: ${unknownSite.slice(0, 10).map((k) => JSON.stringify(k)).join(", ")}. get_language with part "site" lists every one (its English is the key).`);
  }
  const all = await readStored();
  const before = all[code];
  if (!before && !BUILT_IN[code] && !input.name) throw badRequest("A new language needs its name in English (name), like \"Haitian Creole\", and in itself (native), like \"Kreyòl ayisyen\".");
  const ui = mergeWords(before?.ui, input.ui);
  const site = mergeWords(before?.site, input.site);
  const content = mergeWords(before?.content, input.content);
  const next: Stored = {
    ...before,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.native !== undefined ? { native: input.native } : {}),
    ...(input.dir !== undefined ? { dir: input.dir } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ui,
    ...(Object.keys(site).length ? { site } : {}),
    content: Object.keys(content).length ? content : undefined,
  };
  all[code] = next;
  await setSetting("languages", JSON.stringify(all));
  const lang = combine(code, next)!;
  await audit({
    actor,
    action: before || BUILT_IN[code] ? "languages.updated" : "languages.created",
    summary: `${before || BUILT_IN[code] ? "Changed" : "Added"} the language ${lang.name} (${code})`,
    changes: { name: input.name, native: input.native, dir: input.dir, enabled: input.enabled, words: Object.keys(input.ui ?? {}).length || undefined, siteWords: Object.keys(input.site ?? {}).length || undefined, contentWords: Object.keys(input.content ?? {}).length || undefined },
  });
  return lang;
}

/** Take out a language added here. A built-in one is switched off instead (save_language enabled: false). */
export async function removeLanguage(code: string, actor: Actor) {
  if (code === BASE_LANGUAGE || BUILT_IN[code]) throw new HttpError(409, `${code === BASE_LANGUAGE ? "English" : BUILT_IN[code].name} comes with the site. Switch it off instead (enabled: false).`);
  const all = await readStored();
  if (!all[code]) throw new HttpError(404, `There's no language "${code}" on this site.`);
  const name = all[code].name ?? code;
  delete all[code];
  await setSetting("languages", JSON.stringify(all));
  await audit({ actor, action: "languages.deleted", summary: `Removed the language ${name} (${code})` });
  return { removed: code };
}

/** Which of the form words a language has yet, and which still show in English. */
export function uiCoverage(lang: Language) {
  const missing = FORM_UI_TEXT.filter((k) => !lang.ui[k]?.trim());
  return { total: FORM_UI_TEXT.length, translated: FORM_UI_TEXT.length - missing.length, missing };
}

/** Which of the site's own words a language has yet, and which still show in English. */
export function siteCoverage(lang: Language) {
  const missing = SITE_TEXT.filter((k) => !lang.site[k]?.trim());
  return { total: SITE_TEXT.length, translated: SITE_TEXT.length - missing.length, missing };
}

/** The site's words a page shows in a language: only those the site still uses (siteText.ts). */
export function siteWords(lang: Language): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of SITE_TEXT) if (lang.site[k]) out[k] = lang.site[k];
  return out;
}

/**
 * What people wrote that the site shows around forms, for a language's content words: every catalog
 * category's name and description, every card's title and description, and every published form's
 * title — each once, in catalog order.
 */
export async function contentTexts(): Promise<string[]> {
  const [categories, cards, forms] = await Promise.all([
    prisma.formCategory.findMany({ select: { name: true, description: true }, orderBy: { sortOrder: "asc" } }),
    prisma.formLink.findMany({ select: { title: true, description: true }, orderBy: [{ categoryId: "asc" }, { sortOrder: "asc" }] }),
    prisma.builtForm.findMany({ where: { status: "published" }, select: { title: true }, orderBy: { title: "asc" } }),
  ]);
  const out = new Set<string>();
  const add = (text: string | null | undefined) => {
    const v = text?.trim();
    if (v) out.add(v);
  };
  for (const c of categories) {
    add(c.name);
    add(c.description);
  }
  for (const c of cards) {
    add(c.title);
    add(c.description);
  }
  for (const f of forms) add(f.title);
  return [...out];
}

/** Which of those texts a language has words for yet, and which still show as written. */
export async function contentCoverage(lang: Language) {
  const texts = await contentTexts();
  const missing = texts.filter((k) => !lang.content[k]?.trim());
  return { total: texts.length, translated: texts.length - missing.length, missing, texts };
}
