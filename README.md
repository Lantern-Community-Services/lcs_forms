# Lantern Forms

The replacement for **forms.lanterncommunity.org** (WordPress + Gravity Forms). The forms have
outgrown what WordPress can do without a custom plugin for everything, so this is a custom site
built to be extended with LLM help.

**v1 is:**

- **Forms**, the home screen: the forms catalog, with search, per-person pins (synced across
  devices) and a category filter. The catalog starts empty. Forms are rebuilt here one at a time
  (form builder or code forms) and added to it as they're ready; a form that lives elsewhere is a
  card linking out. The desktop sidebar lists the same forms by category. (The old WordPress
  links the catalog used to start with are taken out once on startup:
  `retireLegacyCatalog` in `backend/src/services/formCatalog.ts`.)
- **Roster**, which replaces the **Tenant Updater** form. This is the Lantern Roster app
  (`LCS_TenentManagement`) carried over whole: roster, 48-hour review queue, attendance, activity
  log, exports, public API and the WordPress connector. It is one sidebar entry with tabs:
  Residents (`/roster`), Review, Attendance, Activity and Overview (`/roster/review`, …). The
  roster app's old paths (`/review`, `/dashboard`, `/attendance`, `/activity`) redirect to the tabs.
- **Hot Foods** (`/apps/hot-foods`), which replaces Gravity Forms form 21: a code form. See below.
- **Admin → Forms catalog**, where admins add, edit, hide, reorder and recategorize the links
  without a deploy. Editing a card opens a page, not a pop-up: a card for a form built here opens that
  form's editor on Settings (on a computer), where its card (title, line under it, search words, tag,
  visible) sits with its category and who can see it; any other card, and **Add form**, open the card's
  own page (`/admin/forms/card/<id>`, `/admin/forms/card/new`).
- **Calendar** (`/calendar`): events for every site or for chosen sites, with repeat rules. Admins
  add them; everyone sees the ones for their sites. See below.

The UI shell (sidebar, bottom tab bar, themes, sign-in, design tokens) comes from `lcs_invoices`
through the roster app, so all three apps look and behave the same. Invoices are not part of this
site.

### Moving a form off WordPress

New forms are built **in the app**, not in this codebase: the form builder (`/f/…`) for plain
fill-in forms, and **code forms** (`/apps/…`) for anything with its own screens, rules, photos,
dashboards or reports — in the in-app editor or by an AI over the MCP server. The site's code
only changes when the platform itself needs something new.

1. Build the form (Admin → Form builder, or Admin → Code forms, or the MCP tools) and publish it.
2. Put it on the Forms screen: the form editor's catalog setting, or MCP `add_to_catalog`. If it
   replaces a WordPress form, edit that card in **Admin → Forms catalog** instead and change its
   link to the new path (`/apps/incident-report`): the card, its favorites and search words stay.
