import { ADMIN_AREA, isSiteSettingsOnly } from "@/lib/auth";
import type { DeviceKind } from "@/lib/device";
import { t } from "@/lib/i18n";
import type { PermissionKey, User } from "@/lib/types";
import { sampleFormTitle, sampleSearch } from "./sampleData";
import type { TourDef, TourStep } from "./types";

/**
 * The welcome tour: the site, the first time someone signs in, shown for what
 * they can do (their role's permissions, whether they have sites) and on the
 * device they're using (the sidebar on a computer, the dock on a phone or an
 * iPad). It runs once per kind of device — someone who took it on a computer
 * gets the dock version the first time they use their phone.
 *
 * Every step points at a data-tour="…" anchor in the shell or a screen. One
 * that isn't on screen (a role without Admin) is passed over. The steps that
 * ask for a tap (search, pin, keep) work on sample forms and residents
 * (sampleData.ts, TourDef.sample), never real ones.
 *
 * Its words are in the person's language (lib/i18n t()), built when the tour
 * starts: each step picks whole sentences for what the person has and the
 * device they're on, rather than piecing a sentence together.
 *
 * Raise SITE_TOUR_VERSION when the tour changes enough to show everyone again.
 */
export const SITE_TOUR_VERSION = 1;

export const siteTourKey = (device: DeviceKind) => (device === "desktop" ? "site:desktop" : "site:touch");

const at = (name: string) => ({ in: "page" as const, selector: `[data-tour="${name}"]` });

/** Whose tour it is: "as a Site Manager", "as an Admin", "as Site Staff" (role names are the site's own). */
function forRole(role: string | undefined) {
  if (!role) return t("Here's a quick look around, shown for what you can do as a member of staff.");
  if (/staff$/i.test(role)) return t("Here's a quick look around, shown for what you can do as {role}.", { role });
  return /^[aeiou]/i.test(role)
    ? t("Here's a quick look around, shown for what you can do as an {role}.", { role })
    : t("Here's a quick look around, shown for what you can do as a {role}.", { role });
}

/** Whether the home's search box on screen (there's one per layout) holds `word`. */
function searchTyped(word: string) {
  const box = Array.from(document.querySelectorAll<HTMLInputElement>('[data-tour="home-search"] input, [data-tour="forms-search"] input')).find((i) => i.getClientRects().length > 0);
  return Boolean(box?.value.toLowerCase().includes(word));
}

/** "a, b and c" in the person's language; each item is a whole phrase of its own. */
function list(items: string[]) {
  return items.length <= 1 ? items.join("") : t("{list} and {last}", { list: items.slice(0, -1).join(", "), last: items[items.length - 1] });
}

/** Paragraphs (a blank line between) and sentences (a space between), leaving out the ones that aren't there. */
const paras = (...ps: (string | false)[]) => ps.filter(Boolean).join("\n\n");
const sentences = (...ss: (string | false)[]) => ss.filter(Boolean).join(" ");

