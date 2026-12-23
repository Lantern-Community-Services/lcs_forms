import { tKey } from "@/lib/i18n";
import type { PermissionKey } from "@/lib/types";

/**
 * The help (/help): a guide for each role and an article for each feature,
 * written with the site so it changes when a feature does. Each piece says
 * who it's for (any of `needs`, or everyone signed in), so people only see
 * help for what they can use. "Go there" buttons only show for screens the
 * reader can open. Page "?" icons (components/PageHelp.tsx) link here by id.
 *
 * Keep it plain: what it's for, where it is, what to do, and what to know.
 * No resident details in examples.
 *
 * Every word shown is marked with tKey() and translated where it's shown (screens/Help.tsx t()),
 * so these lists are built once in English. Role names (RoleGuide.name) are the site's own and stay as they are.
 */

export type HelpArea = "start" | "forms" | "roster" | "calendar" | "admin";

export const AREAS: { id: HelpArea; title: string }[] = [
  { id: "start", title: tKey("Getting started") },
  { id: "forms", title: tKey("Forms and entries") },
  { id: "roster", title: tKey("Roster and attendance") },
  { id: "calendar", title: tKey("Calendar") },
  { id: "admin", title: tKey("Admin") },
];

export interface HelpLinkTo {
  label: string;
  to: string;
  /** Only shown to people with any of these. */
  needs?: PermissionKey[];
}

export interface HelpArticle {
  id: string;
  area: HelpArea;
  title: string;
  /** One line: what it's for. */
  summary: string;
  /** Who it's for: anyone with one of these (empty: everyone signed in). */
  needs?: PermissionKey[];
  /** Screens it's about, as buttons. */
  where: HelpLinkTo[];
  sections: { heading: string; points: string[] }[];
  /** "Show me": runs the welcome tour. */
  showMe?: boolean;
  /** Extra words for search. */
  words?: string;
}

