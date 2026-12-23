import { appBaseUrl } from "../env.js";
import { SDK_TYPES } from "./sdkText.js";

/** How to build a code form — served to the editor, the AI (MCP get_code_reference) and `forms pull`. */
export const APP_GUIDE = () => `# Lantern code forms

A code form is a small project — like working in the site's codebase, scoped to one form.
It opens at ${appBaseUrl}/apps/<slug>, with one tab per page. Edits are a draft (preview it in the
editor) until published; every publish is a version you can restore.

## Files
form.json            manifest: title, icon, pages (tabs), who sees each, entry and collection rules
pages/*.tsx          React pages (default export a component). Run in a sandboxed frame in the browser.
server/index.ts      optional: export default defineServer({ beforeCreate, afterCreate, actions })
styles.css           optional; Tailwind classes with the app's tokens work everywhere
anything else        .ts/.tsx/.json helpers you import with relative paths ("../lib/rules")

## form.json
{
  "title": "Hot Foods",
  "icon": "soup",
  "access": { "roles": ["*"] },                     // who can open it (omit = anyone signed in)
  "pages": [
    { "id": "record", "label": "Record", "file": "pages/record.tsx", "fullHeight": true },
    { "id": "reports", "label": "Reports", "file": "pages/reports.tsx", "roles": ["main_office", "site_manager"] }
  ],
  "entries": { "read": ["main_office", "site_manager", "site_staff"], "void": ["admin"], "undoMinutes": 10 },
  "collections": { "mealTypes": { "read": ["*"], "write": ["admin"] } },
  "reads": ["other-form-slug"],
  "share": { "forms": ["other-form-slug"] },                       // let that form's server code read this one's entries
  "shareLink": { "page": "report", "actions": ["bootstrap"] },      // fill "report" in without signing in, through staff's share links (ctx.user.guest; no reading back)
  "calendar": { "ownEvents": true },                                // server code manages the form's own calendar events
  "files": { "maxMb": 10, "accept": "image/*,application/pdf" },   // photos and uploads (maxMb: 10 by default, up to 50, for files other than photos — photos are shrunk on the device; default accept: images, PDF, office files)
  "home": { "action": "home", "roles": ["site_manager"] },          // cards on the Forms home (see below)
  "email": { "to": ["vendor@example.com", "@partner.org"] },        // who server code may email besides Lantern addresses
  "schedule": [{ "action": "digest", "at": "08:00", "on": "weekdays" }, { "action": "monthly", "at": "08:00", "on": "monthly", "day": 3 }],
  "inbound": { "gravity-forms": { "action": "fromGravityForms" } },   // another system POSTs what's filed there (see below)
  "pdf": { "action": "printDocuments" },                            // each entry as its paper form in exports (see below)
  "tutorial": { "steps": [{ "page": "record", "target": "meal-picker", "action": "click", "title": "Pick the meal" }] },  // see below
  "languages": ["en", "es"]                                          // the form in other languages: lang/es.json (see below)
}
entries also takes "edit": [roles] (who can change anyone's entry; default admins only) and
"editOwnMinutes": N (people can change their own entry for N minutes; default 0).
Give the form a page that shows one entry from params.id: a resident's profile links their entries to
/apps/<slug>/<page>?id=<entry id>. It's found by entries "open": "<page id>", or else a hidden page named
entry, incident, assessment, request or record. ?back=<path>&backLabel=<name> may come along: the host shows
"Back to <name>" above the tabs, so the page needn't.
Role keys: admin, main_office, site_manager, site_staff, arete_staff (Arete, the security partner: sees only the forms its role names). "*" = everyone with access.
Board Viewers (board_viewer) open no forms at all, so never name that role.
Admins pass every role check.

## How data flows
- entries: the form's records. Each has free-form JSON "data", plus site, tenantId (a resident's roster id),
  occurredAt and who made it. People without entries.read can still list their own (mine: true).
- collections: the form's other data (lists admins edit, settings) — JSON documents by id. Only collections marked
  "backup": true in form.json (e.g. "mealTypes": { "read": ["*"], "write": ["admin"], "backup": true }) go to the
  form backup; mark settings and lists, never anything holding residents' details.
- Server code decides: beforeCreate can refuse (errors), demand a reason (needsOverride), or rewrite data.
  The page gets { status: "needs_override", problems } and re-sends with override: "<reason>".
- actions: server functions pages call (actions.call("today", { site })) — for anything that needs data the
  person can't read directly (e.g. counts across everyone's entries for a limit or a sort order).
- Offline: entries.create(entry, { offline: true }) saves on the device and uploads in the background.
  offlineOverride is sent automatically if the server asks for a reason later. (Without offline: true, a save
  that loses its connection is queued the same way and returns { status: "queued" }.)
- Offline reads: the app opens with no connection, and roster, entries and collections reads return what the
  device last loaded. Actions are POSTs, so list the ones that only read in form.json
  "offline": { "actions": ["mealTypes", "today"] }; offline they return the device's last answer. Never list an
  action that saves anything. An answer can be from an earlier day: put the day in it (day: ctx.today) and
  have the page ignore day-specific parts (today's counts) when it isn't dates.today().
- Everything runs as the person using the form. Pages can't reach the network or the app directly —
  only the SDK. Server code can't reach anything but ctx (no fetch, no files); 3 s and 64 MB per call.

## What a form can use
- Photos: <PhotoInput value={photos} onChange={setPhotos} /> (or device.takePhoto()) opens the camera in the app —
  live preview plus "Choose a photo" — and gives FileRefs. Put them anywhere in an entry's data; every { fileId }
  is attached when the entry saves. Show one with <Photo file={ref} />. Files: <FileInput accept=".pdf" />, or
  files.choose() from a tap. Photos are shrunk to 1600px JPEG and work offline (they upload ahead of the entry).
- Previews: <FilePreview file={ref} /> shows any upload as an image — photos as they are, PDFs page by page (the
  frame can't embed a PDF, so the app renders it). files.preview(ref, { page }) gives the image if you need your own UI.
- Drafts with uploads: an upload not saved on an entry is deleted after a day and only its uploader can see it. If a
  draft (a collection doc) holds files, call ctx.files.keep(refs) in the server action that saves it: kept files last
  180 days and anyone who can open the form can see and file them. A list's own photos (an item list's) are kept with
  ctx.files.keep(refs, { forever: true }); ctx.files.release(refs) lets one go when it's replaced.
- Receipts: ai.readReceipt(fileRef, { codes, from, to }) reads an uploaded receipt photo or PDF with Claude (date, store,
  total, what was bought, a suggested code from your list). Show ai.available() first (false when the site has no
  key, or for share-link guests). Use it to fill rows the person then checks; never save a reading unseen.
- Invoices: ai.readInvoice(fileRef | [page photos], { sites, categories }) reads a supplier's invoice or packing slip: supplier,
  number, date, ship-to (matched to one of your sites), every product line (item number, plain name, cases, units per case,
  prices) and checks where it doesn't add up. ai.identifyProduct(photoRef, { choices }) says what a product photo shows and
  which of your items it could be. Both take seconds (an invoice up to ~40): show progress, and have the person confirm.
- Barcodes: device.scanBarcode() opens the camera scanner and gives { code, format } (or null); device.scanBarcodes() keeps it
  open for several items and gives [{ code, format, count }]. Pass known: { code: name } to show names as items are read.
  A Bluetooth scanner and typing the number work inside the scanner too. Offline as well.
  products.lookup(code) asks public product databases what a barcode is: { found, name, brand, size, image (a data URL),
  imageCredit, photos (up to 3 store photos on white, then Open Food Facts'), retryAfter }. Online only; check
  products.available(). Show it and let the person confirm; credit the photo; shrink the image (canvas) before keeping it,
  or files.upload() it, never into entry data. Store photos allow 6 lookups a minute (100 a day): when retryAfter > 0 the
  answer had none; for many barcodes in a row, wait that long between them.
- Signatures: <SignaturePad>, then files.upload(pngBlob, { shrink: false }) and keep the FileRef in the entry; show it
  with useFileUrl(ref). Never put a data: URL (a signature or photo) inside entry data: it's 50–250 KB, and every
  list, report and limit check then reads it from the database.
- Shared components: before writing UI, list_components (MCP). The library holds pickers, cards, rows and helpers other forms
  use; import one as  import { SitePicker } from "@lcs/components/SitePicker"  (it builds into the page like your own files). Build
  something a second form could use? Generalise it (props, not this form's types) and save_component it instead of keeping it in
  lib/. Drafts get a component's latest version; a published form keeps the version it was published with until republished.
- Days and times: <DatePicker> and <TimePicker> from @lcs/ui, never <Input type="date"|"time">: one look in every form, a sheet on phones,
  nothing filled in until picked. DatePicker min/max (max today: Today/Yesterday shortcuts); TimePicker after (an end time, with
  durations) and now (a Now button). Show a record with <DetailList><DetailRow label="When">…</DetailRow></DetailList>.
- Location: device.location() — with roster.sites() latitude/longitude and distanceMeters() to pick the nearest site.
- Editing: entries.update(id, data, { reason }) — every change is kept; show it with <EntryHistory entryId={id} />.
  Server code can check edits in beforeUpdate.
- Roster: roster.sites(), roster.residents(siteCode) (instant, offline), roster.resident(id) (full record and recent
  activity), roster.open(id). Server: ctx.roster.*, and ctx.roster.logActivity(tenantId) to reset a resident's review clock.
  ctx.roster.clientInfo(id): their client information (DOB/age, demographics, program, case lead, household…; SSN last four only), null when it's off or the person can't see it.
- Case management (server, read only, while it's on): ctx.caseload.residents({ sites, lead: "me" }) gives each resident with case
  lead, move-in, away, their open move-in checklist (label, dueOn, forms that do it) and last Contact Form; ctx.caseload.leads(),
  ctx.caseload.applicants() and ctx.caseload.signOffs() (entries waiting for this person's signature, with the entry page's link).
  For one client's dashboard: ctx.caseload.tenant(id) (that resident, with every checklist item: open, done, not needed) and
  ctx.caseload.timeline(id, { before, limit }) (their roster Timeline, a page at a time: forms filed, follow-ups, which sign-offs
  are open, moves, documents; client information only).
  Changes, as the person and audited: ctx.caseload.settleTask (tick an item off by hand) and ctx.caseload.assignLead (with
  unassigned() and leadChoices({ site }) to pick from). A published form with the slug "case-management" becomes the site's
  one Case Management item in the sidebar (Caseload's links land there).
  Open a basic form for a resident with app.openApp(\`/f/<slug>?tenant=<id>&back=/apps/<this slug>&backLabel=<title>\`): the resident
  (and site) are filled in, and after filing a button goes back.
- Calendar: calendar.events({ from, to }), categories(), create / update / remove with the person's own calendar rights
  (the preview won't write). Server: ctx.calendar.events / categories / create (e.g. from afterCreate).
- The form's own calendar events: form.json "calendar": { "ownEvents": true } lets server code use ctx.calendar.form
  (list / create / update / setPending / remove) for any site, whatever the person's calendar rights. create(event,
  { ref: entryId, pending: true }) puts a request on the calendar marked "Needs approval" (kept out of Outlook);
  setPending(id, false) confirms it and sends it to Outlook. Occurrences carry pending and source { slug, ref }. Nobody
  edits these on the calendar itself; its "Open in <form>" button opens /apps/<slug>?ref=<ref>, so the form's first page
  should read params.ref and show that record. In the preview they're simulated ("preview:" ids).
  A meeting for chosen people: create/update with { invitees: [{ email, name }], sendFrom: [hostUserId, …] } and
  siteIds [] — the invitees get an Outlook invite (teamsMeeting: true adds a Teams link), sent from the first sendFrom
  person who has signed in with Microsoft; nobody following a site gets it, and only Admins see it on the calendar.
  update(id, { invitees }) alone changes who's invited. list() gives each event's invitees, teamsJoinUrl and outlook
  status, so a page can show the join link.
- Approvals and other server-side changes: ctx.db.entries.update(id, data, { reason, ifUpdatedAt: entry.updatedAt })
  in an action that checks who's asking (ctx.user). It skips entries.edit and beforeUpdate, keeps history, and throws
  "CONFLICT…" if someone saved the entry meanwhile — read it again and retry once.
- Every site: ctx.roster.sites({ all: true }) (names and codes, to choose where something happens); ctx.url is the form's
  address for links in emails (\`\${ctx.url}/request?id=…\`).
- Entries in other forms: ctx.db.form("hot-foods").entries.create({ data, site, tenantId, override, sourceEntryId, label }) from
  server code (e.g. afterCreate) queues an entry that's saved through that form's own rules, as the person; that form's
  form.json must have "share": { "create": ["this-slug"] }. Files are copied over. ctx.jobs.list(entryId) shows how each
  went; ctx.jobs.retry(id, reason) sends a failed one again. ctx.db.form(slug).collections reads a sharing form's lists,
  and ctx.files.read(ref) gives one of this form's files as a data: URL.
- Staff: ctx.directory({ search, roles, site, ids }) lists active and pending staff (name, email, role, sites, pending) to choose approvers
  in a settings page (through an action) or to find a site's managers to email.
- Forms home: form.json "home": { "action": "home" }. That action runs as each person when the home screen loads and
  returns { attention: [{ title, detail, action, page, params, tone: "warn" | "info" }], tiles: [{ label, value, hint, page, action }] }.
  The form's counts are one card on Home with a button that opens the form: a tile's action names it ("Report an incident", default "Open").
  Keep it to a count or two, and pass fields to entries.find. Answers are kept: used as they are for a minute, then shown while
  the action runs again behind them; a form's first card appears when it's ready. It must only read. Return {} when there's nothing to show.
- Dashboards: @lcs/charts TrendChart, ColumnChart, DonutChart, RankedBars, HeatGrid, StatTile, DailyBars. Colors come
  from palette slots (slotColor 0-7, null = "Other"); give each thing the same slot everywhere.
- Reports: app.export({ format: "xlsx" | "pdf" | "csv", filename, title, stats, charts, sheets: [{ name, columns, rows }] }) makes
  the file on the server in the app's export style. charts (PDF): dailyBars, rankedBars, heatGrid — the screen's charts
  redrawn for paper, same colors. Print a page with charts as app.print(spec) (the same spec, no format): it prints that
  PDF, as the app's own reports do. Plain app.print() prints the page as the browser sees it (charts don't print well).
- A record as its paper form: app.export / app.print with documents: [{ title, org, intro, footer, blocks }] (PDF; sheets
  may be []). Blocks: section bars, rows of labelled boxes (fields, with signature images), check-box rows (choices, every
  option drawn, the chosen ones ticked) and notes. Use it when staff expect the PDF to look like the form they know.
  For a copy of an agency's own form (a DHS incident report, a DHS-31 notice), set style: "official" (black on white,
  Helvetica, touching bordered cells, logo + formNumber header, centred bold title) and use the layout blocks: text
  (runs of bold/italic/underlined text, an optional check box), pairs ("Label: value" lines), table (bordered, section
  rows, minRows of blank lines), signatures (lines with captions, an optional titled box), lines (ruled "Comments"),
  rule, space and pageBreak. Keep the agency's wording, order and blank "for agency use" parts as printed.
- Who recorded it: ctx.people(ids) in server code gives each person's name and avatarColor, so a "by staff member"
  chart can color each bar like their avatar (<Avatar color> and the chart row's color; null = #2c3453).
- Email: ctx.email.send({ to, subject, link? }) from server code (afterCreate, actions). LINK-ONLY: the email is the
  subject and a link to \`link\` (a page of this form, e.g. \`\${ctx.url}/request?id=…\`); no form contents, resident
  details or attachments are ever sent (html / text / attachments are ignored). Keep resident names out of subjects.
  Queued, Lantern addresses unless form.json "email" lists others, never from the draft. For a monthly report, email a
  link to the Reports page, where the reader exports it.
- Notifications: ctx.notify.send({ to?, roles?, sites?, title, body?, link? }) from server code tells staff something in
  the app (the bell), and emails it to whoever wants that by email: prefer it to email for anything meant for staff
  (an approval waiting, a request answered). to = addresses or user ids (an entry's createdById); roles narrowed by
  sites (codes or ids). title is the email subject, so no resident names; body is in-app only. In the draft only the
  person previewing is notified. People can turn one form's notifications off on their Profile.
- Notification routing: when WHO is told is the organisation's choice (a site's leadership, Main Office, the supervisor
  someone picked), don't hard-code it. Declare events in form.json "routing": { "events": [{ "id": "review.requested",
  "label": "Supervisor signature needed", "fields": [{ "id": "status", "label": "Status", "choices": [...] }],
  "people": [{ "id": "supervisor", "label": "The supervisor chosen" }] }], "defaults": [routes] } and fire one from server
  code: ctx.notify.route("review.requested", { entry, title, link, data: { status }, people: { supervisor: id } }).
  Admins then edit the routes (who, at which sites, for which values) in Admin → Notification routing or via the MCP
  (get_routing, save_route), with no code change. A route: { id, name, event, sites?: [codes], when?: { match, rules },
  to: [{ kind: "person", email, sites? } | { kind: "role", role, siteOnly? } | { kind: "field", field } |
  { kind: "submitter" }], email?: "always" | "prefs", subject? }. "entry.created" exists for every form and is routed
  automatically on save. Account holders get the app notification plus an email; other addresses get the email.
  The email (the Lantern layout) shows the route's whatToDo and, for Lantern addresses only, the values chosen in
  its fields: only values your event declares with "choices" can be chosen, plus _site, _date and _by. In the draft
  only the person previewing is told.
- Scheduled actions: form.json "schedule" runs an action once a New York day at "at" (daily, weekdays, or monthly on
  "day"), as nobody: ctx.user is null and args is { scheduled: true, day }. Check args.scheduled, read across everyone
  (ctx.db, ctx.directory), and email or notify. Only the published form runs them; a run missed while the server was down happens
  later that day. Test one with MCP run_action (also as nobody).
- Inbound hooks: form.json "inbound" names a server action for each hook. An Admin makes its address with MCP
  inbound_hook (do: "create"; shown once) and pastes it into the other system's webhook (e.g. a Gravity Forms
  Webhooks feed, all fields, JSON). Each POST runs the action as nobody with args { hook, body }; return
  { externalId, data, site?, tenantId?, occurredAt?, createdByName? } (or an array, or null / { ignore: "why" }).
  It's saved like import_code_entries: data as given, beforeCreate doesn't run, and the same externalId is never
  saved twice. Nobody is notified unless the hook has "notify": true — then each saved entry runs afterCreate (as
  nobody: ctx.user null) and the form's "entry.created" routes, as if filed here; afterCreate can tell an import by
  entry.data (it's what your action returned). inbound_hook do: "status" shows counts and the last error.
- Exporting entries takes one line: app.exportEntries({ from, to, sites, mine, search, voided, filters }) opens the app's
  Export dialog (CSV, Excel, PDF), starting from the filters the list page has picked. Wire it to the list page's Export
  button: <ExportControls entries={{ ... }} /> (@lcs/components/ExportControls) opens it straight away. Claude's
  export_entries makes the same files.
  form.json "export" decides what the dialog offers (all optional; left out: dates from the last 30 days, sites,
  "Only entries I filed", PDF / Excel / CSV and Print):
    { "title": "Export incidents", "note": "One page per report.", "formats": ["pdf", "xlsx"], "print": false,
      "dates": { "label": "Date of the incident", "default": "90d" } (or false: every date; default 7d|30d|90d|month|year|all),
      "sites": true, "mine": true, "search": true (a "Containing" box), "voided": true ("Include voided entries"),
      "filters": [ { "id": "priority", "label": "Priority", "field": "priority", "type": "multi",
                     "options": [{ "value": "1", "label": "P1" }, { "value": "2", "label": "P2" }], "default": [] },
                   { "id": "followUp", "label": "Needs follow-up", "field": "review.open", "type": "check" } ] }
  A filter reads the entry's saved data at "field" (a dot path; a number or true is matched as text, "1" / "true";
  an array there matches when any item does). type: "select" (one option or any), "multi" (any ticked), "check"
  (the field is true). At most 8 filters. The page passes its own picks as filters: { priority: ["1"], followUp: true }. Without "pdf" they flatten each entry's saved data (a column per
  key) and only people the form's entries.read lets read everyone's get everyone's — others get their own.
  form.json "pdf" makes them better: it names a server action run AS THE PERSON with args { ids } (at most 40 a call,
  in order; the platform calls it in batches). Return { documents: [...], title? }: one paper-form document per entry
  they may see, each with its entryId (the same documents app.print takes), skipping the rest. The PDF draws them, and
  Excel / CSV get a column per box. The platform passes on only ids, so this action is what keeps entries private —
  and people who can't read every entry can still export the ones the form shows them. Build the documents in lib/
  and call it from the page's Print button too.
- Other parts of the app: app.openApp("/calendar"), roster.open(id). Links to forms elsewhere go on the Forms catalog
  (MCP save_catalog_card). A code form that stands in for an outside form (a Form tab with an Open button, its
  entries copied in by an inbound hook) opens it with app.openLink(url), from a button's onClick. List the address
  in form.json "links": ["https://forms.example.org/the-form/"]; a link opens only when it starts with one of those.
- Tutorial: form.json "tutorial" walks someone through the form the first time they open it, one highlighted element
  at a time with the rest of the screen locked. Mark elements in the pages with data-tour="name" and point steps at
  them ({ "page": "record", "target": "name", "action": "next" | "click" | "fill" }); "tabs", "tab:<page id>" and "help"
  are the app's own. The build warns about a target no page has. tutorial.start() runs it from a page (a Help button);
  tutorial.next() moves a click step on from code. The full format, and how to write one: MCP get_tutorial_reference;
  set_tutorial edits just that key.
- Languages: form.json "languages": ["en", "es"] (its own first) and lang/es.json — { "Save": "Guardar", "Hello {name}":
  "Hola {name}" }. Write every word a page shows through t() from useLanguage(): t("Save"), t("Hello {name}", { name }).
  Missing words show as written. The site shows a language switch on the form and opens it in the person's Profile
  language; setLanguage(code) switches from the page; entries record the language. Store values, not the words shown
  ("late_rent", not "Late rent"), so entries read the same in any language. The build warns about a listed language
  with no file. MCP get_form_translation lists every t("…") text and what's missing; set_form_translation fills the
  file (a draft until published), so a translation never needs a code change. Put the form's title, each page's
  label and its tutorial's texts (step titles and bodies) in the file too: the site shows them in the form's language.
  A shared component's t() reads the same file, so add the words of the components the form uses.

## Phones, iPads and desktops
- Tailwind breakpoints (sm: md: lg: xl:) and portrait: / landscape: follow the DEVICE's window, not the
  frame, so markup copied from the app's own screens lays out the same. Also: phone: tablet: desktop:.
- useDevice() gives { kind: "phone" | "tablet" | "desktop", orientation, width, height, touch } live.
- A completely different screen per device: in form.json give the page
  "views": { "phone": "pages/record.phone.tsx", "tablet": "pages/record.ipad.tsx" } (others use "file").
- The app's sidebar: page option "nav": "auto" (folds on a portrait iPad, the default), "tablet" (folds on any
  tablet), "always", or "never".
- How wide a page gets on a desktop: page option "width": "tablet" (1024px centered, the default, so a page
  designed on an iPad looks the same), "narrow" (760px, one column of fields), "wide" (1240px, like the app's
  own screens) or "full" (the whole window, for a big dashboard or table). Phones and iPads always get the
  whole screen. The title and tabs stay one width for the whole form (its widest page's), so they don't move
  when someone switches tabs; a narrower page sits centered under them. With a "full" page they span the window.

## Patterns
- Guided steps on an iPad: set "fullHeight": true on the page and lay out with h-screen flex columns.
- Pages are transparent: they sit on the app's own background (bg-surface). Use bg-sidebar for side panels,
  as the app does.
- A dashboard is just a page: list entries with a date range (dates.today(), dates.addDays) and use @lcs/charts.
- Admin settings tab: a page limited to ["admin"] that reads/writes a collection; server code reads the same.
- Export: app.export({ format: "xlsx", title, sheets }) for Excel / PDF / CSV, or build text and app.download(name, text).
- Entry page: a hidden page ("hidden": true) reached with app.navigate("entry", { id }), showing the data, its photos,
  <EntryHistory>, and Edit / Void buttons for the people form.json allows.

## SDK (lcs-sdk.d.ts)
\`\`\`ts
${SDK_TYPES}
\`\`\`
`;