3. A form that lives somewhere else (Microsoft Forms, a vendor's site, WordPress) is just a card
   with an `https://` link — **Admin → Forms catalog → Add**, or MCP `save_catalog_card`. It
   shows **↗** and opens in a new tab.

The Roster (`/roster`) was built into the codebase before code forms existed and sits beside Home
and Calendar in the navigation rather than in the catalog. `INTERNAL_NEEDS` in
`frontend/src/lib/formIcons.ts` locks a card for an app path that needs a permission.

**Keeping the forms you build:** the database is the real copy. Every form is also backed up to
GitHub automatically — see "Form backup" below.

### Form backup

Every form built in the app — form builder forms and code forms — is backed up to
[Lantern-Community-Services/lcs_forms_form_backup](https://github.com/Lantern-Community-Services/lcs_forms_form_backup)
(private), `backend/src/services/formBackup.ts`:

- **Shared by every site** (prod, Azure dev, local). Each form has one folder — `basic/<slug>/` or
  `code/<slug>/` (the folder is the project, so `app:push` works on it) — holding the newest draft and
  published version any site saved, plus who saved it. Site-specific things live under
  `sites/<site>/`: the Forms catalog, each form's status and published versions, a code form's
  settings collections, and `sync.json` (what that site last matched). **Not** in it:
  entries, uploaded photos, people, or any code-form collection other than the platform's own
  (`__routing`, `__schedule`, `access`, `sharing`) and those its `form.json` marks `"backup": true`
  (`"mealTypes": { "read": ["*"], "write": ["admin"], "backup": true }`). The site's name is
  `FORM_BACKUP_SITE`, else its host.
- **No residents' names, ever** (`services/rosterNames.ts`). A form whose fields, choices or code name
  someone on the roster can't be saved or published ("Use a Resident field instead"). One saved
  before that check shows **not backed up (residents' names)** on the bar, stays out of the backup,
  and its copy there is deleted if that names residents too. Old published versions and collections
  that name residents are left out on their own. Git history still holds anything pushed before
  this, so purge it from the repository's history when you find some.
- **Never older over newer:** a site saves a form only when its copy changed since it last matched the
  backup. When the backup moved on (another site saved a newer version) the form shows **Needs sync**
  on Admin → Form builder / Code forms; **Sync** brings it in (replaces the draft, publishes the
  backup's live version if it differs) and **Sync all** does every such form. A form changed on both
  sides shows **Differs from backup**: pick **Use the backup's** or **Keep this site's**. Forms only in
  the backup can be added here or removed from it. **Sync all** brings in everything that differs (the backup's newest wins).
  The shared component library travels too (`components/<name>/`): syncing a code form first brings in
  the components it imports, and a version that doesn't build here changes nothing. These buttons queue a job and come straight back
  (the jobs run one at a time in the background), so several can be clicked in a row. MCP: `form_backup` with `sync` / `keep` / `remove`.
- **When:** the server checks every 10 minutes and commits only what changed, with the forms in the
  commit message. **Back up now** on the same bar, which shows the last backup or the last error.
- **Setup:** `FORM_BACKUP_REPO` (in `.env`) and `FORM_BACKUP_TOKEN` in `.env.local` — a fine-grained
  GitHub token with **Contents: read and write** on that one repository. On a server, set both as
  app settings. No git is needed on the server; it uses the GitHub API.
- **From a computer instead** (your own git login): clone the repo, then
  `npm run forms -- backup --dir <clone> --push`.
- **Restore:** `npm run forms -- backup:restore <clone> [slug ...] [--publish] [--site <site>]` creates
  missing forms and replaces the drafts of existing ones; `--publish` also publishes the backed-up live
  version. A code form's settings come back (from `--site`) only into a form that has none. Put restored
  forms back on the Forms screen from their editor (`sites/<site>/catalog.json` says where they were).

---

## Hot Foods

Replaces the WordPress **Hot Foods Form** (Gravity Forms form 21). It is a **code form**
(`/apps/hot-foods`), built with the AI form builder (MCP) and kept in the database like any other
form — edit it in **Admin → Code forms**; its source is backed up with the rest (see "Form backup").
It replaced a version that was built into this codebase (`/forms/hot-foods`, its own tables and
Admin → Hot Foods), which was removed with its data on 2026-10-07.

| Tab | Who | What |
|---|---|---|
| **Record** | Admin, Site Manager, Site Staff | Meal → Resident → Sign, then Saved with Next resident and Undo. The meal is picked once per shift; most frequent residents first. Works offline: entries queue on the device and upload behind the scenes. |
| **Entries** | Main Office, Site Manager | Filter by sites, dates, status and search; Print, and Export (CSV, Excel, PDF) of everything the filters match. Each entry opens with its signature, Print, and **Void** (Admin). |
| **Reports** | same as Entries | Meals served, residents, meals per day (with a table), by site, by meal type, a weekday × hour grid and entries by staff member. Print, or export as a PDF report (charts drawn in) or an Excel workbook (one sheet per breakdown). |
| **Settings** | Admin | Meals per day (supportive, shelter), the shelter cooldown, and the meal types with their report colors. |

- **Daily limit, per meal type.** At supportive housing 1 meal of each type a day; at a shelter 3,
  with a 60-minute cooldown between two of the same type. Going over is allowed with a reason, kept
  on the entry and counted in Reports. The rule is one file (`lib/rules.ts` in the form) used by the
  Record page and the server's `beforeCreate`, which has the final word. A site's type is set in
  Admin → Sites.
- **Over-limit entries** today show on the Forms home under "Needs your attention" for the roles that
  read entries (the form's `home` action).
- **Meal types** live in the form's `mealTypes` collection, seeded with the WordPress set on first
  use. Hidden, never deleted; entries keep the name and color they were recorded with. The pictures
  still point at the WordPress media library.
- **Site from location**, as before: the site you're standing at, never overriding one picked by hand.
- **The roster hears about it**: each entry is logged as activity on the resident.
- **Print and the PDF report draw the charts** on the server (app.print / app.export with `charts`),
  in the same colors as the screen; "Entries by staff member" wears each person's avatar color
  (`ctx.people`). Not carried over: a per-entry PDF receipt with the signature (the entry page prints
  from the browser). The ~18,600 historical WordPress entries were never imported.

---

## Form builder

Admins build forms inside the app, so a new form no longer needs WordPress or a plugin. Everything
lives under **Admin → Form builder** (`/admin/builder`); only the Admin role (`forms.manage`) can
create or change forms.

**A form is one JSON document** (the `lcs-form` format). The builder, the Code tab, export files,
the CLI and the AI form builder all read and write exactly that document, and every path into the
database goes through the same checks (`backend/src/forms/schema.ts` for the shape, `lintForm` in
the engine for the meaning: duplicate ids, rules pointing at missing fields, bad formulas).

| | |
|---|---|
| **Field types** | Single line, paragraph, number, email, phone, website, date, time, hidden · dropdown, multi-select, multiple choice, checkboxes, consent, likert/matrix · name, address, file upload, signature, rating, slider, repeater, calculation · **site** and **resident** (Lantern roster lookups; a resident logs roster activity) · section, content block, page break · **custom code** |
| **Logic** | Show/hide rules on any field, section or page (all/any, 12 operators), rules on notifications, multi-page forms with a progress bar |
| **Calculations** | A small expression language (`{qty} * {price}`, `if()`, `sum()`, `round()`, `age()`, `days_between()`…). Parsed, never `eval`'d, and recomputed on the server, so a submitted total can't be forged |
| **Merge tags** | `{field_id}`, `{all_fields}`, `{user:name}`, `{entry:url}`, `{date:today}`… in defaults, content, confirmations and notifications |
| **Custom code** | A Custom code field holds your own HTML/CSS/JS, run in a sandboxed iframe (no access to the app, cookies or network). It talks to the form through `lcs.setValue()`, `lcs.values`, `lcs.onChange()`, `lcs.setValid()`. The form's own CSS goes in Settings → Custom CSS, scoped to that form |
| **Settings** | Who can fill it in (anyone signed in, some roles, **public** at `/p/<slug>` with a spam trap and rate limit, or **anyone with a share link**: see Forms shared by link), who can read entries, ask-for-a-site (entries limited to that site's staff), total and per-person limits, open/close dates, confirmation message or redirect, email and webhook notifications, drafts kept on the device |
| **Versions** | The builder edits a draft; **Publish** makes it live as a numbered version. Each entry keeps the version it was filled against, and old versions can be viewed or restored. Two admins (or an admin and an AI) can't overwrite each other: saves carry a revision number |
| **Entries** | `/f/<slug>/entries`: search, dates, starred, voided; CSV and Excel export; each entry has notes (notifications write their outcome there), star, print, void with a reason, and admin edit (logged) or delete |
| **Forms screen** | Settings → Forms screen lists the form under a category (card, sidebar, favourites), following its access setting |

The engine (`backend/src/forms/engine.ts`) runs on both sides. `frontend/src/lib/formEngine.ts` is
a generated copy: edit the backend file, then `npm run sync:engine` (backend); `npm run
check:engine` fails if they differ.

### Import and export

- **Export** one or several forms (the list's checkboxes, or a row's menu) as a `.lcsform.json`
  bundle, optionally with their entries.
- **Import** a Lantern form or bundle, or a **Gravity Forms export** (Forms → Import/Export → Export
  Forms). GF field numbers become readable ids and every reference is rewritten: conditional logic,
  merge tags, calculation formulas, notifications (routing rules become one rule-based notification
  per recipient), limits and schedules. Lantern's own GF add-on fields become Site and Resident
  fields. Anything with no equivalent is listed as a warning, never dropped silently. Tested against
  eight live forms (up to 110 fields); all converted.

### Forms as code

Keep forms in the repo as JSON (`forms/*.json`) and push them:

```
npm run forms -- push ../forms/intake.json --publish --note "first version"
npm run forms -- pull intake            # writes ../forms/intake.json
npm run forms -- validate ../forms/intake.json
npm run forms -- import gravityforms-export.json
npm run forms -- export intake --entries > intake.lcsform.json
```

Add `"$schema": "http://localhost:4200/api/builder/json-schema"` to a file for autocomplete and
checking in VS Code. The builder's **Code** tab edits the same document live.

### AI form builder (MCP)

`/api/mcp` is an MCP server (Streamable HTTP, stateless) so Claude or any MCP client can build
forms. **Admin → AI form builder** makes the API key (scope `forms:build`; add `entries:read` /
`entries:write` to let it read or submit entries) and shows the Claude Code, Claude Desktop and VS
Code setup. Tools: `get_reference` (the full format guide), `create_form`, `patch_form`
(add/update/move/remove fields and settings in one atomic call), `update_form`, `validate_form`,
`publish_form`, `import_forms`, `export_forms`, `list_entries`, `submit_entry` and more
(`backend/src/forms/mcp.ts`). The assistant acts as its key, and its changes are drafts until
someone publishes. With `notifications:send` it can also notify people (`send_notification`;
`notification_reference` explains how forms send their own, see Notifications). Forms' guided tutorials
have their own tools (`get_tutorial_reference`, `get_tutorial`, `set_tutorial`, `tutorial_progress`; see
Tutorials).

### Connecting Claude (everyone, no key)

Anyone with an account can connect their own Claude to the same `/api/mcp` address and ask it about
the site: counts, summaries and reports. There's no key. The site is its own small OAuth 2.1 server
(`backend/src/oauth/`), and the flow works like this:

1. Claude registers itself.
2. Claude sends the person to **/connect/claude**.
3. They sign in with Microsoft as usual and choose **Allow**.
4. Claude gets tokens that read the site **as that person, read only**.

The tools are in `backend/src/ops/person.ts`. Each one runs the route the site's own screens use, so
the person's role, sites, each form's entry roles and site limits apply exactly as on screen. Tokens
last an hour and refresh for 30 days. Only their hashes are stored. They open `/api/mcp` and
nothing else, and they stop working when the person is deactivated or disconnects.

People see and disconnect their connections on **Profile**. Admins see everyone's under **Admin → API
keys**. Connecting and disconnecting are audited.

- **Set up once in Claude (Team/Enterprise):** an org owner goes to Admin settings → Connectors → Add
  custom connector, names it "Lantern Forms", and sets the URL to `<site>/api/mcp`. No client ID or
  secret is needed. Staff then see Lantern Forms under Settings → Connectors → Connect.
- **Claude Code:** `claude mcp add --transport http lantern <site>/api/mcp`. It opens the browser to
  sign in.
- **Redirects:** codes only go back to `OAUTH_REDIRECT_URIS`. The default is claude.ai, claude.com and
  any localhost address, for Claude Desktop and Claude Code. Any other client's registration is refused.
- Anthropic's servers call the site from the internet. If App Service ever gets IP restrictions,
  allow Anthropic's published outbound ranges.

### The rest of the site over MCP and `/api/v1` (delegated keys)

Every operation in `backend/src/ops/` is both an MCP tool and a REST route under `/api/v1`, with the
same name, input and checks (`whoami` / `GET /api/v1/me` lists what a key can do right now). GET
takes its input from the query string, the others from a JSON body.

The original scopes act as the key itself on `/api/v1`. Over **MCP** (Claude) a key always stands for
the admin who made it: if they're deactivated or no longer an admin (`integrations.manage`) the key opens
nothing there, and code forms' server actions and test entries (`run_action`, `test_entry`) run as them,
at their sites (the key's site, if it has one) — never every site. The **delegated** scopes act on behalf of the admin who
made the key, and never with more than that person can do in the site *now*: permissions are the
creator's current permissions ∩ what the scope grants, sites are the creator's sites ∩ the key's
site. Deactivate or demote the creator and their keys lose it on the next call. Each operation runs
the site's own route handler in-process (`ops/callRoute.ts`), so permission and site checks,
optimistic locks, audit events and webhooks are exactly the screen's. Audit rows name the creator
and the key: `Ada Example (API key: Power Automate)`.

| Scope | Creator needs | Operations |
|---|---|---|
| `roster:read` | roster.view | `list_residents`, `get_resident`, `resident_review_queue`, `roster_dashboard`, `list_attendance`, `get_attendance` |
| `roster:write` | roster.edit | `add_resident`, `update_resident` (needs the `version` it read), `keep_resident`, `send_resident_to_review`, `take_attendance` |
| `roster:archive` | roster.archive / roster.restore | `archive_resident`\*, `restore_resident`, `send_site_to_review`\* |
| `roster:import` | sites.manage | `import_residents` (dry run unless `commit`\*) |
| `audit:read` | roster.view (audit.view for non-roster events) | `list_audit` |
| `sites:manage` | sites.manage, or sites.manageRules for `set_site_rules` | `list_sites`, `create_site`, `update_site` (\* to deactivate or recode), `set_site_rules` |
| `people:manage` | users.manage / users.manageSite | `list_people`, `list_roles`, `invite_person`, `update_person` (\* for role, status, sites) |
| `calendar:read` | an active account | `list_calendar_categories`, `list_calendar_events`, `get_calendar_event` |
| `calendar:write` | calendar.manage / calendar.edit | create / update / `delete_calendar_event`\*, `restore_calendar_occurrence`, create / update / `delete_calendar_category`\* |
| `settings:manage` | settings.manage | `get_settings`, `update_settings` (\* for sign-in access) |
| `entries:manage` | entries.void; forms.manage to edit, restore or delete | `void_entry`\*, `restore_entry`, `update_entry`\*, `add_entry_note`, `delete_entry`\*, `void_code_entry`\*, `restore_code_entry` |
| `entries:read` | entries.view | `code_entry_history` (plus the key-only `list_entries`, `get_entry`) |
| `devlog:read` | devlog.view | `devlog_summary`, `devlog_events` |

\* needs `confirm: true` (MCP) / `"confirm": true` or `?confirm=true` (REST): the tool refuses
without it, so an assistant has to check with its person first. Operations whose route doesn't
write an audit event (entry void / restore / edit / delete) write one here (`entries.*`).

A key limited to one site gets only the site-bounded half of a scope (users.manageSite,
sites.manageRules, calendar.edit) and can't use the org-wide ones
(`settings:manage`, `roster:import`, `devlog:read`). Never through a key: making, changing or
removing Admins (admins.manage is never delegated), API keys, webhooks, and anyone's own
notifications. Keys made before this have no recorded creator for the delegated scopes: make a new
one. `npm run smoke:ops` checks the rules; `npm run smoke:ops -- --e2e` drives a real server
against a throwaway database (one with "smoke" in its name).

Also new for `forms:build` / `apps:build`: `get_version`, `form_backup`, `reorder_catalog`,
`delete_catalog_category`\*, `duplicate_code_form`, `get_code_version`, `restore_code_version`,
`export_code_form`, `import_code_form`; and `list_forms`, `get_form`, `list_entries`, `get_entry` and
`submit_entry` now answer on `/api/v1/forms/…` too.

### Email

Notifications send through Microsoft Graph as the mailbox in `MAIL_FROM`, which needs the
**Mail.Send** application permission on the Entra app (ideally fenced to that mailbox with an
Exchange application access policy). Until it's set, each email is noted on the entry as "not
sent"; webhooks work regardless.

**Every email uses one Lantern layout** (`services/emailTemplate.ts`), modelled on the Power
Automate emails: a navy band ("Lantern Community Services" and the form), a heading, **What to do**,
the chosen answers, and a button into the site. Nothing is ever attached.

- **What to do:** a line on each route, builder rule or summary report saying what's expected
  ("Review and sign within 24 hours").
- **Chosen answers, Lantern addresses only.** A route, rule or report can tick which answers go in
  its email (`emailableFields` in `services/routing.ts`): where, when and by whom, and a basic form's
  fields of the types in `EMAIL_FIELD_TYPES`. Residents, names, phone, email and address fields,
  signatures, files and paragraphs can't be ticked; on a code form only values with a fixed list of
  choices can. The answers go only to addresses at `SSO_ALLOWED_DOMAINS` (`isInternalAddress`);
  anyone else gets the same email without them.
- **Subjects** keep the form, site, person and date merge tags (`{form:title}`, `{site:name}`…) and
  drop any answer tags; a body saved on an older form is ignored.
- **Weekly summary reports** (`services/emailReports.ts`): per form, a day and hour (New York), the
  same recipients a route can have, one report for every site or one per site, a count and a table of
  the chosen answers (Lantern addresses only), like the weekly Unit Inspection report. Set them under
  a form's Notifications; `startEmailReports` sends each once a week.
- **Every send is logged** (`EmailLog`: who, subject, kind, sent/failed/skipped, whether it carried
  answers; never the body), shown under a form's Notifications as "Emails sent", and every form's
  together under **Admin → Notifications → Sent emails** (filter by kind, status and address).
- **Email templates** (`services/emailTemplates.ts`, table `EmailTemplate`): the organization's
  wording, in **Admin → Notifications → Templates**. A template has a subject, heading, a line under
  it, What to do, the built-in details it always shows (site, submitted, submitted by, follow-up), a
  button and "always urgent", with tags filled in when it's sent (`{title}` `{form}` `{site}`
  `{at_site}` `{for_site}` `{event}` `{date}`; a report template has `{report}` `{site}` `{count}`
  `{date}`). Anything else in braces is refused, so no answer or name can get into a subject. Each route
  and weekly report has a **Wording** choice: a template, or its own subject and What to do; new routes
  start on **New entry** and new reports on **Weekly report**, and existing ones keep their own wording
  until someone picks a template. The route still chooses who, when, which answers and whether it's
  urgent. Changing a template changes every email that uses it; each template lists where it's used.
  - **Presets** ship with the site and are made the first time templates are read: New entry, Urgent,
    Request to act on, Follow-up done, Reminder (the last two word the follow-up emails) and Weekly
    report. A preset can be changed and put back (**Back to preset**) or hidden, never deleted; the two
    that new routes and reports start on can't be hidden. A hidden template isn't offered for new routes,
    and whatever uses it keeps working. A template nothing uses can be deleted.
  - **Only Super Admins** make, change, copy, hide, reset or delete templates (permission
    `email.templates`, given with Super Admin like `people.records`). Admins see them, preview them and
    pick them on their forms.
  - **MCP** (delegated scope `email:manage`, acting as the admin who made the key): `list_email_templates`,
    `get_email_template`, `preview_email_template` (made-up values, or a form's latest entry),
    `save_email_template`, `copy_email_template`, `reset_email_template`, `set_email_template_hidden`,
    `delete_email_template`, `list_all_sent_emails`. Only a Super Admin's key can change templates.
    `save_route` and `save_email_report` take `template` (a key); `get_email_settings` lists them.
    `get_email_look` and `set_email_look` read and change the look.
- **System emails** (Admin → Notifications → System emails): the emails the site sends by itself are
  templates too (kind `system`), each with its own tags: someone asking for access on their first sign-in
  (`{person}` `{email}` `{position}`), being let in, access changed and more sites approved
  (`{by}` `{role}` `{a_role}` `{where}`, plus `{sites}`), an entry a form couldn't save (`{source}`
  `{target}`), the daily summary (`{count}` `{notifications}` `{unread}`), and the follow-up "done" and
  reminder emails (`{form}` `{site}` `{at_site}` `{for_site}` `{date}`). They're always sent: Super
  Admins change their wording and put it back, and can't make, copy, hide or delete them. If one can't be
  read the site falls back to its built-in wording (`systemEmail` in `services/emailTemplates.ts`). A
  preset nobody has changed follows the site's wording for it when that changes in a release.
- **Look** (Admin → Notifications → Look, `services/emailLook.ts`, setting `emailLook`): the name in the
  band, an optional https logo, the band, stripe and button colors and the footer line, for every email.
  The band and button carry white text, so a color under 4.5:1 contrast is refused. Super Admins change
  it; it's kept in memory (a minute at most out of date on another server). The sender's name and
  address are the `MAIL_FROM` mailbox's own in Microsoft 365, not set here.
- **MCP** (`forms:build`): `get_email_settings`, `preview_email`, `save_email_report`,
  `remove_email_report`, `send_email_report` (with `dryRun`), `list_sent_emails`; a route's
  `whatToDo` and `fields` go through `save_route`.

Code forms' `ctx.email.send` uses the same layout with a link only (below).

### Forms shared by link

For forms people outside Lantern fill in, like LCS Art Submissions, without another service
(`backend/src/services/shareLinks.ts`, `routes/share.ts`, table `FormShareLink`). In the form's Settings,
**Who can fill it in → Anyone with a share link** (access mode `link`). The form then has no open address:
signed out, it opens only through a live share link; staff fill it in signed in as usual.

- **Every employee who can open the form has their own link and QR code**: on the form, **Share it** opens
  `/f/<slug>/share`. The QR code (the `qrcode` package, drawn in the browser) has the Lantern mark in the
  middle, at the highest error correction (it reads with the middle 22% covered), and downloads as a PNG.
  The link is `/s/<token>`: 24 random characters, so it can't be guessed, and the lookup is rate-limited.
- **Refresh** makes a new link and QR code and turns the old ones off at once. **Turn it off** stops it.
  A link expires: 90 days by default; its owner picks 7 days to a year or a date, up to the form's longest
  (365 by default; no limit allows "no end date"). A link also stops when its owner can no longer open the
  form (left Lantern, lost access), when sharing is switched off, or when the form stops being shared by link.
  Anyone opening a link that doesn't work is told just that, and to ask whoever shared it.
- **Entries through a link** record whose it is (`FormEntry.shareLinkId`, `sharedById`, `sharedByName`,
  source `share`; signed out they're by "Visitor (shared by …)"). Their owner sees them in the form's
  entries, whatever Who sees entries says, and a route can tell **Whoever shared the link** (recipient
  `{ kind: "sharer" }`). Uploads (e.g. artwork, 10 MB at most) and the offline queue go through the same link.
- **Admins** set, in the form's Settings (saved straight away): whether employees can share it, how long a
  new link lasts and the longest, and see **Everyone's links** (who, when, until, entries, last used),
  any of which they can turn off. **Admin → Share links** (`/admin/share-links`) has every form shared by
  link in one place, with the same settings and links, and each form's **My link and QR code** for the
  Admin's own; so does the form's Settings. Forms shared by link can't use Site or Resident fields, like public forms.
- Making, refreshing and turning off links, and changing sharing, go in the audit log. Deleting a form
  deletes its links.
- **Code forms** are shared by link from their form.json: `"shareLink": { "page": "report", "actions": ["bootstrap"] }`.
  The form gets a **Share link** button (`/f/<slug>/share`, the same page and QR code), and `/s/<token>` opens
  only that page, with the Lantern logo and nothing else of the app (`routes/appShare.ts`, `/api/s/<token>/…`).
  The person filling it in is a **guest** (`ctx.user.guest`): no id or email, no permissions, and the sites of
  whoever shared the link. They can add one entry at a time and its photos, and call only the listed actions;
  they can't read an entry, a file, a collection or the roster back, and can't pick a resident (only type a
  name). Their entries record whose link they came through. The incident report forms use it so security
  guards without an account can file.

### Who sees entries

Each form (both kinds) sets who sees its entries, in its editor under Settings → **Who sees entries**
(`entryReach` in `services/staffGroups.ts`, saved straight away):

- **Everyone who can open the form sees** only their own entries (the default for new forms), their
  sites' entries (and their own), or every entry. People at some sites only ever see those sites'.
- **These people see every entry:** groups, positions, named people and roles. Admins always do.
- **People the form notifies** (a route, a rule, a follow-up) can open the entries they're told about,
  so the links in its emails work; it can be turned off.
- Only people who see every entry can export or void entries; on code forms, editing or voiding
  someone else's entry needs it too.
- A form saved before this setting keeps its old readers (`entriesRoles`, or form.json `entries.read`)
  until it's reviewed: the Forms catalog lists those forms with a **Review** link. Imports and copies
  keep the readers they came with.
- **MCP:** `get_entry_access`, `set_entry_access`, `list_entry_access`.

**IT sees everything.** Members of the groups in the `seeEverythingGroups` setting (the **IT** group by
default) see every form and every entry, like Admins, whatever each form says (`seesEverything` in
`services/staffGroups.ts`). It's shown at the top of Admin → Groups; only Super Admins change it.

### A person's records (Super Admins)

People & roles → a person → **Records** (`/admin/people/:id/records`, `services/personRecords.ts`,
permission `people.records`, which only Super Admins hold): every entry they filed (by form, with
links), follow-ups they did and the ones waiting on them, their notifications, the emails sent to
them, their audit-log activity, and each form they can open with how much of its entries they see.
Read only. A Super Admin's API key with `people:manage` can read it too (MCP `get_person_records`).

### Follow-ups

A builder form can keep each new entry **open** until the people it's for mark it **done**
(`services/followUp.ts`, set under the form's Notifications → Follow-up):

- **Who does it:** the same recipient kinds as a route (people, roles, groups, positions). They and
  Admins see **Mark as done** on the entry, with a note of what they did; done ones can be opened again.
- **When it's done** whoever filed it is told (in the app and by email, the note only to a Lantern
  address), and the entry's notes record it.
- **Reminders:** after a set number of days, then every as many, up to a limit, to the people it's
  for, until it's done (`startFollowUpReminders`, every 15 minutes).
- Entries can be filtered by follow-up (open or done); summary reports can show it as a column and
  count the open ones. Applies to entries saved after it's turned on; code forms run their own steps.
- **MCP:** `get_follow_up`, `set_follow_up`, `list_follow_ups`, `mark_follow_up`.

## Code forms

When a form needs more than fields and rules (custom screens, server-side logic, offline recording,
dashboards), build it as a **code form**: a small project of its own, like working in this codebase
but scoped to one form. **Admin → Code forms** (`/admin/apps`), for Admins only
(`apps.develop`; the Developer role was retired on 2026-11-19). A code form opens at `/apps/<slug>` with one tab per page.

```
form.json          title, icon, pages (tabs) and who sees each, who reads / voids entries, collections
pages/*.tsx        React pages. Import react, @lcs/sdk, @lcs/ui, @lcs/charts, lucide-react, and your own files
server/index.ts    export default defineServer({ beforeCreate, afterCreate, actions })
lib/…  styles.css  anything else; Tailwind classes with the app's tokens work everywhere
```

- **Pages run sandboxed.** Each page runs in an iframe with an opaque origin and no network access,
  so a bug or a bad AI edit can't touch the rest of the site or anyone's session. The page talks to the
  host through `@lcs/sdk` (`frontend/app-runtime/sdk.ts` ↔ `frontend/src/apps/AppFrame.tsx`), and the
  host makes every request as the signed-in person with the normal permission checks. The UI kit is
  the app's own components, so a code form looks exactly like the rest of the site and follows dark
  mode and themes.
- **Server code runs in a sandbox too.** Each call gets a fresh QuickJS interpreter in a worker
  thread (`backend/src/apps/sandbox.ts`): no Node, files or network, a 3-second limit and 64 MB.
  `ctx.db` (the form's entries and collections), `ctx.roster` and `ctx.time` are the only way out.
  Cross-form reads have to be listed in `form.json` "reads" and still require the person to be allowed
  to read that form.
- **Data:** entries (free-form JSON plus site, resident, when, who; void and undo built in) and
  **collections** (the form's own lists and settings). `beforeCreate` can refuse an entry, ask for an
  override reason, or rewrite it. **Offline:** `entries.create(entry, { offline: true })` queues on the
  device (`frontend/src/apps/queue.ts`) and uploads in the background.
- **Building:** the in-app editor has a file tree, a code editor, a live preview of the draft, a
  console (page and server logs), problems with file:line, versions, and the SDK reference. Drafts
  can be previewed; entries made in preview are marked `preview` and hidden from the live form.
  Publish makes a version; each version is kept and can be restored.
- **From your own editor:** `npm run forms -- app:pull <slug>` writes the project plus
  `lcs-sdk.d.ts` and a `tsconfig.json`, so VS Code and `tsc` type-check it; `app:build <dir>` compiles
  locally; `app:push <dir> [--publish]` sends it back.
- **With AI:** the MCP server has code tools (scope `apps:build`): `get_code_reference`,
  `create_code_form`, `list_files`, `read_files`, `write_files`, `edit_file` (each returns the build
  result), `run_action`, `test_entry`, `publish_code_form`, `list_code_entries`, `get_entry_file`
  (entries:read), `import_code_entries` (entries:manage, Admin keys only: migrates old-system
  entries into a live code form as given, without its rules or notifications; idempotent by
  `externalId`), `inbound_hook` (Admin keys only: an address another system — e.g. a Gravity Forms
  Webhooks feed — POSTs to; the form's form.json "inbound" action converts each post, saved like
  `import_code_entries`, or with `"notify": true` also run through the form's `afterCreate` and routing), collection read/write — and catalog tools (scope `forms:build`): `list_catalog`,
  `add_to_catalog`, `save_catalog_card` (links to forms elsewhere), `delete_catalog_card`,
  `save_catalog_category`.
- **Import / export:** a code form exports as one `.lcsapp.json` (code, optionally with its data).
- **Photos and files:** `<PhotoInput>` / `device.takePhoto()` open the camera in the app itself (the
  sandboxed frame has no camera), with a live preview and "Choose a photo". Photos are shrunk to
  1600px JPEG and stored as a `FormFile` (bytes in Blob Storage, see "Uploaded files"); any `{ fileId }` in an entry's data is attached when it saves.
  Offline, photos wait on the device and upload ahead of their entry (`frontend/src/apps/queue.ts`).
  `form.json` `"files"` sets size and types.
- **Editing entries:** `entries.update` for `form.json` `entries.edit` roles (default admins
  only) or the maker within `editOwnMinutes`; server `beforeUpdate` can refuse; every change,
  void and restore is kept (`<EntryHistory>`).
- **The rest of the site:** `calendar.*` (read, and write with the person's own calendar rights),
  `roster.resident()` and `ctx.roster.logActivity()`, and `form.json` `"home"` — a server action whose
  attention items and stat tiles appear on the Forms home (`backend/src/apps/home.ts`).
- **Approvals and the form's own calendar events** (for workflows like event requests):
  - `ctx.db.entries.update(id, data, { reason, ifUpdatedAt })` lets server code change its own entries
    (e.g. record an approval after checking `ctx.user`). It skips `entries.edit` and `beforeUpdate`, keeps
    history, and refuses with `CONFLICT…` if the entry was saved since it was read.
  - `form.json` `"calendar": { "ownEvents": true }` turns on `ctx.calendar.form`. Server code can then
    add, change and remove the form's own events for any site, without the person's calendar rights,
    but never for every site.
  - `pending: true` shows an event on the calendar striped and outlined, marked "Needs approval", and
    keeps it out of Outlook (`syncEvent` gives it no recipients, which also takes back anything already
    sent).
  - The calendar shows these events read-only, with "Open in <form>" linking to `/apps/<slug>?ref=<ref>`.
    `CalendarEvent.sourceFormId`, `sourceRef` and `pending` record the owner, its reference and the
    approval state.
  - In the draft, these calls are simulated (`preview:` ids).
  - `ctx.directory({ search, roles, site })` lists active staff (name, email, role, sites), for choosing
    approvers.
  - `ctx.roster.sites({ all: true })` lists every active site, not just the person's own, and `ctx.url`
    is the form's address, for links in emails.
  - `form.json` `"share": { "forms": ["other-slug"] }` lets another code form's server code read this
    form's entries whoever is using it (that form lists this one in `"reads"` and decides what to show).
    Event Requests and Encounter Events share with each other.
- **Bundling and schedules** (`backend/src/apps/jobs.ts`, `schedule.ts`):
  - `ctx.db.form(slug).entries.create(...)` queues an entry in another code form that accepts this one
    (`"share": { "create": [...] }`). A worker saves it through that form's own rules, as the person who
    caused it (`currentUserById`), copying files over. Jobs are kept in `FormJob`; see them with `ctx.jobs.list`
    and resend one with `ctx.jobs.retry`. Doing it after the call keeps one sandbox from waiting on another.
  - `ctx.db.form(slug).collections` reads a sharing form's lists, and `ctx.files.read` returns a form's own file
    as a data: URL.
  - `form.json` `"schedule"` runs actions once a New York day: daily, on weekdays, or monthly. They run as nobody,
    with args `{ scheduled: true, day }`. `SCHEDULE_DISABLED=true` turns the timer off.
  - The first forms built this way are **Event Requests** (`/apps/events`) and **Encounter Events**
    (`/apps/encounters`, which records attendance against approved events), built through MCP on
    2026-10-07.
- **Dashboards and reports:** `TrendChart`, `ColumnChart`, `DonutChart` beside the original charts (`DailyBars`, `RankedBars`, `HeatGrid`, `StatTile`);
  `app.export()` makes Excel / PDF / CSV on the server (`backend/src/apps/exports.ts`), audited.
- **Email:** `ctx.email.send({ to, subject, link })` from server code, queued through the Graph mailbox
  (see Email above), to Lantern addresses unless `form.json` `"email"` lists others. **Link-only:** the
  email is the subject and a link to `link` (a page of the form, e.g. `${ctx.url}/request?id=…`).
  `html`, `text` and `attachments` are accepted for old code but not sent; the result lists them in
  `dropped`. A monthly report is a link to the Reports page, where the reader exports it.
- **Notifications:** `ctx.notify.send({ to?, roles?, sites?, title, body?, link? })` tells staff something
  under the bell, and emails it to whoever wants that kind by email (see Notifications). Prefer it to
  `ctx.email` for anything meant for staff. In the draft only the person previewing gets it. When
  *who* is told is the organisation's choice, fire a routing event instead:
  `ctx.notify.route("review.requested", { entry, title, link, data, people })`, and let Admin →
  Notification routing decide (see Notification routing).
- **Phones, iPads, desktops:** inside a page, Tailwind's `sm:` `md:` `lg:` `xl:` and `portrait:` /
  `landscape:` follow the device's window (not the frame), so markup from the app's own screens lays
  out the same; `phone:` `tablet:` `desktop:` variants and `useDevice()` are there for device-specific
  touches, and a page can have a separate file per device (`"views": { "tablet": "pages/record.ipad.tsx" }`
  in form.json). Pages are transparent, so they sit on the app's own background.
- **Sidebar:** a page's `"nav"` in form.json decides how the app's sidebar behaves while it's open —
  `auto` (folds to icons on a portrait iPad, like every form), `tablet` (folds on any tablet), `always`,
  `never`. Built forms (`/f/…`) and code forms fold like the built-in forms by default.

### Claude Design

- **Design kit** (Admin → Code forms → *Design kit*, or Admin → AI form builder): one HTML file with
  the app's real components, charts, colors and type in light and dark, plus the design brief. Add it
  to Claude Design as the design system to design with.
- **Design handoff** (a code form's editor → *Export for Claude Design*): one HTML file with every page
  of that form, clickable, on phone / iPad portrait / iPad landscape / desktop, running the form's real
  code on sample data only — `design/fixtures.json` in the project (method → answer, e.g.
  `"actions.call:today"`; `"params:entry": { "id": "…" }` opens a hidden page on a record), or made-up defaults. Never real residents. It includes the brief and the source.
- **Back into code:** Claude Design's hand-off to Claude Code, with the MCP server connected
  (`apps:build`), goes straight into the form's pages as a draft. The MCP tool `get_design_kit` (and
  `/api/apps/design-brief`) gives the assistant the tokens, components and layout rules
  (`backend/src/apps/designBrief.ts`).
- **Shared files:** `npm run sync:engine` (backend) copies the Tailwind theme to the server (code forms'
  CSS is compiled with the app's tokens) and the SDK types to where the editor, the CLI and the AI
  read them. The runtime bundle (`public/app-runtime/`) is built by `npm run build:runtime` (frontend),
  which also runs before `dev` and `build`.

## Calendar

One calendar for the whole organization, at `/calendar`: **Calendar** under Home in the desktop
sidebar, a slot in the iPad dock next to Roster, and (the phone dock's five slots being full) the
top of the phone's **All forms** sheet.

- **Who sees what.** Everyone signed in reads it. An event is for **every site** or for **chosen
  sites**; people see the every-site events plus those for the sites they're assigned to (admins:
  all). The site picker narrows that further and is the same selection the roster screens use. A
  request for a site you aren't assigned to is a 403, the same as the roster.
- **Who changes it.**
  - **Admin** (`calendar.manage`, the Admin role only): everything, including events for every
    site and the categories.
  - **Calendar editors**: anyone, whatever their role, with **Can edit the calendar** switched on
    in Admin → People & roles (`User.calendarEditor`, which gives `calendar.edit`). They add,
    change and remove events for their own sites only. They can't make an every-site event, touch
    one that also reaches a site they aren't at, or edit the categories. A Site Manager keeps all of
    their roster access. Only an Admin can turn the switch on or off. Site Managers see it but can't
    change it, and it's in the audit log. People with it carry a "Calendar" tag in the list.
  - **Everyone else** gets the same screens without New event, Edit or Delete, and a **Request
    an event** button that opens the Event Requests code form (`/apps/events`) when it's published
    to them.

  The server decides each event: every occurrence comes back with `canEdit`, and writes outside a
  person's reach are refused (403). All checked for each role against every write endpoint.
- **Views.** It opens on **Week**. Month, Week, Day and List on a computer or an iPad; on a phone
  (too narrow for a week of columns, so it opens on Month), Month (day numbers with a dot per event,
  the chosen day's events underneath, swipe to change month), Day and List. The view and the day
  are in the URL (`?view=month&date=2026-10-06`), so a link or a pull-to-refresh keeps them; opening
  the Calendar fresh is always Week. On a computer: ← → move, T today, M/W/D/L views, N new event.
  Anyone who can add events can also click an empty day (an all-day event) or an hour in Week/Day
  (an hour-long one) to start one there.
- **Repeating.** Quick choices worded for the start day (every day, every weekday, every week on
  Friday, every 2 weeks, every month on day 2, on the first Friday, on the last Friday, on the last
  day, every year on October 2), or **Custom**: every N days / weeks / months / years; for weeks,
  any days of the week; for days, only certain days of the week; for months and years, a day of the
  month (1–31 or the last day) or *the first / second / third / fourth / fifth / second-to-last /
  last* Monday … Sunday, day, weekday or weekend day ("the last weekday of the month", "the fourth
  Thursday of November"); for years, any months. It ends never, on a date, or after a number of
  times. The editor shows the rule in words and the next six dates as you build it. A month without
  the day (a 31st, a fifth Monday) is skipped, as in Outlook and Google.
- **Changing one day of a series.** Edit or Delete on a repeating event asks *this event*, *this and
  following events* or *all events*. "This event" moves, retimes, renames or cancels that day alone
  (`CalendarException`); only what differs from the series is kept, so later changes to the series
  still reach it. "This and following" ends the series the day before and starts a new one from
  there, carrying over that day's changes; a series that ran a number of times keeps its total.
  Removing one day has an Undo.
- **Categories** (Meeting, Training, Resident event, Inspection, Deadline, Holiday to start) give each
  event its color, from the same colorblind-checked palette as the charts. Admins edit them
  from the tag button beside New event; deleting one leaves its events uncategorized. Anyone can hide
  categories from view (remembered per device).
- **Times are New York wall-clock times.** Days and times are stored as text (`"2026-10-06"`,
  `"09:30"`), so a 9:30 meeting stays at 9:30 every week through clock changes. The rule logic is
  `backend/src/calendar/recurrence.ts`, copied to `frontend/src/lib/recurrence.ts` by
  `npm run sync:engine` so the editor's preview and the server agree; edit the backend copy.
- **API** (`/api/calendar`, signed-in session): `GET /?from=&to=&site=` (days inclusive, up to 400
  days; each occurrence comes back with the series id and its date), `GET /events/:id`,
  `POST /events`, `PATCH /events/:id` (`{ scope, date, event }`), `DELETE /events/:id?scope=&date=`,
  `POST /events/:id/restore`, and `/categories`. Writes are in the audit log as `calendar.*`.
- **Offline**, on iPads and phones: this month and next are saved with the rest of the site, so the
  calendar opens without a connection. Changes need one.
- **Not done yet:** reminders or email, and showing upcoming events on the Home dashboard.

### Calendar in Outlook

Events go into each person's **own** Outlook calendar. The app is still where events are made and
changed; Outlook is told about each change (one way: edits made in Outlook aren't brought back).
Nobody sets anything up in Outlook.

**The app has no Outlook access of its own** (apart from the shared mailbox calendars below,
which Exchange fences to those mailboxes). Everything else is written with one person's own Microsoft
sign-in: delegated **Calendars.ReadWrite** + **offline_access** on the app registration, consented
for the organization, so nobody sees a consent screen. Each Microsoft sign-in keeps that person's
refresh token, encrypted with `TOKEN_ENCRYPTION_KEY` (`UserGraphToken`, `services/graphTokens.ts`),
so the calendar can write to *their* calendar later. It's deleted when they sign out, when an admin
denies or deactivates them, and when Microsoft stops honouring it; their next sign-in brings it back.

- **Who sends what.**
  - The **meeting** (with everyone who wants an invite as attendees) is in the calendar of whoever
    last changed the event when it's first sent, or who made it. Exchange sends the invites from them.
    Later changes are written to that meeting with their sign-in.
  - A **quiet copy** is written into each person's own calendar with their own sign-in.
  - Someone the app has no sign-in for (never signed in with Microsoft since this was turned on, or
    signed out) gets an invite instead; a quiet copy they already have stays as it is and catches up
    when they sign in again.
  - If a meeting's organizer has signed out, the next person to change the event sends a new one
    from their calendar, and the old one is cancelled once the organizer signs in again
    (`CalendarOutlookTrash`). Until then the event says why Outlook isn't up to date.
- **Only its own events.** Every event the app writes carries an open extension
  (`org.lanterncommunity.forms`, with the calendar event's id). Before changing, cancelling or
  deleting anything, the app checks for it, and leaves anything without it alone.
- **Link-only.** Invites and copies carry the title, times (New York), location, the repeat rule
  and single days changed or cancelled, and a body that's just a link back here (plus the Teams link
  on a quiet copy). No description, no form contents, nothing about residents.
- **What each person gets.** The first time someone opens the calendar, a popup asks (the Outlook
  button reopens it):
  - **Sites:** "Events for every site" and any of their own sites (all ticked to start).
  - **Categories:** untick one (Training, say) and its events stay out of their Outlook; "No
    category" too. New categories are in by default.
  - **How they arrive:** an **invite** (an email from whoever added the event), or added
    **quietly**, written straight into their calendar with no email. By default Teams meetings come
    as invites and everything else quietly.
  - **For quiet ones:** their reminder (none to a day before, default 15 minutes) and whether
    all-day events show as free (default yes).
  "None for me" is an answer too. Someone with no mailbox in this organization (a partner account)
  gets invites whatever they chose.
- **Taking things back out.** Saving the popup re-checks every upcoming event, and a couple of
  minutes later cleans up that person's own Outlook with their sign-in (`User.calendarSweepAt`):
  - quiet copies they don't get any more come out, past events' included (a past event's copy
    stays while they'd still get the event);
  - copies the app lost track of (a write that failed on its way back after Exchange made it)
    come out too;
  - invites from the app that were cancelled come out. Taking someone off a meeting only sends
    them a cancellation, and Outlook keeps "Canceled: ..." in their calendar until it's removed.
  Meetings they sent for others stay (removing one would call it off for everyone). Without
  their sign-in the clean-up waits for their next one. The `calendar_sweep` migration queued one
  for everyone who had already chosen "None for me".
- **Categories.** Quiet copies carry the event's category name. The app can't create Outlook
  categories (that needs mailbox-settings access it doesn't ask for), so a copy shows colored when
  the person has an Outlook category of that name. Invites can't carry a category.
- **Teams.** An event with **Teams meeting** on always has a meeting, since that's where the Teams
  link comes from; invites carry it, quiet copies get the join link, and the calendar shows "Join the
  Teams meeting". Once Outlook has made the link it can't be removed, so the switch then stays on.
  If the organizer can't host Teams meetings, the event says so and gets the link once they can.
- **Few emails.** The meeting is only re-sent (an "updated" email to invitees) when the meeting
  itself changed: not when a quiet copy or someone else's choices change, and not while someone's
  quiet copy keeps failing (that copy alone is retried) or the organizer can't host Teams yet. Repeat patterns Outlook
  can't express (a "fifth" or "second-to-last" day, yearly in several months, every few days on some
  weekdays only, days 29–31 of the month) stay on this calendar only; the editor says so.
- **How.** `backend/src/services/outlookSync.ts`. A save marks the event; about 15 seconds later (so
  an Undo cancels out) the server sends it. Unchanged events aren't re-sent. Failures are retried
  every 5 minutes, and every 6 hours each upcoming event's recipients are checked again, since
  people's sites change. Admins can see where it stands at `GET /api/calendar/outlook/status` and
  re-check everything now with `POST /api/calendar/outlook/run`. One backend instance only.
- **Restoring a cancelled day** after Outlook already cancelled it doesn't bring it back in Outlook.

**Setting it up.** On the app registration sign-in uses (which also needs openid, profile, email and User.Read admin-consented): delegated Microsoft Graph
**Calendars.ReadWrite** and **offline_access**, with admin consent. Set `TOKEN_ENCRYPTION_KEY` (32
random bytes, base64; Key Vault in Azure). That's all: it's on whenever Microsoft sign-in is
configured, and each person's calendar starts working at their next Microsoft sign-in.
`OUTLOOK_SYNC=false` turns it off, and then sign-in asks for identity only (for an app
registration without that consent). No mailbox, Exchange setup or application permission is needed.

### Shared mailbox calendars

Shared mailboxes a team uses as a calendar (`lcs_events@`, `lcs_sh_transportation@`) can get the
calendar's events too. These are the one place the app writes to Outlook **with its own access**
(client credentials on the same app registration), and Exchange limits that access to just the
listed mailboxes. Nobody signs in as the mailbox, and it stays a shared mailbox (no licence).

- **Which events.** `OUTLOOK_MAILBOXES` pairs each mailbox with a feed:
  `lcs_events@lanterncommunity.org=all,lcs_sh_transportation@lanterncommunity.org=transportation`.
  A feed **`all`** mailbox gets every event people can see on the calendar (every-site and site
  events; not a form's event that only invites people by name, like the weekly review). Any other
  feed gets the events a code form tags with it (`ctx.calendar.form` `feeds`): Event Requests tags
  every request with rides `transportation`.
- **What's in them.** Title, times, place, category name, the repeat rule and changed or cancelled
  days, the **description**, a link back here and the Teams link. (Unlike personal invites, these
  are the team's working calendar, so they carry the description.) An event still waiting on
  approval goes in as **Tentative**, titled "Needs approval: …", and becomes Busy once approved.
  Declined, cancelled and deleted events are removed. One way only: changes made in the mailbox
  aren't brought back, and are overwritten at the next change here.
- **Read-only for people.** The app is the only thing that writes these calendars (an edit made in
  Outlook would be overwritten or left wrong), so at start and every 6 hours it reads each
  calendar's sharing through Graph and turns anyone who can edit (write, delegate, custom; the
  "My Organization" default too) down to **read**. They still see every event. `POST
  /api/calendar/outlook/run` does it now; the status shows what it last changed under
  `sharedMailboxes.readOnly`. Someone who should be able to edit a calendar (say, to add their own
  items) goes in `OUTLOOK_CALENDAR_EDITORS="lcs_sh_transportation@lanterncommunity.org=ccasey@lanterncommunity.org"`
  (`mailbox=person|person`, comma-separated per mailbox) and keeps the edit access they're given in
  Exchange. Events the app made are still the app's: an edit to one is overwritten at its next change.
  **Full Access** to the mailbox is an Exchange permission, not
  calendar sharing, so Graph can't see or change it: anyone with it can still edit. IT removes it
  (below) and people see the calendar through sharing instead.
- **How.** The same queue (`outlookSync.ts`, `CalendarMailboxCopy`), so the same 15-second settle,
  5-minute retries and only-its-own-items rule (the `org.lanterncommunity.forms` extension). When
  the mailboxes are set up, every upcoming event is checked at start so they fill up. Admins see
  each mailbox's count and any failures under `sharedMailboxes` in `GET /api/calendar/outlook/status`.

**Setting it up (IT, once).** In Exchange Online PowerShell, as an Exchange admin (Organization
Management). Don't add a Calendars permission to the app registration in Entra: that grant would
reach every mailbox.

```powershell
Connect-ExchangeOnline
# 1. A mail-enabled security group holding only the mailboxes the app may write to.
New-DistributionGroup -Name "Lantern Forms calendars" -Type Security -PrimarySmtpAddress lantern-forms-calendars@lanterncommunity.org
Add-DistributionGroupMember "Lantern Forms calendars" -Member lcs_events@lanterncommunity.org
Add-DistributionGroupMember "Lantern Forms calendars" -Member lcs_sh_transportation@lanterncommunity.org
Set-DistributionGroup "Lantern Forms calendars" -HiddenFromAddressListsEnabled $true
# 2. Point Exchange at the app's service principal (Entra > Enterprise applications > the app:
#    Application ID and Object ID, not the App registrations page's IDs).
New-ServicePrincipal -AppId <Application ID> -ObjectId <Object ID> -DisplayName "Lantern Forms"
# 3. Calendar read/write, only on that group's mailboxes.
New-ManagementRoleAssignment -Name "Lantern Forms calendars" -Role "Application Calendars.ReadWrite" -App <Application ID> -RecipientGroupScope "Lantern Forms calendars"
# 4. Check: InScope True for the mailboxes, False for anyone else's.
Test-ServicePrincipalAuthorization -Identity <Application ID> -Resource lcs_events@lanterncommunity.org
Test-ServicePrincipalAuthorization -Identity <Application ID> -Resource someone.else@lanterncommunity.org
```

Then set `OUTLOOK_MAILBOXES` on the backend and restart it. To add a mailbox later: add it to the
group and to `OUTLOOK_MAILBOXES`.

**Read-only (IT, once).** Full Access lets someone edit whatever the calendar's sharing says. Take it
away and let everyone read the calendar through sharing (the app then keeps that at read):

```powershell
# Who has Full Access now (besides the system's own entries):
Get-MailboxPermission lcs_events@lanterncommunity.org | Where-Object { $_.User -notlike "NT AUTHORITY*" -and $_.IsInherited -eq $false }
# Remove it, per person (repeat for lcs_sh_transportation@):
Remove-MailboxPermission lcs_events@lanterncommunity.org -User someone@lanterncommunity.org -AccessRights FullAccess -InheritanceType All -Confirm:$false
# Let the whole organization read the calendar (or Add-MailboxFolderPermission ... -User <group> -AccessRights Reviewer for some people only):
Set-MailboxFolderPermission lcs_events@lanterncommunity.org:\Calendar -User Default -AccessRights Reviewer
```

People then add it in Outlook with **Add calendar → From directory** (it's no longer auto-mapped).

## Notifications

Everything the site tells a person is a notification (`backend/src/services/notifications.ts`). It shows
under the **bell** (beside your name at the foot of the desktop sidebar, or a bubble on your avatar
when it's collapsed; on a phone or iPad, a bubble on the dock's profile picture, whose menu opens them), with a toast when one arrives while the app is open, and is listed
on `/notifications`. Opening one marks it read and goes to its page. The bell polls once a minute while
the app is in view. Notifications are kept 120 days.

**Who sends them:**

| Sender | How | Kind |
| --- | --- | --- |
| The site | An access request (to people with `users.manage`), being let in or a changed role or sites, an entry another form couldn't save | `people.request`, `account`, `forms.problem` |
| Form builder | The form's notification routing (below). Older forms may still have their own **Notify in the app** and email rules saved in the form; they keep working until they're moved into routing | `forms.entry` |
| Code forms | `ctx.notify.send(...)` from server code | `forms.message` (or `forms.entry`) |
| MCP / Power Automate | `send_notification`, or `POST /api/v1/notifications`, with an API key holding `notifications:send` (a site-pinned key reaches only that site's people) | `forms.message` or `announcement` |

Recipients are people with an active account: by address or id, by role or permission, narrowed to sites
(people at every site always count), or everyone (API keys only).

**Notification types.** Everything is sent as a type (`services/notificationTypes.ts`): the site's own
(the kinds above), **each route of each form** (`route:<formId>:<routeId>`), and each form's follow-up
reminders and "it's done" (`followup:<formId>:…`). A type has a rule: what someone who hasn't chosen
gets (in the app; email or not; "daily" holds it for their summary) and how much they may change:
**Optional** (anything, off included), **Required** (always in the app; they choose the email) or
**Locked** (nobody). A route sets it under **Their settings** (`email`: `prefs` / `required` /
`always`, `emailDefault`, plus `label` and `description`, what people see); existing routes stay
Locked (`always`) and new ones start Required. The site's own types are set in **Admin →
Notifications → Types** (Setting `notificationTypes`; MCP `get_notification_types`,
`set_notification_type`), which also lists every form's types and how many people changed each.

**Each person chooses** on **Profile → Notifications**, which lists every type that could reach them:
the site's own, then form by form each route whose people could include them (their address, their role
at their sites, a group or position they're in, or "whoever filed it" / a person the form names on a
form they can use), its follow-ups, a code form's own messages, and anything that has reached them or
that they've set. Per type: in the app or not, and email **as it arrives**, **in my daily summary** or
**not at all**; "Back to how it's set up" and "Turn this form off" per form. Their own default timing
(as each arrives, one daily summary, or never) and the summary's hour (`User.notifyDigestHour`, else
7 AM New York) sit above. What applies: their choice for the type, else for the form's kind, else for
the kind, else the type's rule; a type's own timing beats their default, "never" stops only types they
haven't set. Urgent ones are always in the app and emailed at once unless that type's email (or all
email) is off. "Send me a test" checks it end to end. The daily summary lists each unread one's form
and title (up to 25), with a link to the list.

**Email** follows the link-only rule (see Email): the subject is the notification's title, then one
line and a link to `/notifications/<id>`, which marks it read and opens its page. The message never
leaves the app, so titles must not carry resident details or answers (a builder rule's title drops
answer tags). A worker in the API process sends them (`startNotificationMail`), claiming each row first
so two servers never send the same one, retrying a failed send up to three times. Without `MAIL_FROM`,
notifications still appear in the app.

### Notification routing

Who each form tells, and when, kept outside the form (`backend/src/services/routing.ts`), so changing a
list never needs a new version of the form. Every form has its own: a basic form's editor has a
**Notifications** tab (`/admin/builder/<id>?tab=notifications`) with everything about who's told in one
place: a line at the top saying how many routes, follow-up, weekly reports and the last email, then the
routes, follow-up, weekly reports, emails sent and the form's webhooks. The form's and its entries'
**Notifications** buttons open it (`/f/<slug>/notifications` sends you there; on a phone or tablet, where
the editor isn't, it shows the same routing). Code forms have a **Notifications** tab
(`/apps/<slug>/_notifications`), linked from their editor's Settings. **Admin → Notifications**
(`/admin/notifications`; the old `/admin/routing` addresses redirect) has every form's routing under
**Forms** (the same editor), the email **Templates**, the site's own **System emails**, the emails' **Look** and
every email **Sent**. The MCP has the same: `get_routing`, `save_route`, `set_routing`,
`remove_route`, `reset_routing`, `preview_routing`, `routing_log`, `reroute_entry`.

- **A form's own rules move into routing.** A builder form made before routing may have email and
  in-app rules saved in the form (`settings.notifications`). Its Notifications tab lists them with
  **See what would change**, then **Move them into routing** (`POST /api/routing/<form>/convert-rules`,
  `{ "dryRun": true }` to look first; MCP `convert_notification_rules`). Each becomes a route with the
  same people (addresses, `{user:email}`, email fields, roles, groups, positions), condition (a "hide
  when" turns into its opposite), subject, What to do, answers and urgency; anything that can't come
  across is listed. The rules leave the draft, and the exact rules moved are recorded
  (FormRecord `routing`/`converted-rules`, `services/ruleConversion.ts`), so a version published before
  the move skips them and nobody is told twice. Webhooks stay in the form.

- **Events.** Every form has *A new entry* (`entry.created`), routed when an entry is saved. A code form
  declares its own in form.json `"routing": { "events": [...] }`, each with the values a route can test
  and the people it names, and fires them from server code with `ctx.notify.route(event, { entry, title,
  link, data, people })`. The code says what happened; the routes say who hears.
- **Routes.** Each answers one event, optionally only at some sites and only when the event's values
  match (the builder's condition rules), and tells: named people (anyone; per-person "only for these
  sites"), everyone with a role (at the event's site or everywhere), a person the event names (e.g. the
  supervisor chosen on the form), or whoever filed it. A form starts with form.json `routing.defaults`
  until someone saves its routing; "Back to the form's defaults" forgets the saved copy.
- **Delivery.** Account holders get a `forms.message` notification as the route's type
  (`Notification.topic`), in the app and by email as the route allows and they've chosen (see
  Notification types above). Addresses without an account get a link-only
  email, one each. Nobody is told twice about one event. In a code form's draft only the person
  previewing is told ("Preview: …"). Every send goes to the routing log (the page's *Recently sent*,
  the last 500), and a basic form's entry gets a note saying who was told.
- **Storage.** FormRecord's private `__routing` (the routes) and `__routing_log` collections: no table,
  no migration.

## Reports for the board

**Reports** (`/reports`, permission `reports.summary`: Board Viewers and Admins) has five fixed reports for all
sites or one, by whole finished months from January 2025: occupancy, move-ins and move-outs, length of stay,
checklist completion, and incidents. The first four need the units and moves (`caseManagement`); without them
only Incidents is offered. Each can be downloaded as a PDF or CSV of what's on the page.

- **Totals only.** `services/summaryReports.ts` makes them; nothing it sends may hold a name, an id, a unit, a day
  something happened, or anything typed. There's no fuller version behind it.
- **Small numbers** (`services/smallNumbers.ts`): a count under 5, none included, is "fewer than 5". Every other one
  is told as a multiple of 5 near it, within 5 about nine times in ten, by a chance drawn once per number from
  `JWT_SECRET`, so asking again gives the same answer unless the records were corrected in between. Percents come
  from the rounded counts. A hidden number is surely 0 to 4 and a shown one surely 5 or more, so where many sit at
  that edge together, someone who knows the method and each site's usual volumes can be nearly sure of about 1
  hidden number in 1,000, almost always that it's a 4. Changing `JWT_SECRET` redraws them all; two downloads from
  before and after would say a little more than either.
- **Occupancy** is as of the end of the last finished quarter, and a site's is within 5: month by month, a quiet
  building's would show that someone came or went.
- **The role** (`auth/summaryOnly.ts`): every address is refused unless it's on a short list, so a route added later
  is closed to Board Viewers by default. `notifications.ts`, `mailer.ts` and `outlookSync.ts` keep them out of
  notifications, emails and calendar invites, and `services/summaryOnly.ts` clears what an earlier role left when
  someone is given this one.
- **The audit log** has a line for every run and download (`reports.viewed`, `reports.exported`): who, which report,
  which months and sites.
- **Checks:** `npx tsx scripts/small-numbers-check.ts` measures how sure a well informed reader could be of a hidden number;
  `scripts/board-viewer-check.ts` (a throwaway database) signs in as one and asks for every address there is.
- **Made-up history** for a test site: Settings → **Add made-up history** (Super Admins; never on the live site).

## Help

**Help** (`/help`, in the sidebar, the phone's account menu and More, and site search) explains what
people can do and where to go. The words are in `frontend/src/lib/help/content.ts`, written with the
features: change them there when a feature changes.

- **A guide for each role** (Site Staff, Site Manager, Main Office Staff, Arete Staff, Board Viewer, Admin, Super Admin):
  what you can do, **Start here** buttons to the screens, and what to read first. Help opens on yours
  (Super Admin if you are one); every role's is at `/help/role/<key>`.
- **An article for each feature** (`/help/<id>`): getting around, notifications, filling in forms,
  entries, follow-ups, share links, the roster, attendance, the calendar, and each Admin area. Each says
  who it's for (`needs`, permission keys): people only see help for what they can use, and "Go there"
  buttons only for screens they can open. Search looks through all of it; site search finds articles too.
- **A "?" beside page titles** (`components/PageHelp.tsx`; `PageHeader` and `PhoneHeader` take
  `help={{ article, text }}`): a line on what the page is for, **Learn more** (its article), **Show me
  around** and All help. It's a menu, so it opens with a tap or the keyboard. Inside a tabbed section it
  sits with the line under the tabs.
- **Show me around** runs the welcome tour for your role and device (`/home?tour=site`). A form with a
  tutorial still has its own **Show me how**.

## Tutorials

Guided walkthroughs: one thing highlighted at a time, the rest of the screen dimmed and **locked**. A
click, tap, key or form submit anywhere outside the highlighted spot is swallowed, and a tap there gives
the card a shake. **Skip** or **Esc** always gets out. Two kinds share one engine (`frontend/src/lib/tour/`,
`components/tour/TourOverlay.tsx`):

- **The welcome tour** (`lib/tour/siteTour.ts`) starts the first time someone reaches their home screen.
  It covers only what their role can use: Roster tabs only with `roster.view` (and "you aren't assigned
  to a site yet" when they have none), adding events only for calendar editors, Admin only for admin
  permissions, worded for that role. It comes in a sidebar version for computers and a dock version for
  phones and iPads (with offline and pull-to-refresh). Each runs once per kind of device, so someone who
  took it on a computer gets the dock version on their phone. Some steps make them do it ("Click
  **Calendar**"), not just read. **Profile → Tutorials → Take the tour** replays it, and **Show form
  tutorials again** resets every form's. **Admin → Sign-in access → Show new people the welcome tour**
  turns the automatic start off. Raise `SITE_TOUR_VERSION` to show a changed tour to everyone again.
- **A form's tutorial** runs the first time someone opens that form, and from its **Show me how** button.
  It lives in the form: the `tutorial` key of a basic form's document, or of a code form's `form.json`, so
  it's drafted, published, versioned and backed up with the form. Steps point at a basic form's fields
  (`"field": "site"`) or its named spots (`submit`, `next`, `back`, `progress`, `site`, `title`,
  `entries`, `help`), or at a code form's `data-tour="…"` elements and the app's `tabs` / `tab:<page>` /
  `help`; a code form's step names its `page`, and the tutorial opens it. Each step is **next** (look),
  **click** (they must tap the spot, which moves it on), or **fill** (Next unlocks once the field has an
  answer). Steps can be limited by role and by device. Answers are real (it runs on the live form), but
  nothing is sent while a tutorial is showing, and a basic form refuses a click step on Submit. Raising
  `version` (MCP `set_tutorial` with `showAgain`) shows it again to people who saw an older one.
  `?tour=1` runs it whatever you've seen and records nothing: on `/f/<slug>/preview` for a basic form's
  draft, and on `/apps/<slug>?draft=1` for a code form's.

**Code forms' half** lives inside the sandboxed frame (`frontend/app-runtime/tour.ts`). The page can't be
reached from the app, so the app says which `data-tour` element a step is about. The frame finds it,
reports where it is as it moves, reports taps and answers, and keeps the same lock inside the page
(`lib/tour/frameBridge.ts` ↔ `apps/AppFrame.tsx`). A custom control can say it's answered with
`data-tour-filled="true"`. Pages can call `tutorial.start()` (a Help button) and `tutorial.next()` from
`@lcs/sdk`. The build warns about a step whose `data-tour` isn't written in its page
(`backend/src/apps/tutorialAnchors.ts`).

**Building them with AI (MCP, `forms:build` / `apps:build`):** `get_tutorial_reference` (the format, and
how to write for site staff on phones), `get_tutorial` (the draft and live tutorial, plus every field, page
and `data-tour` anchor a step can point at), `set_tutorial` (checked like the rest of the form: unknown
fields, pages or targets are refused), `remove_tutorial`, and `tutorial_progress` (how many finished or
skipped, which step people skip at, who). Both are drafts until the form is published.

**Who has seen what** is `TutorialProgress` (one row per person and tutorial: `site:desktop`,
`site:touch`, `form:<id>`; version, finished or skipped, and where) through `/api/tutorials`, so a
tutorial never starts twice on any of someone's devices. Each record is kept on the device first, so with
no connection it doesn't start again on the next screen, and it reaches the server the next time
progress loads.

## Offline mode

Site internet drops, so the app keeps working without it. **iPads and phones only**: on a computer
there's no service worker, stored copies, background download or kept roster, and the app reads
everything from the server as before (`offlineEnabled()` in `lib/offline.ts`, decided by
`isMobileDevice()` in `lib/device.ts`: touch as the main pointer, or an iPhone/iPad/Android device by
name, so an iPad with a trackpad keyboard still counts). A computer that had them from before
deletes them on its next load. Entries that lose their connection mid-save still queue and upload
on any device.

- **The app opens with no connection.** `frontend/public/sw.js` (a service worker, registered by
  `lib/offline.ts`) keeps the app's files and a copy of every screen's data (each GET `/api` answer)
  on the device. Online, everything comes from the server as usual and refreshes the copy; offline, or
  when Wi-Fi is up but the internet behind it isn't (a request that hangs past 6 s), the copy answers.
- **What's ready offline: the whole site, saved a little at a time while it's used**
  (`lib/snapshot.ts`). In the background, one request about every second, and only while no screen is
  waiting on one of its own, the app reads every screen the person can open. That covers the
  residents at all of the person's sites first (so any form's resident picker works offline,
  whichever site is chosen), then the forms and their definitions, each resident's page at the device's sites, Review, Overview,
  Activity and attendance, this month's and next month's calendar, plus form entries for roles that
  can read them. (A code form lists its own offline reads in form.json "offline".) Each read uses the screen's own URL and default filters, so
  the worker's copy is what the screen will ask for. Each item is refreshed on its own schedule (entries
  every half hour, a resident's page daily). The pill at the top shows the first download as it
runs ("Saving for offline use · 34 of 120", with a progress line), then "Ready to work offline".
Profile → Offline shows it too. With Low
  Data Mode on, only what's needed to fill in forms is read.
- **Lists that rarely change are answered from the device first:** the forms list, sites
  and archive reasons (`DEVICE_FIRST` in `sw.js`). They show instantly, are checked with the server
  behind the scenes, and the screen refreshes itself if the server's copy differs. A save to one of
  them drops the device's copy, so an admin's edit is never hidden behind it.
- **The roster is kept on the device** (`lib/rosterStore.ts`, IndexedDB) for every site the device
  opens, so Roster, a code form's resident list, a form's resident picker and attendance show the list at once,
  online or offline. After the first load only changes travel: `GET /api/tenants/sync?since=` returns
  who changed at any of the person's sites (archived and moved people included, so they drop off),
  pulled every 20 s while the app is open, on focus, on reconnect and right after any roster edit. A
  full reload every 12 hours catches anything a delta can't see. The Archived tab still asks the server.
- **Entries are queued on the device** and upload by themselves when the connection is back, from
  whichever screen is open: built forms (`lib/fillQueue.ts`,
  files attached offline included) and code forms (`apps/queue.ts`). Each carries a `clientId`, so a
  retry never saves twice.
- **The offline pill** floating over the top of every screen (`components/shell/OfflineBar.tsx`;
  it takes no room and slides in and out) says when the app is offline, how many entries are waiting, and how old the data on screen is. It turns red when the
  server refused an entry. Tap it to see, retry or discard what's on the device.
- **Code forms:** reads through the SDK (roster, entries, collections) work offline like any screen.
  Server actions are POSTs, so list the read-only ones in form.json:
  `"offline": { "actions": ["mealTypes", "today"] }`.
- **Whose data:** the stored copies (and the kept roster) belong to whoever is signed in. They're cleared on sign-out, and
  when a different person signs in on the device. Queued entries stay and upload under the person
  who made them. Signing in needs the internet; someone already signed in stays signed in offline.

Needs https (or `localhost`). On plain http, e.g. the dev server opened from an iPad by LAN
address, there's no service worker: entries still queue, but the app can't be reopened offline.
To test offline on a computer, open the app on localhost, then switch DevTools → Network to
Offline and reload. `NEXT_PUBLIC_OFFLINE=off` at build time removes the worker and its copies from
every device that opens the app.

### Testing on an iPad (local https)

`npm run dev:https` in `frontend/` (started by `start-site.bat` too) puts https in front of the dev
server: **https://&lt;this PC's LAN address&gt;:5443** is the app, and
**http://&lt;LAN address&gt;:5480** is a setup page for the iPad. The script prints both addresses.
The certificate comes from a "Lantern Forms dev" certificate authority made on first run, in
`frontend/.dev-https/` (git-ignored: it holds the authority's private key). The authority can only
vouch for localhost and private network addresses, never a real site.

Once per iPad, open the setup page in Safari:
1. Download the certificate, then in Settings tap **Profile Downloaded → Install**.
2. In Settings → General → About → **Certificate Trust Settings**, turn on **Lantern Forms dev**.
3. Open the https address, sign in (the dev sign-in, since `DEV_AUTH=true`; Microsoft sign-in would
   need this address added as a redirect URI in Entra), then Share → **Add to Home Screen**. Delete
   the old http icon first: it's a different site to iOS, with its own storage.

**Offline works on both.** The dev server on 5443 reopens offline too. Next 16's dev-only React debug
channel used to stop that: a `next dev` page waited on the dev server's websocket before it rendered,
so with no connection it stayed blank with no error. `experimental.reactDebugChannel: false` in
`next.config.mjs` turns it off. The dev hot-reload client also reloaded the page about every 40 s
while it couldn't reach the dev server; `src/instrumentation-client.ts` keeps it retrying quietly
instead. The production build is still the faithful test, since it's what the iPads will run. `npm run preview:https` (in `frontend/`, with the backend running) builds the app,
starts it, and serves it at **https://&lt;LAN address&gt;:5444** with the same certificate. iOS treats
5444 as a separate app from the dev server on 5443, with its own icon and stored copies. Code
changes need a rebuild: stop it and run it again.

To test offline, open the home-screen icon (5443 or 5444) online once. That installs the service
worker and starts the snapshot. Wait for Profile → Offline to say the site is saved, then turn on
Airplane Mode, swipe the app closed, and open it from the icon again.

Pages served through the https proxy report the device's errors to its window (a remote console for
iPads, which have no dev tools without a Mac), and a device that doesn't trust the certificate shows
there as `TLS REFUSED`. A home-screen app shows a blank white page in that case.

If the PC's LAN address changes, the server certificate is remade on the next start and the iPad
keeps working (it trusts the authority, not the address). `npm run dev:https -- --target 5300` puts
the same https in front of something else, such as a production build.

## Quick start (local)

Needs Node 20+ and Docker (for SQL Server).

```bash
cp .env.example .env    # set MSSQL_SA_PASSWORD
docker compose up -d db
```

```bash
cd backend && cp .env.example .env && npm install && npx prisma migrate dev && npm run seed && npm run dev
```

```bash
cd frontend && npm install && npm run dev
```

Put the same password in `backend/.env`'s `DATABASE_URL`, and the Dev app registration's
`MICROSOFT_*` values in `backend/.env.local`. `npx prisma migrate dev` creates the database and
applies `prisma/migrations`. Or run `start-site.bat` (it starts the database container too). Open
**http://localhost:5200**. The ports are 4200/5200 so this can run next to the old roster app on
4100/5273.

With `DEV_AUTH=true` (local only) the sign-in screen also offers **Prototype sign-in** with the
seed's demo accounts. It's always off when `NODE_ENV=production`, on App Service, or when
`DEV_AUTH` isn't `true`.

**From SQLite.** Before this moved to SQL Server the local database was `backend/prisma/dev.db`.
To bring it over: `npx prisma migrate deploy` against an empty database, then
`npm run db:copy-sqlite -- prisma/dev.db`. It checks every value fits before writing anything, and
marks every calendar event to be sent to Outlook afresh (see "Calendar in Outlook").

**The seed** (`npm run seed`) writes demo accounts, so it refuses to run in production
(`NODE_ENV=production` or App Service) unless `ALLOW_DEMO_DATA=true`. It adds the sites from the
site map and, when the roster is empty, a **made-up** roster for them (`services/testData.ts`). It
never imports a real tenant list: real residents live only on the live site (see "Test sites").
With `SEED_DEMO_QUEUE=true` it also backdates the review clock on ~7% of residents so
the 48-hour queue has people in it. `npm run db:reset` starts over (drops the database, re-applies
the migrations, runs the seed).

### Test sites

The Azure dev app and any copy running on a computer are **test sites** (`backend/src/env.ts`
`testSite`): their residents and entries are made up. Production is the only place real resident
data goes.

- **Which is which.** `DATA_MODE=test` or `DATA_MODE=real` says so. Left out, the App Service app whose
  name ends in `-dev` and anything not on App Service are test sites; any other App Service app is
  real. `lcsforms.lanterncommunity.org` is never a test site, whatever `DATA_MODE` says.
- **What a test site does.**
  - Every screen and the sign-in page carry a "Test site" banner.
  - Real data coming in is refused: tenant-list imports (Admin → Import, `import_residents`,
    `npm run import:tenants`), importing a form's entries, and `import_code_entries`.
  - A Super Admin can **Replace with made-up data** (Admin → Roster rules; type REPLACE).
- **What Replace does.**
  - It removes every resident, entry, photo, attendance record, notification, email-log and
    audit-log row, the dev log, form jobs and the routing log.
  - It swaps the old residents' names for "Resident N" in forms, versions, components,
    collections and the calendar.
  - It adds a made-up roster at every site.
  - Forms, sites, people, groups and settings stay.
- **To run a CLI import against the live database** from a computer, set `DATA_MODE=real` for that
  one command.

---

## Running in Docker

Two images, one per service: `backend/Dockerfile` (Express + Prisma, port 4200) and
`frontend/Dockerfile` (Next.js standalone build, port 5200). Both listen on 0.0.0.0, run as a
non-root user and have health checks. `docker-compose.yml` runs the whole site the way Azure does:
SQL Server, Azurite (Blob Storage), a one-shot `migrate` service, the API and the web app.

```bash
cp .env.example .env     # MSSQL_SA_PASSWORD, JWT_SECRET, TOKEN_ENCRYPTION_KEY, the MICROSOFT_* values
docker compose up --build
```

Open **http://localhost:5200**. Only the web app is published (and SQL Server, for your tools); it
proxies `/api/*` to the API over the compose network, so the browser sees one origin.

- **Sign-in.** The containers run with `NODE_ENV=production`, where prototype sign-in is refused, so
  Entra has to be configured. For a local smoke test set `NODE_ENV=development` and `DEV_AUTH=true`
  in `.env`. If 5200 is taken, set `FRONTEND_PORT`.
- **Migrations** run as their own step: the API image with `RUN_MIGRATIONS=true` applies
  `prisma/migrations` (`prisma migrate deploy`) and exits. Starting the API never changes the schema.
- **`BACKEND_URL` is a build argument.** Next bakes the `/api` rewrite into the build, so each
  environment gets its own web image, built with that environment's API address.

---

## Deploying to Azure

Two Web Apps for Containers (Linux App Service): **web** (`frontend/Dockerfile`) and **api**
(`backend/Dockerfile`), images from the registry, Azure SQL, Blob Storage, secrets in Key Vault. The
pipeline and infrastructure live in `infra/` and `.github/workflows/`.

| | |
|---|---|
| **Ports** | api listens on 0.0.0.0:4200, web on 0.0.0.0:5200 (`WEBSITES_PORT`). |
| **Health** | `/api/health` answers 200 while the process is up, with `database: "up"` or `"unreachable"`, so a database blip doesn't restart-loop the container. `/api/health/live` never touches the database; `/api/health/ready` is 503 while the database doesn't answer (for a deploy check, not the restart probe). The web app's `/` answers 200. |
| **Migrations** | Before swapping in a release: the api image with `RUN_MIGRATIONS=true` and `DATABASE_URL` (or `npx prisma migrate deploy` from `backend/`). The pipeline sets `RUN_MIGRATIONS=then-start` on the api app (migrate, then start the API) and waits for `/api/health/deploy` (`commit`, newest applied `migration`) to match the release. New schema changes: `npx prisma migrate dev --name <what>` locally, and commit the migration. |
| **web settings** | Build arg `BACKEND_URL` = the api app's URL (one web image per environment). |
| **api settings** | `DATABASE_URL`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `SSN_ENCRYPTION_KEY` (residents' SSNs; never change it, see `services/ssnCrypto.ts`), `MICROSOFT_TENANT_ID` / `_CLIENT_ID` / `_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI` (`https://<web host>/api/auth/microsoft/callback`), `APP_BASE_URL` and `CORS_ORIGIN` (`https://<web host>`), `TRUST_PROXY=2`, `AZURE_STORAGE_ACCOUNT_URL`, `SUPER_ADMINS` (old name `GLOBAL_ADMINS` still read), optional `MAIL_FROM`, `FORM_BACKUP_REPO` / `FORM_BACKUP_TOKEN`, `APP_VERSION` (the commit, shown in Admin → Dev log at each server start) and the dev log's `DEVLOG_SLOW_REQUEST_MS` / `DEVLOG_SLOW_QUERY_MS` / `DEVLOG_RETENTION_DAYS` (2000 / 500 / 30; `DEVLOG=false` turns it off), and `DB_POOL` (database connections, 10 by default; a `connection_limit` in `DATABASE_URL` wins). IP → place for the audit log and sign-ins downloads DB-IP's free City Lite file (~60 MB, monthly, no key) to `GEOIP_DIR` (the temp folder by default) and looks addresses up on the server; `GEOIP=false` turns places off (IPs are still recorded). Never `DEV_AUTH`, `ALLOW_DEMO_DATA` or `SEED_DEMO_QUEUE`. |
| **Proxies** | The browser reaches the api through the web app's `/api` proxy, so there are two App Service front ends in the way: `TRUST_PROXY=2` makes the rate limiters see the browser's address rather than the web app's. (1 if browsers call the api app directly; then lock the api app to the web app.) |
| **Files** | `AZURE_STORAGE_ACCOUNT_URL` (`https://<account>.blob.core.windows.net`) and the api app's managed identity with **Storage Blob Data Contributor**; container `form-files` (`AZURE_STORAGE_CONTAINER`), private. A user-assigned identity also needs `AZURE_CLIENT_ID`. |
| **Entra app** | Redirect URI `https://<web host>/api/auth/microsoft/callback`; delegated openid, profile, email, User.Read, Calendars.ReadWrite and offline_access, all with **tenant-wide admin consent** (Lantern's tenant doesn't allow user consent, so a scope consented only by the person who set it up blocks everyone else at "Need admin approval"). Mail.Send (application) only if `MAIL_FROM` is used. |
| **Instances** | **One api instance.** The Outlook queue, the form backup, code forms' scheduled actions and the cross-form job worker are timers in the process; a second instance would run them twice. The web app can scale out. |
| **Sizing** | Load-tested in October 2026 with six months of production-sized data (9,000 Hot Foods entries, 21 sites, 1,900 residents, 220 staff) and a busy day: 80 open devices, 25 staff recording meals, 10 managers on dashboards and reports. With web and api sharing one **B1** plan: Azure SQL **S1 (20 DTU)** had no failures at that traffic or at 4× it (Hot Foods saves ~50 ms, the database ~5% CPU at 1×); **S0 (10 DTU)** had none at 1×, a little slower; **Basic (5 DTU)** fell behind (saves timing out), so S0 is the floor and S1 leaves room to grow. Leave the database on Azure SQL's default **read committed snapshot** (`is_read_committed_snapshot_on` = 1): without it, roster syncs and Hot Foods saves deadlocked now and then at 4×. Code forms must keep big things (signatures, photos) as files, never inside entry data: an entry that carries one is read by every list and report. |

---

## Who gets in

| Role | Can |
|---|---|
| Super Admin | Administrator + makes people Admins, and changes or removes Admins. Set **only** on the server, in `SUPER_ADMINS` (comma-separated emails): the app and the API can't make, change or remove a Super Admin. Applied at every start-up (listed people become active Super Admins; anyone taken off goes back to a plain Admin) and at sign-in, which is how a new environment gets its first Admins. An empty list changes nobody. Stored as `User.globalAdmin`. |
| Administrator | Everything, every site: forms catalog, sites, people, sign-in access, integrations, roster rules, voiding entries, the audit log. The only role that adds calendar events directly. |
| Site Manager | Site Staff + roster management (add, edit, keep, remove, restore residents; attendance) + **Site settings**: People & roles for their own sites, where they approve, decline and remove requests for those sites and turn "Can manage the roster" on for their staff. |
| Main Office Staff | Same as Site Staff for now, at the sites they're approved for (it no longer sees every site); its own role so it can get main-office duties later. |
| Site Staff | Submit and read forms, look at the roster, read the calendar, at their approved sites. Events are asked for through Event Requests. |
| Arete Staff | Arete, the security partner (aretenyc.com accounts, an admitted domain). Sees **only** the forms its role names (`RoleDef.forms`: the two incident report forms), at its assigned sites: files reports and reads their sites' reports and Reports. No roster screen; the incident forms look residents up for them. An Admin can still give one person another form. |
| Board Viewer | **Only the Reports page** (above): totals for every site. No residents, forms, entries, calendar, notifications or Claude. Only an Admin can give it, to one person at a time; signing in with an Arete address never does. |

Two per-person switches add to a role: **Can manage the roster** (Site Managers or Admins turn it on)
and **Can edit the calendar** (Admins only). The old Site Admin role was folded into Site Manager
on 2026-10-21; stored `site_admin` keys are rewritten at start-up. Neither switch, nor a group or a given
form, adds anything to a Board Viewer.

**Every first sign-in is a request.** The person lands on `/welcome` (an onboarding cookie, not a
session), says where they work (sites and/or Main Office) and which sites they want to see, and
waits. Each chosen site's Site Managers, and every Admin, are notified; in **People & roles →
Requests** each manager approves or declines only their own sites, so a request for two sites is
two decisions. The first approval lets the person in, with the role chosen then; the rest stay
waiting for their own managers. Declining a request's last site removes it. Someone an admin adds
by email ahead of time signs straight in. Pending accounts and requests can be deleted; anyone
who has been let in is deactivated instead.

Unlike the WordPress site, this site needs a sign-in to see the forms list. That's deliberate:
forms rebuilt here will show resident names from the roster. The WordPress forms themselves are
unchanged and still open without one.

---

## Roster: how it works

| Concept | What it means |
|---|---|
| **Roster ID** | Every resident has a permanent id. Forms and WordPress store the id, never the name, so a spelling fix can't make someone look inactive. |
| **Attention clock** | Latest of: added to roster, named on a form (`/api/v1/activity`), or a staff member tapping **Keep** / **Still here**. Editing details does *not* reset it. |
| **Review queue** | Active residents whose clock is older than the threshold (48h org-wide, overridable per site, e.g. 24h for shelters). |
| **Remove** | Archives, never deletes. A reason is required; Undo is offered right away, and site managers can restore any time later. |
| **Concurrency** | Every edit carries the version it was loaded from. If a colleague saved first, you get a "someone else changed this" prompt instead of silently overwriting them. |
| **Audit** | Every add/edit/remove/keep/restore is recorded with who, when and why (Activity screen, and on each resident's page). |

### Site locations

Every site has an address, coordinates and an "at this site" radius, edited in **Admin → Sites**
(Location section): **Look up** geocodes the address with NYC Planning Labs GeoSearch (only the
typed site address is sent), **Use this device's location** captures it while standing there, or
type the coordinates. The sites table flags any site whose location is **Not set**. On first start the
backend fills in all 21 sites from [Lantern Maps](https://lantern-sitemap.netlify.app/)
(`services/siteLocations.ts`, written once, never overwriting an admin's edit). Two go by other names
on the map: Cedar Hall is City Cedars, Leeward Hall is Mi Casa. Location needs HTTPS in production
(browsers only share it with secure pages).

### Site access

Site access is assigned per person in Admin → People & roles. Everyone except administrators
sees **only** the rosters of their assigned sites (no sites assigned = no rosters); the API enforces
this on every request, including a hand-typed `?site=` for a site they aren't on.

Every site filter (Dashboard, Roster, Review, Activity) is a multi-select that defaults to **All my
sites** and lists only the sites the person is assigned to. Pick one site, any combination, or All.
The selection is kept in the URL (`?site=amber-hall,jasper`) and remembered per device, so all four
screens open on the same view. The API takes the same comma-separated `site` parameter.

### Export and print

The Roster screen has **Print** and **Export** (CSV, Excel, PDF) buttons; on a phone both sit in the
"…" menu next to Add. Every format contains exactly what's on screen: the selected sites, the
current tab (On roster / Review / Removed) and any search text.

- **CSV:** UTF-8 with a BOM so Excel opens accented names correctly. Cells that look like
  formulas are neutralised.
- **Excel:** a single sheet holding a real Excel table named `Roster`, with filter buttons,
  banded rows, a frozen header and date formatting.
- **PDF:** US Letter, grouped by site, with the column header repeated on every page. Each row has
  an empty "Seen" box so a printout doubles as a headcount sheet, and residents due for review are
  marked with an amber dot.
- **Print:** opens the same PDF in the browser's print dialog. On iPhone and Android it opens the
  PDF in a new tab instead, where Print is in the share menu.

Staff notes are left out of every format. Each export and printout is recorded in the Activity
log with the sites, the tab and the row count. The API equivalent is
`GET /api/tenants/export?format=csv|xlsx|pdf&site=…&status=…&q=…` (it needs a signed-in session).

---

## Getting rosters into WordPress

Three ways, pick per need. All use an API key from **Admin → API keys**
(`Authorization: Bearer lrk_…`).

1. **Pull** — `GET /api/v1/sites/{code}/roster` (JSON), or `GET /api/v1/sites/{code}/choices`,
   already shaped as a Gravity Forms `choices` array.
2. **Push** — **Admin → Webhooks** POSTs `tenant.created | updated | archived | restored | kept |
   activity` events, HMAC-SHA256 signed (`X-Lantern-Signature: sha256=…`).
3. **Sync** — `GET /api/v1/roster/changes?since=<ISO>` returns everything changed since a
   timestamp (removals included) plus a `next` cursor. Use it to catch up after a missed webhook.

**Activity back into the roster:** `POST /api/v1/activity` with `{ label, externalRef, tenantIds: [...] }`.
`externalRef` (e.g. `gf-12-5531`) makes retries idempotent. Forms that only captured free text
can send `{ match: [{ site, unit, name }] }`. An ambiguous match is reported and never guessed.

### The connector plugin

`integrations/wordpress/lantern-roster-connector.php` does all of this for Gravity Forms:

- a field with CSS classes `lantern-roster lantern-site-amber-hall` is filled with the live roster
  (cached 5 min, falling back to the last good copy if the API is down);
- on submit, the selected residents are posted to `/activity` (failures are queued and retried hourly);
- `POST /wp-json/lantern-roster/v1/webhook` verifies the signature and refreshes dropdowns immediately;
- `[lantern_roster site="…"]` renders a roster table for logged-in staff only.

Setup steps are also on **Admin → WordPress setup** inside the app.

---

## Sign-in: Microsoft, Google Workspace and partners

The app speaks OIDC to **one** authority, Lantern's Entra tenant. It's the same auth code as
Lantern AP (MSAL, PKCE, signed session cookie). Everyone outside Lantern comes through Entra
External ID as a B2B guest:

- **Google Workspace partner orgs:** SAML federation with Google Workspace as the IdP
  (Entra → External Identities → SAML/WS-Fed). Microsoft documents the built-in "Google"
  provider as Gmail-only, so Workspace domains need the SAML route.
- **Individual Gmail users:** Entra's built-in Google identity provider.
- **Anyone else:** Entra email one-time passcode, or their own Entra tenant.

Access is still decided here. An unknown account files an access request. Admins either invite
specific people (People & roles) or admit a partner domain (Sign-in access). The `idp` claim is
recorded, so you can see who signed in via Google.

To enable it, register an app in Entra (single tenant, Web redirect
`http://localhost:5200/api/auth/microsoft/callback`, plus `https://<host>/api/auth/microsoft/callback` for production) and put `MICROSOFT_TENANT_ID`,
`MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` in `backend/.env.local`.

---

## Database

- `backend/prisma/schema.prisma` is the source of truth, on SQL Server (Azure SQL). Every string
  column has an explicit size, so every index fits SQL Server's 1,700-byte key limit, and anything
  long is NVARCHAR(MAX). No enums, scalar lists or JSON columns; JSON is text.
- `backend/prisma/migrations` is the schema's history, applied with `prisma migrate deploy`.
  `20261008133532_init` is the whole schema as it moved to SQL Server; its `migration.sql` is the T-SQL.
- No nullable unique columns (SQL Server allows only one NULL per unique index), and no cascade
  paths SQL Server refuses (a file points at its entry with no cascade).

### Importing a tenant list

On the live site: **Admin → Import tenant list** (preview first, then commit). Test sites refuse it
(see "Test sites"). From the CLI, against the live database only (`DATA_MODE=real`):

```bash
DATA_MODE=real npm run import:tenants -- <tenant list.csv>            # dry run
```

```bash
DATA_MODE=real npm run import:tenants -- <tenant list.csv> --commit
```

Keep the CSV off shared drives and delete it once it's imported: it's real resident data, and it is
never committed (`*.csv` and `data/` are git-ignored).

Expects `Property, Unit, Tenant` columns and handles Excel's Windows-1252 encoding. It parses
`"Last, First"`, nicknames in quotes or parentheses (`Sample, Robert "Bobby"` becomes Robert Sample,
goes by Bobby), and legal suffixes on site names (`Amber Hall LP` becomes site `amber-hall`). It is
re-runnable and **only adds**: a person missing from a new export is left for the review queue
rather than removed automatically.

---

## Layout

```
backend/    Express + Prisma API (port 4200)
  prisma/schema.prisma, seed.ts
  src/routes/     forms, calendar, auth, tenants, attendance, sites, activity, users, admin, publicApi (/api/v1)
  src/calendar/   recurrence.ts (repeat rules; shared with the frontend)
  src/services/   formCatalog (retires the old default catalog), calendar, roster (attention clock), tenantImport, webhooks, audit, apiKeys, settings, permissions
  prisma/migrations  the schema's history (prisma migrate)
  scripts/        import-tenants.ts, forms.ts (forms as code, backups), copy-sqlite.ts, files-to-blob.ts
frontend/   Next.js-hosted React SPA (port 5200, proxies /api → backend)
  src/screens/    Forms (home), calendar/*, builder/*, Dashboard, Roster, Review, TenantDetail, Attendance, Activity, Profile, More, admin/*
  src/components/ shell (from lcs_invoices), ui (from lcs_invoices), roster/*
integrations/wordpress/lantern-roster-connector.php
data/            (git-ignored) never resident data: the seed makes up residents
```

## Known gaps (prototype)

- The WordPress Tenant Updater page still works. Once this site is live, point it (or redirect it)
  at the Roster here so nobody keeps using the old one.

- No automated tests yet. The flows were exercised by hand and through the API.
- Outbound webhooks are sent once, with no retry queue. Receivers catch up via `/roster/changes`.
- The WordPress plugin hasn't been run against a real WordPress yet (no PHP on the dev box).
  Test it on a staging copy of forms.lanterncommunity.org first.
- Only a few forms produce activity until the connector is on them. Until then, expect the
  review queue to be busy and rely on **Keep**.
- Hosting: Azure App Service + Azure SQL + Blob Storage; see "Deploying to Azure".