export const ARTICLES: HelpArticle[] = [
  // ── Reports ────────────────────────────────────────────────────────────
  {
    id: "reports",
    area: "start",
    title: tKey("Reports for the board"),
    summary: tKey("Totals for our sites, with nothing about any one person."),
    needs: ["reports.summary"],
    where: [{ label: tKey("Reports"), to: "/reports" }],
    words: tKey("board viewer totals occupancy move-ins move-outs length of stay checklist incidents pdf csv download months"),
    sections: [
      {
        heading: tKey("What it's for"),
        points: [
          tKey("Pick a report, the months, and one site or all of them. Look at it on the page, or download the same thing as a PDF or CSV."),
          tKey("Occupancy is as of the end of the last finished quarter. The others count finished months only, back to January 2025."),
          tKey("Admins and Board Viewers have it. It's the only page a Board Viewer has."),
        ],
      },
      {
        heading: tKey("Why the numbers are rounded"),
        points: [
          tKey("A count under 5, none included, is shown as “fewer than 5”, so nobody can be picked out."),
          tKey("Every other count is rounded up or down to a multiple of 5, partly by chance, so a small one can't be worked out from the rest. It's usually within 5 of the real number."),
          tKey("The parts may not add up to the total. That's the rounding, not a mistake."),
          tKey("On Occupancy, units are exact, and a site's occupied units are given within 5."),
          tKey("Whole quarters, and a year up to the end of one, are counted by themselves. Any other months are added up from rounded counts, so they're less exact, and a small one can read “fewer than 10” or more."),
        ],
      },
      {
        heading: tKey("Good to know"),
        points: [
          tKey("The audit log keeps who ran or downloaded which report, for which months and sites."),
          tKey("A report filed late, or put right later, can change a past month."),
        ],
      },
    ],
  },
  // ── Getting started ────────────────────────────────────────────────────
  {
    id: "getting-around",
    area: "start",
    title: tKey("Getting around Lantern Forms"),
    summary: tKey("Home, the menu, search, notifications and your profile."),
    where: [
      { label: tKey("Home"), to: "/home" },
      { label: tKey("Profile & settings"), to: "/profile" },
    ],
    showMe: true,
    words: tKey("start begin menu sidebar dock navigation search tour home"),
    sections: [
      {
        heading: tKey("Where things are"),
        points: [
          tKey("On a computer, everything is in the menu on the left. On a phone or iPad it's the bar at the bottom: More holds the rest."),
          tKey("Home shows what needs you today. Forms lists every form you can fill in."),
          tKey("Search (top of the menu, or Ctrl K) finds screens and forms, and residents if you can see the roster."),
          tKey("The bell is your notifications. Your name, at the bottom, is your profile and settings."),
        ],
      },
      {
        heading: tKey("What you see depends on you"),
        points: [
          tKey("You only see the sites you've been approved for, and the forms that are open to you. Admins see everything."),
          tKey("If something you need is missing, ask your Site Manager or an Admin to give you access."),
        ],
      },
      {
        heading: tKey("The tour"),
        points: [tKey("“Show me” below walks you around the screen you're on. You can run it again any time from Profile → Take the tour.")],
      },
    ],
  },
  {
    id: "your-notifications",
    area: "start",
    title: tKey("Your notifications"),
    summary: tKey("What the bell tells you, urgent ones, and choosing what's emailed to you."),
    where: [
      { label: tKey("Notifications"), to: "/notifications" },
      { label: tKey("Choose what you're told"), to: "/profile#notifications" },
    ],
    words: tKey("bell alerts email urgent daily summary digest required as it arrives"),
    sections: [
      {
        heading: tKey("The bell"),
        points: [
          tKey("Forms tell you about entries you need to know about, follow-ups waiting on you, and changes to your access."),
          tKey("Opening one marks it read and takes you to what it's about."),
          tKey("Urgent ones are red and stay at the top until you've read them. They're emailed straight away."),
        ],
      },
      {
        heading: tKey("Choosing what reaches you"),
        points: [
          tKey("Profile → Notifications lists everything that could be sent to you: the site's own, and each form's, one by one."),
          tKey("For each: in the app or not, and email as it arrives, in your daily summary, or not at all. Pick the hour your summary comes."),
          tKey("Some are Required (always in the app; you choose the email) or set by an Admin for everyone. You can turn a whole form off."),
          tKey("“Send me a test” checks it reaches you."),
        ],
      },
      {
        heading: tKey("What's in an email"),
        points: [tKey("Emails say what happened and what to do. Answers only go to Lantern addresses, and resident details never go in an email: sign in to see them.")],
      },
    ],
  },

  // ── Forms ──────────────────────────────────────────────────────────────
  {
    id: "filling-forms",
    area: "forms",
    title: tKey("Filling in a form"),
    summary: tKey("Finding a form, filling it in, offline, and handing a device to a resident."),
    where: [{ label: tKey("Forms"), to: "/forms" }],
    words: tKey("fill submit form catalog pin offline draft lock hide nav bar dock resident tutorial show me how"),
    sections: [
      {
        heading: tKey("Finding it"),
        points: [
          tKey("Forms lists every form open to you, by category. Search finds one by name."),
          tKey("Pin the ones you use most: they show in the menu."),
        ],
      },
      {
        heading: tKey("Filling it in"),
        points: [
          tKey("Required questions have a *. If something's missing, the form tells you before it sends."),
          tKey("Your answers are kept on the device as you go, so a reload or a dropped connection doesn't lose them."),
          tKey("No connection? Submit anyway: it's saved on the device and sends itself when you're back online."),
          tKey("Some forms have “Show me how”, a walk through the form."),
        ],
      },
      {
        heading: tKey("Handing a device to a resident"),
        points: [tKey("Use “Hide nav bar” on the form first (“Hide dock” on a phone or iPad): only the form stays open, none of your screens.")],
      },
    ],
  },
  {
    id: "entries",
    area: "forms",
    title: tKey("Entries"),
    summary: tKey("Finding what was filed, who sees what, and exporting."),
    where: [{ label: tKey("Forms"), to: "/forms" }],
    words: tKey("entries submissions responses export spreadsheet void star"),
    sections: [
      {
        heading: tKey("Where they are"),
        points: [
          tKey("On a form, “Your entries” (or “Entries”) lists what's been filed. Each one opens on its own page."),
          tKey("Search, filter by date, star the ones to come back to, and export to a spreadsheet."),
        ],
      },
      {
        heading: tKey("Who sees which entries"),
        points: [
          tKey("By default you see your own entries, the ones you're told about, and any that came through your share link."),
          tKey("Some forms let you see every entry at your sites, or every entry. The form says which (“Your entries” or “Entries”)."),
          tKey("Admins, and the IT group, see every entry."),
        ],
      },
      {
        heading: tKey("Mistakes"),
        points: [tKey("An entry filed by mistake can be voided by an Admin, with a reason. It's kept, marked void, so nothing is lost.")],
      },
    ],
  },
  {
    id: "follow-ups",
    area: "forms",
    title: tKey("Follow-ups"),
    summary: tKey("Entries that stay open until someone marks them done."),
    where: [{ label: tKey("Notifications"), to: "/notifications" }],
    words: tKey("follow up done open reminder task request hr it"),
    sections: [
      {
        heading: tKey("How they work"),
        points: [
          tKey("On some forms (HR requests, say), each entry stays open until the people it's for mark it done, saying what they did."),
          tKey("If it's for you, you're told, and reminded until it's done. Open the entry and use “Mark as done”."),
          tKey("Whoever filed it is told when it's done, with your note."),
        ],
      },
      {
        heading: tKey("Finding them"),
        points: [tKey("On a form's entries, filter by Open to see what's still waiting. Open ones have an amber badge.")],
      },
    ],
  },
  {
    id: "share-links",
    area: "forms",
    title: tKey("External forms: sharing by link or QR code"),
    summary: tKey("Forms people outside Lantern fill in, your own link and QR code, and making one."),
    where: [
      { label: tKey("Forms"), to: "/forms" },
      { label: tKey("External forms (Admin)"), to: "/admin/external-forms", needs: ["forms.manage"] },
    ],
    words: tKey("share link qr code external outside public art submissions refresh expire admin turn off make create new"),
    sections: [
      {
        heading: tKey("Your link"),
        points: [
          tKey("Some forms (like art submissions) are filled in by people outside Lantern. They're listed at the top of Forms under “Share with people outside Lantern”, and each one's page has “Share it”: both give you your own link and QR code."),
          tKey("Send the link, or show the QR code on your phone or print it. Anyone with it can fill the form in without an account."),
          tKey("What they send comes to Lantern, and you can see every entry that came through your link."),
        ],
      },
      {
        heading: tKey("Keeping it safe"),
        points: [
          tKey("Your link ends after the time you picked (90 days unless you choose otherwise)."),
          tKey("Shared it somewhere you shouldn't have? Refresh it: you get a new link and QR code, and the old ones stop working straight away."),
          tKey("If you leave Lantern or lose access to the form, your link stops working."),
        ],
      },
      {
        heading: tKey("Making one (Admins)"),
        points: [
          tKey("Admin → External forms → New external form, or Form builder → New form → People outside Lantern. It starts set to Anyone with a share link, with templates that fit (Site and Resident questions don't work on these)."),
          tKey("A form you already have: its Settings → Who can fill it in → Anyone with a share link."),
          tKey("Publish it. The builder then has “Link & QR code”, and every employee who can open it gets their own."),
        ],
      },
      {
        heading: tKey("Looking after them (Admins)"),
        points: [
          tKey("Admin → External forms lists every one: your link and QR code, its entries, who's told, its sharing settings and everyone's links (turn any off)."),
          tKey("To tell the employee when someone uses their link, add “Whoever shared the link” to the form's Who's told."),
        ],
      },
    ],
  },

  // ── Roster ─────────────────────────────────────────────────────────────
  {
    id: "roster",
    area: "roster",
    title: tKey("The roster"),
    summary: tKey("Residents at your sites, the review queue, attendance and reports."),
    needs: ["roster.view"],
    where: [
      { label: tKey("Residents"), to: "/roster", needs: ["roster.view"] },
      { label: tKey("Review"), to: "/roster/review", needs: ["roster.archive"] },
      { label: tKey("Reports"), to: "/roster/overview", needs: ["roster.view"] },
    ],
    words: tKey("residents tenants roster review queue activity overview reports acuity"),
    sections: [
      {
        heading: tKey("What it is"),
        points: [
          tKey("The residents at the sites you're approved for. Search by name or unit, and open someone to see their details and history."),
          tKey("Reports shows the numbers across your sites (Overview) and every change to the roster (Activity)."),
        ],
      },
      {
        heading: tKey("Review"),
        points: [
          tKey("Review lists residents nobody has recorded anything for in a while, so the roster stays right."),
          tKey("If you manage the roster, mark each one still here (Keep) or no longer here (Remove). A removed resident can be restored."),
        ],
      },
      {
        heading: tKey("Managing it"),
        points: [
          tKey("Site Managers manage the roster: adding and changing residents, Review, attendance and restoring. A Site Manager or Admin can give anyone else that too."),
          tKey("Activity shows what's been recorded, newest first."),
        ],
      },
    ],
  },
  {
    id: "attendance",
    area: "roster",
    title: tKey("Attendance"),
    summary: tKey("Taking attendance for a group or event."),
    needs: ["roster.view"],
    where: [{ label: tKey("Attendance"), to: "/roster/attendance", needs: ["roster.view"] }],
    words: tKey("attendance roll call group event sign in"),
    sections: [
      {
        heading: tKey("Taking it"),
        points: [
          tKey("Attendance lists the sessions taken at your sites. People who manage the roster take new ones: pick the residents who came, then save."),
        ],
      },
    ],
  },

  // ── Calendar ───────────────────────────────────────────────────────────
  {
    id: "calendar",
    area: "calendar",
    title: tKey("The calendar"),
    summary: tKey("Events for every site or for yours."),
    needs: ["calendar.view"],
    where: [{ label: tKey("Calendar"), to: "/calendar" }],
    words: tKey("calendar events schedule outlook"),
    sections: [
      {
        heading: tKey("What you see"),
        points: [tKey("Events for every site, and for the sites you work at. Open one for its details.")],
      },
      {
        heading: tKey("Adding events"),
        points: [
          tKey("Admins add events for any site. Anyone an Admin lets edit the calendar adds events for their own sites."),
          tKey("Need something added? Ask an Admin."),
          tKey("Events can go to your Outlook calendar: on the Calendar, “Add to my Outlook”."),
        ],
      },
    ],
  },

  // ── Admin ──────────────────────────────────────────────────────────────
  {
    id: "admin-forms",
    area: "admin",
    title: tKey("Building forms"),
    summary: tKey("The form builder, publishing, and the Forms catalog."),
    needs: ["forms.manage"],
    where: [
      { label: tKey("Form builder"), to: "/admin/builder", needs: ["forms.manage"] },
      { label: tKey("Forms catalog"), to: "/admin/forms", needs: ["forms.manage"] },
      { label: tKey("AI form builder"), to: "/admin/ai", needs: ["forms.manage"] },
    ],
    words: tKey("builder build form publish draft version catalog category card ai"),
    sections: [
      {
        heading: tKey("The form builder"),
        points: [
          tKey("Build: add questions, rules and pages. The preview beside it shows the form on a phone, iPad or computer."),
          tKey("Settings: who can fill it in, who sees its entries, limits and dates. Notifications: who's told (see Notifications)."),
          tKey("Changes are a draft until you Publish. Versions keeps every published version, and you can go back to one."),
        ],
      },
      {
        heading: tKey("Who can fill it in"),
        points: [
          tKey("Anyone signed in, some roles, public (anyone with the address), or anyone with a share link (each employee has their own link and QR code)."),
          tKey("Public and share-link forms can't use Site or Resident questions."),
        ],
      },
      {
        heading: tKey("The Forms catalog"),
        points: [
          tKey("What staff see on the Forms screen: categories, and a card for each form. Edit on a form built here opens its editor; other cards have their own page."),
          tKey("A category or form can be limited to some groups, positions or people."),
        ],
      },
    ],
  },
  {
    id: "admin-code-forms",
    area: "admin",
    title: tKey("Code forms"),
    summary: tKey("Forms with their own screens, rules and dashboards."),
    needs: ["apps.develop"],
    where: [{ label: tKey("Code forms"), to: "/admin/apps", needs: ["apps.develop", "forms.manage"] }],
    words: tKey("code forms apps developer react server dashboard"),
    sections: [
      {
        heading: tKey("What they are"),
        points: [
          tKey("A code form is a small project: its own pages, server code and form.json, for what a basic form can't do (custom screens, offline work, dashboards)."),
          tKey("The editor shows the pages beside a live preview. Publish when it's ready; everyone gets it on their next visit."),
          tKey("Its Settings sets its card, who sees its entries, and links to its Notifications."),
        ],
      },
    ],
  },
  {
    id: "admin-notifications",
    area: "admin",
    title: tKey("Notifications and email"),
    summary: tKey("Who each form tells, email templates, the site's own emails and every email sent."),
    needs: ["forms.manage"],
    where: [
      { label: tKey("Notifications"), to: "/admin/notifications", needs: ["forms.manage"] },
      { label: tKey("Types"), to: "/admin/notifications/types", needs: ["forms.manage"] },
      { label: tKey("Templates"), to: "/admin/notifications/templates", needs: ["forms.manage"] },
      { label: tKey("Sent emails"), to: "/admin/notifications/sent", needs: ["forms.manage"] },
    ],
    words: tKey("routing routes notify email template system emails look sent follow-up weekly report types required locked optional daily summary"),
    sections: [
      {
        heading: tKey("Who a form tells"),
        points: [
          tKey("Each form's routes say who's told about what: named people, a role, a group, a position, whoever filed it, or whoever shared the link. Optionally only at some sites or when answers match."),
          tKey("It's in Admin → Notifications → Forms, and on the form's own Notifications tab: the same thing."),
          tKey("A route can be urgent, and chooses which answers go in the email (Lantern addresses only)."),
        ],
      },
      {
        heading: tKey("What people can change"),
        points: [
          tKey("Each route is a notification of its own on the Profile of everyone it could reach, under the name you give it."),
          tKey("Required: always in the app; each person chooses whether it's emailed as it arrives, in their daily summary, or not at all. Optional: they choose everything. Locked: nobody can change it."),
          tKey("Set what people get before they choose (as their default, the daily summary, or no email) on the route. The site's own notifications are set in Admin → Notifications → Types, which also lists every form's."),
        ],
      },
      {
        heading: tKey("Templates"),
        points: [
          tKey("A route or weekly report picks a template for its wording, or keeps its own. Changing a template changes every email that uses it."),
          tKey("Super Admins make and change templates, the site's own emails (System emails) and how emails look (Look). Admins pick from them."),
        ],
      },
      {
        heading: tKey("Follow-up and weekly reports"),
        points: [
          tKey("Follow-up keeps entries open until marked done, with reminders."),
          tKey("A weekly report emails the past week's entries on a day and time."),
          tKey("Sent emails lists every email the site sent, and whether it went."),
        ],
      },
    ],
  },
  {
    id: "admin-people",
    area: "admin",
    title: tKey("People, roles and access"),
    summary: tKey("Approving people, roles, sites, groups and switches."),
    needs: ["users.manage", "users.manageSite"],
    where: [
      { label: tKey("People & roles"), to: "/admin/people", needs: ["users.manage", "users.manageSite"] },
      { label: tKey("Groups"), to: "/admin/groups", needs: ["users.manage"] },
    ],
    words: tKey("people users roles approve request access sites groups positions switches admin super admin"),
    sections: [
      {
        heading: tKey("Letting people in"),
        points: [
          tKey("Someone new signs in with their Lantern account and presses Request access. Admins are told, and the request shows in People & roles: approve it with their role and sites, or decline it."),
          tKey("Only Admins let new people in, choosing their role and sites. Site Managers look after the people at their own sites, and approve them for more of those sites (Site settings)."),
        ],
      },
      {
        heading: tKey("Roles"),
        points: [
          tKey("Site Staff: fills in and reads forms, looks up residents, at their sites. Site Manager: also manages the roster and the people at their sites."),
          tKey("Main Office Staff: like Site Staff, at the sites they're approved for."),
          tKey("Board Viewer: only the Reports page, with totals for every site. No residents, forms, entries, calendar or notifications, and no switch, group or form can add any. Give it to one person at a time: signing in with an Arete address doesn't."),
          tKey("Admin: everything, every site. Super Admin: an Admin who also makes Admins, reads person records and owns email templates."),
          tKey("Switches add to a role for one person: “Can manage the roster” and “Can edit the calendar”."),
        ],
      },
      {
        heading: tKey("Groups and positions"),
        points: [
          tKey("Groups (HR, IT…) gather people by job title or by hand. Forms, categories and routes can be limited to groups or positions."),
          tKey("Members of the IT group see every form and entry."),
        ],
      },
    ],
  },
  {
    id: "admin-records",
    area: "admin",
    title: tKey("A person's records"),
    summary: tKey("Everything one person filed, was told and did."),
    needs: ["people.records"],
    where: [{ label: tKey("People & roles"), to: "/admin/people", needs: ["people.records"] }],
    words: tKey("records person history audit super admin"),
    sections: [
      {
        heading: tKey("What's there"),
        points: [
          tKey("In People & roles, Records on a person: the entries they filed, follow-ups they did and ones waiting on them, their notifications and emails, what they changed, and which forms they can open."),
          tKey("Super Admins only. It changes nothing."),
        ],
      },
    ],
  },
  {
    id: "admin-sites",
    area: "admin",
    title: tKey("Sites and settings"),
    summary: tKey("Sites, roster rules, sign-in access and the tenant import."),
    needs: ["sites.manage", "settings.manage", "sites.manageRules"],
    where: [
      { label: tKey("Sites"), to: "/admin/sites", needs: ["sites.manage"] },
      { label: tKey("Roster rules"), to: "/admin/settings", needs: ["settings.manage", "sites.manageRules"] },
      { label: tKey("Sign-in access"), to: "/admin/sign-in", needs: ["settings.manage"] },
    ],
    words: tKey("sites settings roster rules review hours sign in domains import tenants"),
    sections: [
      {
        heading: tKey("What's here"),
        points: [
          tKey("Sites: add and change sites, and turn them off."),
          tKey("Roster rules: how long before a resident shows in Review, for everyone or per site."),
          tKey("Sign-in access: which other email domains may sign in, and whether the welcome tour starts by itself."),
          tKey("Import tenant list: bring in a property-management export."),
        ],
      },
    ],
  },
  {
    id: "admin-integrations",
    area: "admin",
    title: tKey("Integrations and the AI assistant"),
    summary: tKey("API keys, Claude (MCP), webhooks and WordPress."),
    needs: ["integrations.manage"],
    where: [
      { label: tKey("API keys"), to: "/admin/api-keys", needs: ["integrations.manage"] },
      { label: tKey("Webhooks"), to: "/admin/webhooks", needs: ["integrations.manage"] },
    ],
    words: tKey("api keys mcp claude ai webhook wordpress power automate integration"),
    sections: [
      {
        heading: tKey("What's here"),
        points: [
          tKey("API keys let another system, or Claude through the MCP, work with the site. A key only does what its scopes allow, and never more than the person who made it can."),
          tKey("Treat a key like a password: never paste it in a chat or a file. Revoke one you think has been seen."),
          tKey("Webhooks send events to another system as they happen."),
        ],
      },
    ],
  },
];

