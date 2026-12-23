import { Fragment, type ReactNode } from "react";
import { useAuth } from "./auth";
import { ApiError } from "./api";
import { english, setSiteLanguage, type Current } from "./i18n";
import { useSiteWords } from "./languages";

const STORE = "ln.siteLanguage";

/** The last language this device showed, with its words: the app starts in it, offline too, without a flash of English. */
function remembered(): Current | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORE);
    if (!raw) return null;
    const v = JSON.parse(raw) as Current;
    return v && typeof v.lang === "string" && v.words && typeof v.words === "object" ? v : null;
  } catch {
    return null;
  }
}

function remember(next: Current | null) {
  try {
    if (!next || next.lang === "en") localStorage.removeItem(STORE);
    else localStorage.setItem(STORE, JSON.stringify(next));
  } catch {
    // Private mode or full storage: the words come with the next load.
  }
}

let stored: Current | null | undefined;

function forget() {
  if (stored) remember(null);
  stored = null;
}

/**
 * Sets the site's language from the signed-in person's Profile (User.language) before the app
 * renders, and remounts the app when the language changes (lib/i18n.ts). Signed out (sign-in, public
 * forms) the site is in English. New words for the same language (a release, save_language) show as
 * pages re-render, without a remount, so nobody loses what they were typing.
 */
export function SiteLanguage({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (stored === undefined) stored = remembered();
  const want = user?.language || "en";
  const words = useSiteWords(want, Boolean(user) && want !== "en");

  let next: Current = english;
  if (!user) {
    // Still finding out who this is: keep the language this device last showed. Signed out: English.
    if (loading && stored) next = stored;
    else if (!loading) forget();
  } else if (want === "en") {
    forget();
  } else if (words.data) {
    const site = words.data.site;
    const content = words.data.content ?? {};
    const same = stored?.lang === want && JSON.stringify(stored.words) === JSON.stringify(site) && JSON.stringify(stored.content ?? {}) === JSON.stringify(content);
    if (same && stored) next = stored;
    else {
      next = { lang: want, dir: words.data.dir, words: site, content };
      stored = next;
      remember(next);
    }
  } else if (words.isError) {
    // Switched off on the site, or gone (404): English. Offline or a hiccup: the words this device kept.
    const gone = words.error instanceof ApiError && words.error.status === 404;
    if (!gone && stored?.lang === want) next = stored;
    else forget();
  } else if (stored?.lang === want) {
    // Loading: the words this device kept.
    next = stored;
  }
  setSiteLanguage(next);
  return <Fragment key={next.lang}>{children}</Fragment>;
}
