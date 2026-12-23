import { Fragment, type ReactNode } from "react";
import { useAuth } from "./auth";
import { english, setSiteLanguage, type Current } from "./i18n";
import { useSiteLanguages } from "./languages";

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

function remember(next: Current) {
  try {
    if (next.lang === "en") localStorage.removeItem(STORE);
    else localStorage.setItem(STORE, JSON.stringify(next));
  } catch {
    // Private mode or full storage: the words come with the next load.
  }
}

let stored: Current | null | undefined;

/**
 * Sets the site's language from the signed-in person's Profile before the app renders, and remounts
 * the app when it changes. Signed out (sign-in, public forms) the site is in English.
 */
export function SiteLanguage({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const want = user?.language || "en";
  const { data } = useSiteLanguages(Boolean(user) && want !== "en");
  if (stored === undefined) stored = remembered();

  let next: Current = english;
  if (want === "en" && stored) {
    // Back to English: forget the words this device kept.
    remember(english);
    stored = null;
  }
  if (want !== "en") {
    const info = data?.find((l) => l.code === want);
    if (info) {
      const words = info.site ?? {};
      // Same words as last time: keep the object, so nothing remounts.
      const same = stored?.lang === want && JSON.stringify(stored.words) === JSON.stringify(words);
      next = same && stored ? stored : { lang: want, dir: info.dir, words };
      if (!same) {
        stored = next;
        remember(next);
      }
    } else if (!data && stored?.lang === want) {
      // Still loading (or offline): the words this device kept.
      next = stored;
    } else if (data) {
      // Switched off on the site, or gone: English.
      remember(english);
      stored = null;
    }
  }
  setSiteLanguage(next);
  return <Fragment key={next.lang}>{children}</Fragment>;
}