export type RoleGuideKey = "site_staff" | "site_manager" | "main_office" | "arete_staff" | "board_viewer" | "admin" | "super_admin";

export interface RoleGuide {
  key: RoleGuideKey;
  name: string;
  intro: string;
  can: string[];
  startHere: HelpLinkTo[];
  /** Articles to read first, in order. */
  read: string[];
}

export const ROLE_GUIDES: RoleGuide[] = [
  {
    key: "site_staff",
    name: "Site Staff",
    intro: tKey("You fill in forms and look up residents at your sites."),
    can: [
      tKey("Fill in the forms open to you, even offline."),
      tKey("See your own entries, and the ones you're told about."),
      tKey("Look up residents at your sites."),
      tKey("Share forms meant for people outside Lantern, with your own link and QR code."),
      tKey("Mark follow-ups done when they're for you."),
    ],
    startHere: [
      { label: tKey("Forms"), to: "/forms" },
      { label: tKey("Roster"), to: "/roster", needs: ["roster.view"] },
      { label: tKey("Notifications"), to: "/notifications" },
    ],
    read: ["getting-around", "filling-forms", "entries", "your-notifications", "roster"],
  },
  {
    key: "site_manager",
    name: "Site Manager",
    intro: tKey("Everything Site Staff do, plus managing the roster and the people at your sites."),
    can: [
      tKey("Everything Site Staff can."),
      tKey("Manage the roster: add and change residents, work through Review, take attendance, restore removed residents."),
      tKey("Look after the people at your sites, and approve them for more of your sites (Site settings). Only Admins let new people in."),
    ],
    startHere: [
      { label: tKey("Roster"), to: "/roster", needs: ["roster.view"] },
      { label: tKey("Review"), to: "/roster/review", needs: ["roster.archive"] },
      { label: tKey("Site settings"), to: "/admin/people", needs: ["users.manageSite", "users.manage"] },
    ],
    read: ["roster", "attendance", "admin-people", "filling-forms", "entries"],
  },
  {
    key: "main_office",
    name: "Main Office Staff",
    intro: tKey("You fill in and read forms, and look up residents, at the sites you're approved for."),
    can: [tKey("Fill in the forms open to you."), tKey("See your own entries, and the ones you're told about."), tKey("Look up residents at your sites."), tKey("Mark follow-ups done when they're for you.")],
    startHere: [
      { label: tKey("Forms"), to: "/forms" },
      { label: tKey("Notifications"), to: "/notifications" },
    ],
    read: ["getting-around", "filling-forms", "entries", "follow-ups", "your-notifications"],
  },
  {
    key: "arete_staff",
    name: "Arete Staff",
    intro: tKey("You look up residents and file and read incident reports at the sites you cover. No other forms, and no calendar."),
    can: [
      tKey("Look up residents at the sites you're assigned (the roster), without changing it."),
      tKey("File incident reports at those sites."),
      tKey("Read those incident reports, and their Reports."),
      tKey("Mark follow-ups done when they're for you."),
    ],
    startHere: [
      { label: tKey("Forms"), to: "/forms" },
      { label: tKey("Residents"), to: "/roster" },
      { label: tKey("Notifications"), to: "/notifications" },
    ],
    read: ["getting-around", "filling-forms", "entries", "roster", "your-notifications"],
  },
  {
    key: "board_viewer",
    name: "Board Viewer",
    intro: tKey("You see summary reports: totals for every site, and nothing about any one person."),
    can: [
      tKey("Run the reports for one site or all of them, by month: occupancy, move-ins and move-outs, length of stay, checklists and incidents."),
      tKey("Download a report as a PDF or CSV."),
      tKey("Nothing else: no residents, forms, entries, calendar or notifications."),
    ],
    startHere: [{ label: tKey("Reports"), to: "/reports", needs: ["reports.summary"] }],
    read: ["reports"],
  },
  {
    key: "admin",
    name: "Admin",
    intro: tKey("You run the site: forms, notifications, people, sites and settings, on every site."),
    can: [
      tKey("Build forms and decide who can fill them in and who sees their entries."),
      tKey("Set who each form tells, follow-ups and weekly reports."),
      tKey("Let people in, give roles and sites, and manage groups."),
      tKey("Manage sites, roster rules, sign-in access and integrations."),
      tKey("See every entry, and void one filed by mistake."),
    ],
    startHere: [
      { label: tKey("Admin"), to: "/admin", needs: ["forms.manage"] },
      { label: tKey("Form builder"), to: "/admin/builder", needs: ["forms.manage"] },
      { label: tKey("Notifications"), to: "/admin/notifications", needs: ["forms.manage"] },
      { label: tKey("People & roles"), to: "/admin/people", needs: ["users.manage"] },
    ],
    read: ["admin-forms", "admin-notifications", "admin-people", "admin-sites", "admin-integrations"],
  },
  {
    key: "super_admin",
    name: "Super Admin",
    intro: tKey("An Admin who also makes Admins, reads a person's records, and owns the organization's email templates."),
    can: [
      tKey("Everything an Admin can."),
      tKey("Make someone an Admin, or change or remove one."),
      tKey("Read a person's records: what they filed, were told and did."),
      tKey("Make and change email templates, the site's own emails and how emails look."),
      tKey("Choose which groups see every form and entry (IT by default)."),
    ],
    startHere: [
      { label: tKey("Templates"), to: "/admin/notifications/templates", needs: ["email.templates", "forms.manage"] },
      { label: tKey("People & roles"), to: "/admin/people", needs: ["users.manage"] },
      { label: tKey("Groups"), to: "/admin/groups", needs: ["users.manage"] },
    ],
    read: ["admin-notifications", "admin-records", "admin-people", "admin-forms", "admin-integrations"],
  },
];