export function buildSiteTour(
  { user, can, device }: { user: User; can: (p: PermissionKey) => boolean; device: DeviceKind },
  opts: { record: boolean }
): TourDef {
  const touch = device !== "desktop";
  const first = user.name.split(" ")[0];
  const roster = can("roster.view");
  const noSites = !user.allSites && user.sites.length === 0;
  // Every role but Arete Staff has the calendar.
  const calendar = can("calendar.view");
  const calendarEdit = calendar && (can("calendar.manage") || can("calendar.edit"));
  const steps: TourStep[] = [];
  const add = (s: Omit<TourStep, "id"> & { id: string }) => steps.push(s);
  // What's there, as the steps below say it: a whole sentence for each mix of roster and calendar.
  const whatLives = roster
    ? calendar
      ? t("This is where Lantern's forms, the residents' roster and the calendar live.")
      : t("This is where Lantern's forms and the residents' roster live.")
    : calendar
      ? t("This is where Lantern's forms and the calendar live.")
      : t("This is where Lantern's forms live.");
  const navList = touch
    ? roster
      ? calendar
        ? t("Home, the Roster, the Calendar and the forms you pin.")
        : t("Home, the Roster and the forms you pin.")
      : calendar
        ? t("Home, the Calendar and the forms you pin.")
        : t("Home and the forms you pin.")
    : roster
      ? calendar
        ? t("Home, Forms, the Roster, the Calendar and the forms you pin.")
        : t("Home, Forms, the Roster and the forms you pin.")
      : calendar
        ? t("Home, Forms, the Calendar and the forms you pin.")
        : t("Home, Forms and the forms you pin.");
  // The sample form the search and pin steps use, in the person's language.
  const word = sampleSearch();
  const sampleTitle = sampleFormTitle();

  add({
    id: "welcome",
    title: first ? t("Welcome to Lantern Forms, {name}", { name: first }) : t("Welcome to Lantern Forms"),
    body: paras(
      sentences(whatLives, forRole(user.role?.name)),
      t("It takes about a minute. Skip it if you like: it's on your Profile whenever you want it.")
    ),
  });

  if (!touch) {
    add({
      id: "sidebar",
      target: at("nav"),
      placement: "right",
      title: t("Everything is in the sidebar"),
      body: sentences(navList, roster ? t("Press **Ctrl K** to search for a screen, a form or a resident.") : t("Press **Ctrl K** to search for a screen or a form.")),
    });
  } else {
    add({
      id: "dock",
      target: at("dock"),
      placement: "top",
      title: t("Everything is down here"),
      body: sentences(navList, t("**All forms** opens every form, like the apps on a home screen.")),
    });
  }

  // Home first, on a computer or an iPad: the day's work, on a simple default (HomeDashboard).
  if (!touch || device === "tablet") {
    add({
      id: "home",
      route: "/home",
      target: at("home-edit"),
      placement: "bottom",
      title: t("This is Home"),
      body: sentences(
        calendar
          ? t("What needs you, what's coming up on the calendar, what happened lately and your notifications.")
          : t("What needs you, what happened lately and your notifications."),
        t("**Customize** changes what's here, any time you like.")
      ),
    });
    add({
      id: "attention",
      route: "/home",
      // Only there when the layout has it.
      waitMs: 1500,
      target: at("home-attention"),
      title: t("Needs your attention"),
      body: roster && can("roster.archive")
        ? t("Residents due for a review, and anything a form flags for you, show up here. When it's empty, you're caught up.")
        : t("Anything a form flags for you shows up here. When it's empty, you're caught up."),
    });
  }

  // The forms: their own page on a computer or an iPad; on a phone, below the attention banner on Home.
  const phone = device === "phone";
  const formsRoute = phone ? "/home" : "/forms";
  if (!touch) {
    add({
      id: "open-forms",
      target: at("nav-forms"),
      action: "click",
      title: t("Open Forms"),
      body: t("Every form lives on one page. Click **All forms**."),
    });
  }
  add({
    id: "forms",
    route: formsRoute,
    target: at(phone ? "home-forms" : "forms-browser"),
    title: t("Your forms"),
    body: paras(
      phone
        ? t("Every form you can fill in, in groups. Tap a group to see its forms, or search at the top.")
        : t("Every form you can fill in. Pick a group on the left, or type in the filter box. A form that opens on another site is marked with an arrow."),
      t("For this tour these are **sample** forms. Try anything: nothing you do here is saved, and your real forms come back when the tour ends.")
    ),
  });

  add({
    id: "search",
    route: formsRoute,
    target: at(phone ? "home-search" : "forms-search"),
    action: "fill",
    filled: () => searchTyped(word),
    title: t("Find a form"),
    body: t("Type **{word}** to find the {form} form.", { word, form: sampleTitle }),
  });

  add({
    id: "pin",
    route: formsRoute,
    target: { in: "page", selector: `[data-tour="pin"][aria-label$="${sampleTitle}"]` },
    placement: "left",
    action: "click",
    // Phones show pins on a form's own list, not here: nothing to wait for.
    waitMs: 2500,
    title: t("Pin the ones you use"),
    body: touch
      ? t("Tap the pin on **{form}**. A pinned form stays in the dock, on every device you sign in on.", { form: sampleTitle })
      : t("Click the pin on **{form}**. A pinned form stays in the sidebar, on every device you sign in on.", { form: sampleTitle }),
  });

  if (calendar) {
    add({
      id: "open-calendar",
      target: at(touch ? "dock-calendar" : "nav-calendar"),
      action: "click",
      title: t("Open the Calendar"),
      body: touch ? t("Tap **Calendar**.") : t("Click **Calendar**."),
    });
    add({
      id: "calendar",
      route: "/calendar",
      target: at(calendarEdit ? "calendar-header" : "calendar-views"),
      title: t("The calendar"),
      body: paras(
        sentences(
          user.allSites ? t("Events across Lantern, for every site or for chosen ones.") : t("Events for every site, and for yours."),
          phone
            ? t("Switch between Month, Day and List.")
            : touch
              ? t("Switch between Month, Week, Day and List.")
              : t("Switch between Month, Week, Day and List; ← and → move through the weeks."),
          t("**Outlook** puts them in your own Outlook calendar.")
        ),
        calendarEdit &&
          (can("calendar.manage")
            ? touch
              ? t("You can add events: **New event**, or tap a day.")
              : t("You can add events: **New event**, or click a day or drag across the hours.")
            : touch
              ? t("You can add events for your sites: **New event**, or tap a day.")
              : t("You can add events for your sites: **New event**, or click a day or drag across the hours."))
      ),
    });
  }

  if (roster) {
    add({
      id: "open-roster",
      target: at(touch ? "dock-roster" : "nav-roster"),
      action: "click",
      title: t("Open the Roster"),
      body: touch ? t("Tap **Roster**.") : t("Click **Roster**."),
    });
    add({
      id: "roster",
      route: "/roster",
      target: at("section-tabs"),
      title: t("The roster"),
      body: noSites
        ? t("Residents at your sites. You aren't assigned to a site yet, so it's empty for now: ask your Site Manager, and your residents will show up here.")
        : paras(
            sentences(
              user.allSites ? t("Residents at every site.") : t("Residents at your sites."),
              can("roster.edit") && t("Add, update or remove residents under **Residents**."),
              t("**Attendance** and **Reports** have their own tabs.")
            ),
            t("The residents you see during the tour are **sample** people at Sample House.")
          ),
    });
    // Review is only there for people who can Keep or Remove (App.tsx RosterSection).
    if (can("roster.archive")) {
      add({
        id: "open-review",
        target: at("tab-review"),
        action: "click",
        title: t("Open Review"),
        body: touch
          ? t("**Review** lists people nobody has seen in a while. Tap **Review**.")
          : t("**Review** lists people nobody has seen in a while. Click **Review**."),
      });
      add({
        id: "review-keep",
        route: "/roster/review",
        target: at("review-keep"),
        // Beside the button where there's room, so the card doesn't cover Jordan's.
        placement: "right",
        action: "click",
        title: t("Keep someone who's still here"),
        body: paras(
          touch
            ? t("Jordan Example (a sample resident) hasn't been on a form in a few days. They're still living here, so tap **Keep**.")
            : t("Jordan Example (a sample resident) hasn't been on a form in a few days. They're still living here, so click **Keep**."),
          t("You can also swipe the card: right to keep, left to remove, down to skip.")
        ),
      });
    }
  }

  if (!touch) {
    add({
      id: "notifications",
      target: at("nav-notifications"),
      placement: "right",
      title: t("Notifications"),
      body: t("The bell tells you when something needs you: a request to approve, an entry to look at. Choose on your Profile what also comes by email."),
    });
    add({
      id: "profile",
      target: at("nav-profile"),
      placement: "right",
      title: t("Your profile"),
      body: sentences(
        roster
          ? t("Choose the page you land on, your default site, light or dark, and how notifications reach you.")
          : t("Choose the page you land on, light or dark, and how notifications reach you."),
        t("**Take the tour** is there too.")
      ),
    });
    const admin = ADMIN_AREA.some(can);
    if (admin && isSiteSettingsOnly(can)) {
      // A Site Manager's corner of Admin, named Site settings in the sidebar.
      add({
        id: "admin",
        target: at("nav-admin"),
        placement: "right",
        title: t("Site settings"),
        body: t("Change what the people at your sites can do, and which of your sites they're on."),
      });
    } else if (admin) {
      const areas = [
        can("forms.manage") && t("the form builder and the Forms catalog"),
        can("apps.develop") && t("code forms"),
        (can("users.manage") || can("users.manageSite")) && t("people and roles"),
        can("sites.manage") && t("sites"),
        (can("settings.manage") || can("sites.manageRules")) && t("settings"),
        can("integrations.manage") && t("API keys and integrations"),
        can("devlog.view") && t("the dev log"),
      ].filter((a): a is string => Boolean(a));
      add({
        id: "admin",
        target: at("nav-admin"),
        placement: "right",
        title: t("Admin"),
        body: sentences(
          areas.length > 4 ? t("Where you manage {areas}, and more.", { areas: list(areas.slice(0, 4)) }) : t("Where you manage {areas}.", { areas: list(areas) }),
          t("Admin works on a computer only.")
        ),
      });
    }
  } else {
    add({
      id: "account",
      target: at("dock-account"),
      placement: "top",
      title: t("You, notifications and settings"),
      body: t("Tap your picture for notifications, your profile and settings, and to sign out."),
    });
    add({
      id: "offline",
      title: t("Works without Wi-Fi"),
      body: paras(
        t("No signal? Keep going. Forms you fill in are kept on this device and upload by themselves when the connection is back."),
        t("To refresh a screen, pull it down from the top.")
      ),
    });
  }

  add({
    id: "done",
    route: "/home",
    title: t("You're all set"),
    body: paras(
      t("Open a form from **Forms** to get started. The first time you open a form that has a tutorial, it shows you how that form works."),
      t("Take this tour again any time from your **Profile**.")
    ),
  });

  return { key: siteTourKey(device), version: SITE_TOUR_VERSION, title: t("Welcome tour"), steps, record: opts.record, waitMs: 5000, sample: true };
}
