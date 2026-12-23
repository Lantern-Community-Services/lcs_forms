/**
 * English and Spanish. Every word a client reads (the documents, their questions, the
 * signature captions) has both; the staff's own screens stay in English.
 */
export type Lang = "en" | "es";
export type L = { en: string; es: string };

export const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];

export const langName = (l: Lang) => (l === "es" ? "Spanish" : "English");

/** The text in that language (English when a Spanish one is missing). */
export function tr(l: L | string | null | undefined, lang: Lang): string {
  if (!l) return "";
  if (typeof l === "string") return l;
  return (lang === "es" ? l.es : l.en) || l.en;
}

/** {name}, {site}, {address}, {staffKind} filled in. */
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));
}

/** Words the client sees around the documents. */
export const UI = {
  client: { en: "Client", es: "Cliente" },
  name: { en: "Name", es: "Nombre" },
  building: { en: "Building", es: "Edificio" },
  apartment: { en: "Apartment", es: "Apartamento" },
  date: { en: "Date", es: "Fecha" },
  location: { en: "Location", es: "Ubicación" },
  signHere: { en: "Sign here", es: "Firme aquí" },
  signHint: { en: "Sign with a finger", es: "Firme con el dedo" },
  clear: { en: "Clear", es: "Borrar" },
  remove: { en: "Remove", es: "Quitar" },
  yes: { en: "Yes", es: "Sí" },
  no: { en: "No", es: "No" },
  answer: { en: "Answer this.", es: "Responda esta pregunta." },
  pickOne: { en: "Choose at least one.", es: "Elija al menos una opción." },
  addOne: { en: "Add at least one.", es: "Agregue al menos uno." },
  rowName: { en: "Add a name, or remove this one.", es: "Escriba un nombre o quite esta fila." },
  needSignature: { en: "A signature is needed.", es: "Se necesita una firma." },
  optional: { en: "optional", es: "opcional" },
} satisfies Record<string, L>;