/** The guide for this person: Super Admin if they are one, else their role's. */
export function guideFor(user: { roleKey: string; globalAdmin?: boolean } | null | undefined): RoleGuide {
  const key: RoleGuideKey = user?.globalAdmin ? "super_admin" : ((ROLE_GUIDES.find((g) => g.key === user?.roleKey)?.key ?? "site_staff") as RoleGuideKey);
  return ROLE_GUIDES.find((g) => g.key === key)!;
}

/**
 * "I want to…": the things people come to do, each straight to the screen
 * that does it. Help lists the ones you can do, and search (Ctrl K) finds them
 * by what you'd type, so a feature can be found by what it's for.
 */
export interface HelpTask {
  label: string;
  to: string;
  needs?: PermissionKey[];
  words: string;
}

export const TASKS: HelpTask[] = [
  { label: tKey("Fill in a form"), to: "/forms", words: "submit report start new entry" },
  { label: tKey("Get my link and QR code to share a form outside Lantern"), to: "/forms", words: "share qr code link external outside public residents partners art submission" },
  { label: tKey("Choose what I'm emailed about"), to: "/profile#notifications", words: "notifications email bell digest daily turn off" },
  { label: tKey("Look up a resident"), to: "/roster", needs: ["roster.view"], words: "resident tenant roster find unit" },
  { label: tKey("Add or change a resident"), to: "/roster", needs: ["roster.edit"], words: "resident tenant roster new move in edit" },
  { label: tKey("Take attendance"), to: "/roster/attendance", needs: ["roster.edit"], words: "attendance roll call group event sign in" },
  { label: tKey("Add a calendar event"), to: "/calendar", needs: ["calendar.manage", "calendar.edit"], words: "calendar event schedule new" },
  { label: tKey("Approve someone who asked for access"), to: "/admin/people", needs: ["users.manage", "users.manageSite"], words: "approve request access new person staff join" },
  { label: tKey("Give someone a role or sites"), to: "/admin/people", needs: ["users.manage"], words: "role sites permission access change person admin" },
  { label: tKey("Make a form for people outside Lantern, with a QR code"), to: "/admin/external-forms", needs: ["forms.manage"], words: "external outside public share link qr code create new form art submission" },
  { label: tKey("Build a new form for staff"), to: "/admin/builder?new=staff", needs: ["forms.manage"], words: "create new form builder template" },
  { label: tKey("Choose who's told about a form's entries"), to: "/admin/notifications", needs: ["forms.manage"], words: "notifications routing email alert who is told weekly report follow-up" },
  { label: tKey("Put a form on the Forms screen"), to: "/admin/forms", needs: ["forms.manage"], words: "catalog category card list show hide" },
  { label: tKey("Turn off someone's share link"), to: "/admin/external-forms", needs: ["forms.manage"], words: "share link revoke stop qr code external" },
  { label: tKey("See the site as someone else sees it"), to: "/profile", needs: ["users.viewAs"], words: "view as impersonate preview debug see what they see role" },
  { label: tKey("Add a site"), to: "/admin/sites", needs: ["sites.manage"], words: "site building new location" },
  { label: tKey("Make an API key (for Claude or another system)"), to: "/admin/api-keys", needs: ["integrations.manage"], words: "api key mcp claude integration token" },
];

