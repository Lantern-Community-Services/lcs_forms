import { languageInfo } from "../services/languages.js";
import { codeFormLanguages, languageStrings, type Files, type Manifest } from "./project.js";

/**
 * A code form's languages for the page: the ones on its form.json "languages" that the site has
 * switched on (its own first), and each other one's words (lang/<code>.json). The host page
 * shows the switch and hands the chosen language's words to the frame (useLanguage in @lcs/sdk).
 */
export async function appLanguages(app: { manifest: Manifest; files: Files }) {
  const codes = codeFormLanguages(app.manifest);
  const languages = await languageInfo(codes);
  const strings = Object.fromEntries(languages.filter((l) => l.code !== codes[0]).map((l) => [l.code, languageStrings(app.files, l.code)]));
  return { languages, strings };
}
