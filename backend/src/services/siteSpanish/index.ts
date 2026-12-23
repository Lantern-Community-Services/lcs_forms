import shell from "./shell.js";
import ui from "./ui.js";
import screens from "./screens.js";
import forms from "./forms.js";
import roster from "./roster.js";
import calendar from "./calendar.js";
import residency from "./residency.js";
import lib from "./lib.js";
import reports from "./reports.js";

/**
 * The site's own words in Spanish (Profile → Language), one file per part of the app. Keys are the
 * English exactly as the pages pass it to t() (frontend/src/lib/i18n.ts); services/siteText.ts
 * lists every one. Where two parts translate the same English, the one spread last wins (shell's, then ui's…).
 */
export const SPANISH_SITE: Record<string, string> = { ...reports, ...lib, ...calendar, ...residency, ...roster, ...forms, ...screens, ...ui, ...shell };