/** What a Super Admin has on top of an Admin (permissionsFor on the server). */
export const SUPER_ADMIN_EXTRA: PermissionKey[] = ["admins.manage", "people.records", "email.templates", "users.viewAs"];

/** One part of the site, and what a role can see and change there. */
export interface AccessRow {
  id: string;
  title: string;
  /** The screen, for a "Go there" link (shown only to people who can open it). */
  to?: string;
  needs?: PermissionKey[];
  see: string;
  change: string[];
  /** Given to this person by a per-person switch, not their role. */
  switched?: boolean;
}

/**
 * "What you can see and change" for a role or a person, worked out from the
 * permissions the server gives them (permissions.ts), so it can't drift from
 * what the site lets them do. `switched` names the per-person switches that
 * are on (People & roles), so the page can say where a power came from.
 * `forms` is a role limited to some forms (Arete Staff's incident reports).
 * `summaryOnly` is a Board Viewer: the Reports page, whatever else is on.
 */
export function accessFor(
  perms: readonly string[],
  o: { everySite: boolean; forms?: string[] | null; summaryOnly?: boolean; switched?: { roster?: boolean; calendar?: boolean } }
): { rows: AccessRow[]; not: string[] } {
  const has = (p: PermissionKey) => perms.includes(p);
  const rows: AccessRow[] = [];
  const not: string[] = [];
  const add = (show: boolean, row: AccessRow, missing?: string) => (show ? rows.push(row) : missing && not.push(missing));

  const reports: AccessRow = {
    id: "reports",
    title: tKey("Reports"),
    to: "/reports",
    needs: ["reports.summary"],
    see: tKey("Totals for every site: occupancy, move-ins and move-outs, length of stay, checklists and incidents. Counts are rounded, and small ones hidden."),
    change: [],
  };
  if (o.summaryOnly) return { rows: [reports], not: [tKey("Forms"), tKey("Entries"), tKey("The roster"), tKey("The calendar"), tKey("Your notifications"), tKey("Settings")] };

  add(true, {
    id: "forms",
    title: tKey("Forms"),
    to: "/forms",
    see: o.forms?.length ? tKey("Only the forms your role is for (the incident reports).") : tKey("Every form open to you, by category."),
    change: [tKey("Fill them in, even offline; drafts are kept as you go.")],
  });
  add(has("entries.view"), {
    id: "entries",
    title: tKey("Entries"),
    see: o.everySite || has("forms.manage") ? tKey("Every entry, on every form.") : tKey("Your own entries, the ones you're told about, ones that came through your share link, and any more a form opens to you."),
    change: [
      tKey("Star entries and export them to a spreadsheet."),
      tKey("Mark a follow-up done when it's for you."),
      ...(has("entries.void") ? [tKey("Void an entry filed by mistake, with a reason (it's kept, marked void).")] : []),
    ],
  });
  add(!o.forms?.length, {
    id: "share",
    title: tKey("Share links and QR codes"),
    to: has("forms.manage") ? "/admin/external-forms" : undefined,
    needs: has("forms.manage") ? ["forms.manage"] : undefined,
    see: has("forms.manage") ? tKey("Every form shared by link, and everyone's links.") : tKey("Your own link and QR code on forms shared by link, and what came through it."),
    change: [tKey("Get your own link, choose when it ends, and refresh it to stop the old one."), ...(has("forms.manage") ? [tKey("Turn anyone's link off, and change a form's share settings.")] : [])],
  });
  add(true, {
    id: "notifications",
    title: tKey("Your notifications"),
    to: "/notifications",
    see: tKey("What forms tell you, follow-ups waiting on you, and changes to your access."),
    change: [tKey("Choose what's emailed to you, and when (Profile → Notifications).")],
  });
  add(has("calendar.view"), {
    id: "calendar",
    title: tKey("Calendar"),
    to: "/calendar",
    see: tKey("Events for every site and for yours."),
    change: has("calendar.manage")
      ? [tKey("Add, change and remove any event, at any site, and the categories.")]
      : has("calendar.edit")
        ? [tKey("Add, change and remove events at your own sites (not every-site events or categories).")]
        : [tKey("Add events to your own Outlook. To add one to the calendar, ask an Admin.")],
    switched: !has("calendar.manage") && has("calendar.edit") && o.switched?.calendar,
  }, tKey("The calendar"));
  add(
    has("roster.view"),
    {
      id: "roster",
      title: tKey("Roster"),
      to: "/roster",
      needs: ["roster.view"],
      see: o.everySite
        ? (has("roster.archive") ? tKey("Residents at every site, Review, Overview and attendance.") : tKey("Residents at every site, Overview and attendance."))
        : (has("roster.archive") ? tKey("Residents at your sites, Review, Overview and attendance.") : tKey("Residents at your sites, Overview and attendance.")),
      change: has("roster.edit")
        ? [tKey("Add and change residents, take attendance, Keep or Remove in Review, and restore removed residents.")]
        : [tKey("Nothing: looking up only. A Site Manager or Admin can turn on “Can manage the roster” for you.")],
      switched: has("roster.edit") && o.switched?.roster,
    },
    tKey("The roster")
  );
  add(has("roster.view"), {
    id: "activity",
    title: tKey("Activity"),
    to: "/roster/activity",
    needs: ["roster.view"],
    see: has("audit.view") ? tKey("Everything that happened on the site, by anyone (the audit log).") : (o.everySite ? tKey("What was recorded for residents at every site.") : tKey("What was recorded for residents at your sites.")),
    change: [],
  });
  add(
    has("users.manage") || has("users.manageSite"),
    {
      id: "people",
      title: has("users.manage") ? tKey("People & roles") : tKey("Site settings (people)"),
      to: "/admin/people",
      needs: ["users.manage", "users.manageSite"],
      see: has("users.manage") ? tKey("Everyone, their roles, sites and switches, and access requests.") : tKey("The people at your sites, and requests for your sites."),
      change: has("users.manage")
        ? [
            tKey("Let people in or decline them, give roles and sites, turn switches on and off, and remove people."),
            has("admins.manage") ? tKey("Make someone an Admin, and change or remove an Admin.") : tKey("Admins are a Super Admin's to make or change."),
          ]
        : [tKey("Approve or decline requests and remove people at your sites, and give the site roles (Site Staff, Site Manager, Main Office Staff). Only Admins let new people in.")],
    },
    tKey("People & roles")
  );
  add(has("reports.summary"), reports);
  add(has("people.records"), {
    id: "records",
    title: tKey("A person's records"),
    to: "/admin/people",
    needs: ["people.records"],
    see: tKey("Everything one person filed, was told and did, and which forms they can open."),
    change: [tKey("Nothing: it's for looking.")],
  });
  add(has("users.manage"), { id: "groups", title: tKey("Groups"), to: "/admin/groups", needs: ["users.manage"], see: tKey("Every group and who's in it."), change: [tKey("Make groups, by job title or by hand, and change who's in them.")] });
  add(
    has("forms.manage"),
    {
      id: "builder",
      title: tKey("Form builder and Forms catalog"),
      to: "/admin/builder",
      needs: ["forms.manage"],
      see: tKey("Every form, its drafts and versions, and the catalog staff see."),
      change: [
        tKey("Build, change, publish and go back to a version of any form, with the builder or the AI form builder."),
        tKey("Choose who fills each form in and who sees its entries."),
        tKey("Arrange the Forms catalog, and limit a category or form to groups, positions or people."),
      ],
    },
    tKey("Building forms")
  );
  add(
    has("apps.develop"),
    {
      id: "code",
      title: tKey("Code forms"),
      to: "/admin/apps",
      needs: ["apps.develop", "forms.manage"],
      see: tKey("Every code form: its pages, server code and data."),
      change: [tKey("Build, test and publish code forms.")],
    },
    tKey("Code forms")
  );
  add(
    has("forms.manage"),
    {
      id: "routing",
      title: tKey("Notifications and email"),
      to: "/admin/notifications",
      needs: ["forms.manage"],
      see: tKey("Who each form tells, the email templates, the site's own emails, and every email sent."),
      change: [
        tKey("Set who each form tells and when, follow-ups and weekly reports."),
        has("email.templates") ? tKey("Make and change email templates, the site's own emails and how emails look.") : tKey("Pick from the email templates (a Super Admin makes and changes them)."),
      ],
    },
    tKey("Form notifications")
  );
  add(
    has("sites.manage") || has("sites.manageRules"),
    {
      id: "sites",
      title: tKey("Sites"),
      to: has("sites.manage") ? "/admin/sites" : "/admin/settings",
      needs: ["sites.manage", "sites.manageRules"],
      see: has("sites.manage") ? tKey("Every site.") : tKey("Your sites' roster rules."),
      change: has("sites.manage") ? [tKey("Add, change and turn off sites, and import a tenant list.")] : [tKey("Change how long before a resident at your sites shows in Review.")],
    },
    tKey("Sites")
  );
  add(
    has("settings.manage"),
    {
      id: "settings",
      title: tKey("Settings and sign-in access"),
      to: "/admin/settings",
      needs: ["settings.manage"],
      see: tKey("The site's settings."),
      change: [tKey("Roster rules for everyone or per site, which other email domains may sign in, and whether the welcome tour starts by itself.")],
    },
    tKey("Settings")
  );
  add(
    has("integrations.manage"),
    {
      id: "integrations",
      title: tKey("Integrations"),
      to: "/admin/api-keys",
      needs: ["integrations.manage"],
      see: tKey("API keys, webhooks and WordPress."),
      change: [tKey("Make and revoke API keys (for other systems and Claude), and set up webhooks and WordPress.")],
    },
    tKey("Integrations")
  );
  add(has("devlog.view"), { id: "devlog", title: tKey("Dev log"), to: "/admin/devlog", needs: ["devlog.view"], see: tKey("Response times, errors, memory and the server log."), change: [] }, tKey("The dev log"));
  return { rows, not };
}

export const articleById = (id: string) => ARTICLES.find((a) => a.id === id);

/** Whether this person may read it / go there. */
export const allowed = (needs: PermissionKey[] | undefined, can: (p: PermissionKey) => boolean) => !needs?.length || needs.some(can);
