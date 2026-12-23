import { z } from "zod";
import { HttpError, badRequest } from "../http.js";
import type { Actor } from "../services/audit.js";
import { removeLanguage, saveLanguage, saveLanguageInput, siteLanguages, uiCoverage, type Language } from "../services/languages.js";
import { FORM_UI_TEXT, baseLanguage, formLanguages, mergeTranslation, missingTranslations, translationSource, type FormDoc } from "./engine.js";
import { findAnyForm, readDoc, saveDraft } from "./service.js";
import { draftFiles, patchFiles } from "../apps/service.js";
import { buildProject } from "../apps/compile.js";
import { codeFormLanguages, languageFile, languageStrings, readManifest, type Files } from "../apps/project.js";
import type { ToolRegistrar } from "./mcp.js";

/**
 * MCP tools for languages: the site's list (services/languages.ts) — which languages forms can be
 * filled in and the words the forms show in each — and one form's words in a language, for both
 * kinds of form: a basic form's "translations", a code form's lang/<code>.json. Everything is
 * stored in the database, so nothing here needs a release. Form changes land in the draft.
 */
export function registerLanguageTools(tool: ToolRegistrar, need: (scope: string) => void, actor: Actor) {
  const code = z.string().trim().toLowerCase().describe('A language code: "es" (Spanish), "ht" (Haitian Creole), "zh" (Chinese)…');

  const summary = (l: Language) => ({ code: l.code, name: l.name, native: l.native, dir: l.dir, enabled: l.enabled, builtIn: l.builtIn, formWords: l.code === "en" ? "the forms' own" : uiCoverage(l) });

  tool(
    "list_languages",
    "The languages forms can be filled in on this site: code, name, its own name (shown on the form's language switch), whether it's on, and how many of the forms' own words (buttons, steps, answer checks) it has. English is the site's own. A form is offered in a language when it's on here and the form has words for it (set_form_translation).",
    {},
    async () => {
      need("forms:build");
      return (await siteLanguages()).map((l) => ({ ...summary(l), formWords: l.code === "en" ? "the forms' own" : (({ total, translated }) => ({ total, translated }))(uiCoverage(l)) }));
    },
    { readOnlyHint: true }
  );

  tool(
    "get_language",
    "One language: its names and every word the forms show around the questions (Next, Submit, \"This is required.\", the name and address parts…), English → this language (null: still shows in English). Pass changes back with save_language's ui, keyed by the English. {n}, {date}, {parts}, {name}, {total} are filled in, so keep them.",
    { code },
    async ({ code }) => {
      need("forms:build");
      const lang = (await siteLanguages()).find((l) => l.code === code);
      if (!lang) throw new HttpError(404, `There's no language "${code}" on this site. save_language adds one.`);
      return { ...summary(lang), words: Object.fromEntries(FORM_UI_TEXT.map((en) => [en, lang.code === "en" ? en : lang.ui[en] ?? null])) };
    },
    { readOnlyHint: true }
  );

  tool(
    "save_language",
    "Add a language to the site, or change one: its name in English and in itself, right-to-left, on/off, and any of the forms' own words (ui: English → this language, merged over what it has; null puts one back to the built-in or English). A new language needs name and native. Takes effect at once on every form that has words for it; nothing to publish. get_language lists the words.",
    { ...saveLanguageInput.shape, code },
    async (input) => {
      need("forms:build");
      const lang = await saveLanguage(saveLanguageInput.parse(input), actor);
      return summary(lang);
    }
  );

  tool(
    "remove_language",
    "Take a language added here off the site (with its form words). Forms keep their translations into it, unused. English and Spanish come with the site: switch them off instead (save_language enabled: false).",
    { code, confirm: z.literal(true).describe("Check with the person first") },
    async ({ code }) => {
      need("forms:build");
      return removeLanguage(code, actor);
    },
    { destructiveHint: true }
  );

  // ── One form's words in a language ──

  async function siteLanguage(lang: string) {
    const l = (await siteLanguages()).find((x) => x.code === lang);
    if (!l) throw badRequest(`There's no language "${lang}" on this site. Add it first with save_language (list_languages shows what there is).`);
    return l;
  }

  tool(
    "get_form_translation",
    "A form's words in one language, to translate it. Basic form: `source` is every word of the form (title, each question, each choice by its value…) in its own language, shaped like a translation, and `translation` what it has so far in this language; `missing` lists what still shows in the form's own words. Code form: `words` are the t(\"…\") texts found in its pages with what lang/<code>.json has for each (null: missing). Then set_form_translation.",
    { form: z.string().describe("The form's id or slug (basic or code form)"), language: code },
    async ({ form, language }) => {
      need("forms:build");
      const row = await findAnyForm(form);
      const lang = await siteLanguage(language);
      if (row.kind === "code") {
        const files = draftFiles(row);
        const { manifest } = readManifest(files);
        const langs = manifest ? codeFormLanguages(manifest) : ["en"];
        const have = languageStrings(files, language);
        const found = codeWords(files);
        const words = found.map((text) => ({ text, translation: have[text] ?? null }));
        return {
          kind: "code",
          form: row.slug,
          own: langs[0],
          languages: langs,
          language: { code: lang.code, name: lang.name, enabled: lang.enabled },
          file: languageFile(language),
          offered: langs.includes(language),
          words,
          missing: words.filter((w) => w.translation === null).length,
          // Words the file has that no t("…") in the pages uses: a text built at run time, or one that was changed.
          unused: Object.keys(have).filter((k) => !found.includes(k)),
          note: "Only t(\"…\") with plain text is found here. Text the page builds at run time (t(label)) needs adding to the file by hand.",
        };
      }
      const doc = readDoc(row.draftSchema);
      if (language === baseLanguage(doc)) throw badRequest(`"${language}" is this form's own language: its words are the form's own.`);
      const missing = missingTranslations(doc, language);
      return {
        kind: "basic",
        form: row.slug,
        own: baseLanguage(doc),
        languages: formLanguages(doc),
        language: { code: lang.code, name: lang.name, enabled: lang.enabled },
        revision: row.revision,
        offered: Boolean(doc.translations?.[language]),
        source: translationSource(doc),
        translation: doc.translations?.[language] ?? {},
        missing,
      };
    },
    { readOnlyHint: true }
  );

  tool(
    "set_form_translation",
    "Save a form's words in one language into its draft (publish to make them live), which also starts offering the form in that language. Basic form: `translation` shaped like get_form_translation's source — { title, description, submitLabel, confirmation, closedMessage, fields: { <field id>: { label, description, placeholder, content, consentText, nextLabel, addLabel, patternMessage, suffix, choices: { <choice value>: label }, statements: { <row value>: label } } } } — merged over what's there (null takes a word out). Code form: `words` — { \"text as written in t()\": \"translation\" } — merged into lang/<code>.json, and the language added to form.json \"languages\". remove: true stops offering the form in that language (its words go).",
    {
      form: z.string().describe("The form's id or slug (basic or code form)"),
      language: code,
      translation: z.record(z.unknown()).optional().describe("Basic forms: the words, shaped like get_form_translation's source"),
      words: z.record(z.string().nullable()).optional().describe("Code forms: text as written in t(\"…\") → its translation (null removes one)"),
      remove: z.boolean().optional(),
      revision: z.number().int().optional().describe("The revision you read, to avoid overwriting someone else's save"),
    },
    async ({ form, language, translation, words, remove, revision }) => {
      need("forms:build");
      const row = await findAnyForm(form);
      const lang = await siteLanguage(language);
      if (row.kind === "code") {
        need("apps:build");
        if (translation) throw badRequest("This is a code form: send its words as `words` ({ \"text as written in t()\": \"translation\" }).");
        const files = draftFiles(row);
        const { manifest } = readManifest(files);
        if (!manifest) throw badRequest("The form's form.json doesn't load; fix it first (build_code_form).");
        const langs = codeFormLanguages(manifest);
        if (language === langs[0]) throw badRequest(`"${language}" is this form's own language: its words are the ones in its pages.`);
        const formJson = JSON.parse(files["form.json"]) as Record<string, unknown>;
        const changes: Record<string, string | null> = {};
        if (remove) {
          formJson.languages = langs.filter((l) => l !== language);
          changes["form.json"] = `${JSON.stringify(formJson, null, 2)}\n`;
          changes[languageFile(language)] = null;
        } else {
          const next = { ...languageStrings(files, language) };
          for (const [k, v] of Object.entries(words ?? {})) {
            if (v === null || !v.trim()) delete next[k];
            else next[k] = v;
          }
          changes[languageFile(language)] = `${JSON.stringify(next, null, 2)}\n`;
          if (!langs.includes(language)) {
            formJson.languages = [...langs, language];
            changes["form.json"] = `${JSON.stringify(formJson, null, 2)}\n`;
          }
        }
        const saved = await patchFiles(row.id, changes, actor, revision);
        const built = await buildProject(draftFiles(saved));
        const found = codeWords(draftFiles(saved));
        const have = languageStrings(draftFiles(saved), language);
        return {
          saved: "draft — publish_code_form to make it live",
          revision: saved.revision,
          language: lang.name,
          ...(remove ? { removed: true } : { missing: found.filter((w) => !have[w]) }),
          ...(lang.enabled ? {} : { note: `${lang.name} is switched off on this site, so the form won't offer it until save_language turns it on.` }),
          build: built.ok ? { builds: true, warnings: built.build.warnings.map((w) => `${w.file}: ${w.message}`) } : { builds: false, problems: built.problems.map((p) => `${p.file}${p.line ? `:${p.line}` : ""}: ${p.message}`) },
        };
      }
      if (words) throw badRequest("This is a basic form: send its words as `translation`, shaped like get_form_translation's source.");
      const doc = readDoc(row.draftSchema);
      if (language === baseLanguage(doc)) throw badRequest(`"${language}" is this form's own language: change the form's words with patch_form instead.`);
      const translations = { ...(doc.translations ?? {}) };
      if (remove) delete translations[language];
      else translations[language] = mergeTranslation(translations[language], translation ?? {});
      const next: FormDoc = { ...doc, translations: Object.keys(translations).length ? translations : undefined };
      const saved = await saveDraft(row.id, { doc: next, revision }, actor);
      const savedDoc = readDoc(saved.draftSchema);
      return {
        saved: "draft — publish_form to make it live",
        revision: saved.revision,
        language: lang.name,
        languages: formLanguages(savedDoc),
        ...(remove ? { removed: true } : { missing: missingTranslations(savedDoc, language) }),
        ...(lang.enabled ? {} : { note: `${lang.name} is switched off on this site, so the form won't offer it until save_language turns it on.` }),
      };
    },
    { idempotentHint: true }
  );
}

/** The plain texts a code form's pages pass to t("…"), in the order they first appear. */
export function codeWords(files: Files): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /\bt\(\s*(["'`])((?:\\.|(?!\1)[^\\\n])*)\1\s*[,)]/g;
  for (const [path, src] of Object.entries(files)) {
    if (!/\.(tsx?|jsx?)$/.test(path) || path.startsWith("server/")) continue;
    for (const m of src.matchAll(re)) {
      if (m[1] === "`" && m[2].includes("${")) continue;
      const text = m[2].replace(/\\(["'`\\])/g, "$1").replace(/\\n/g, "\n");
      if (text && !seen.has(text)) {
        seen.add(text);
        out.push(text);
      }
    }
  }
  return out;
}
