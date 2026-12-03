# Glass redesign: report

Branch `feature/style-lab`, in `C:\Users\CollinFalkowski\Desktop\LCS_Forms-styles`. Local commits only.
**Nothing was pushed, merged or deployed, and nothing was written through the production or Azure dev form tools.** `FORM_BACKUP_REPO` is still blank in `backend/.env`.

## How to try it

1. Open **http://localhost:5233** with the local backend on 4233. If they aren't running, start `styles-backend` and `styles-frontend` from `.claude/launch.json` in the `LCS_Forms` folder.
2. Sign in with the local sign-in. The database is the local `lcs_forms_design`, with made-up residents.
3. Phone layout: make the browser window narrower than 768px. iPad layout: use the browser's device toolbar with an iPad size (it needs a touch device), or run `window.name = "lcs-device:tablet"` in the console and reload (`window.name = ""` puts it back).
4. Dark mode, the four colour themes and the Moving background switch are on **Profile → Appearance**.
5. If a code form still looks like the old design, press Ctrl+F5 once: the browser can hold on to the old stylesheet for forms.

Worth opening first: Home, Roster, a resident, All forms, Calendar, a basic form (Laundry Assistance Log, Unit Inspection), Hot Foods, Event Requests, an incident report, Admin → People, Profile. At an iPad or phone size: the dock, All forms (the launcher), and the status pill at the bottom left.

## What changed

**The look, everywhere.** Glass is now the site's only design. It is built into the site's own colours, type and shapes, so every screen and every form takes it without being styled one by one.

- A soft colour field (sky, teal, green and navy pools) behind everything in light mode.
- Dark mode is a true dark (reworked 2026-12-03): a neutral graphite page (#0c0d0f) with no navy cast and only one faint glow in the top corner; cards, sidebar and popups are solid and step lighter as they rise (page, sidebar, card #18191c, popups #1f2024); edges are faint white lines; primary buttons are a steel blue (#3d6a9a) between the brand navy and sky; links the brand sky. Each theme keeps the same page and brings its button colour, link colour and a tint on selected rows. Text contrast at computer size: no dark-mode text under WCAG AA.
- On a computer, a floating see-through sidebar. On an iPad or phone, a floating glass dock.
- Cards are part-clear panels with a lit edge. Page headers, toolbars and footers sit on the field: no solid white bands.
- Tabs and filters are a clear track with the current one as a white lit tile: section tabs (Roster, Caseload), a form's tabs, the form builder and code editor, and rows that switch a view (Notifications, People, Dev log).
- Corners: 8px on buttons and fields, 12–14px on cards, 16px on dialogs, the dock and the sidebar. Nothing rounder; pills only for chips, counts and status badges. Round and pill-shaped buttons were squared off across the site, including inside code forms.
- Type: Montserrat semibold for headings, Source Sans 3 for text. Labels are sentence case; the ALL-CAPS labels are gone, including inside code forms.
- The four themes (Lantern, Ocean, Plum, Forest) and the custom colour were re-made as Glass fields, each with a dark version.
- On a computer the colour field drifts, very slowly (added 2026-12-03 at your request). It is off by default on phones and iPads, always still when the device asks for reduced motion, and has a switch: Profile → Appearance → Moving background.

**Screens that were rebuilt, not just re-skinned**

- Sidebar, dock, launcher, account menu, dialogs, side sheets, toasts and the guided-tour popup.
- A command menu (Ctrl K, or the sidebar's search box): search and jump to a screen, form or resident.
- Sign-in, Welcome and Connect Claude: a glass card on the field.
- Home: compact "Start a form" tiles; the Customize panel floats with a gap all round.
- All forms: a floating header; long form names take a second line.
- Roster: the filter is a track sized to its labels; every tab under Roster and Caseload starts at the title's left edge; on a phone a resident's tags drop under the name instead of cutting it.
- Review (and roll call): the card is shorter on a phone and an iPad on its side, so Remove / Skip / Still here sit above the dock without scrolling.
- Calendar: the grid sits in a card; the view switch is a track; in a narrow month the event's name gets the cell.
- Notifications and More on a phone: cards with the page's gutter (they ran edge to edge).
- Admin: the Admin menu is a glass panel with the same lit tile as the sidebar; Dev log tiles, chips and tables fit their cards.
- Profile: theme swatches show each theme's field.

**Basic forms (built in the form builder).** A form is one glass sheet. With pages, or three or more sections, it gets a step list down the side when the sheet is wide (current step a lit tile, finished steps a green tick) and a "Step 2 of 5" bar when it is narrow (phone, iPad upright). Buttons sit in a bar along the foot. The public page and shared-link page use the same sheet. A first and last name on their own share the full row. Pick lists have finger-sized rows on touch devices. In dark mode the signature box is a dark field with pale ink on screen; what is saved is still dark ink on white.

**Code forms (Hot Foods, Event Requests, incident reports and the rest).** Each form's page sits in a glass sheet under its title on a computer and an iPad, and edge to edge on a phone. Inside the form the site's shared stylesheet does the work: colours, type, corners, clear bars and columns, tick boxes, the forms' own tabs and switches, and a soft glass foot bar where a page scrolls under its buttons. That reaches the forms as they are published now, so none of them needs republishing for the new look. Two forms needed a small fix of their own (see "Forms changed in the database").

**Small things that came out of the reviews.** Tab tracks and chip rows too long for the screen fade at the end that has more; a table wider than its card gets a soft shadow on the side that scrolls; dock badges sit beside the icon instead of on it; disabled main buttons are readable in light and dark.

**For whoever builds forms next.** The design brief Claude reads before building a code form (`backend/src/apps/designBrief.ts`) now describes Glass, so new forms come out in this look.

**Removed.** The Style lab (the 13 switchable styles and six redesign concepts) is no longer in the app. It is still in commit `0aafd98` on this branch.

## The status pill

The full-width strips at the top (test site, saving for offline use, offline, viewing as someone, locked to a form) are gone. In their place is one small glass pill that sits on top of the page and takes no room, so nothing moves when a status comes or goes. The `--safe-top: 0px` override on the page area went with the strips.

- **Where it sits: the bottom-left corner.**
  - Computer: at the foot of the sidebar, above your name. With the sidebar folded it is a small dot with a count.
  - iPad: left of the dock, level with it, so it is over no part of the page. Upright, or with many pinned forms, it says less; with no room left (or while viewing as someone) it rides the dock's top edge with its words.
  - Phone: a slim pill riding the dock's top-left edge. It fits between a form's bottom buttons and the dock's icons and covers neither. The right end was ruled out because the Roster and Profile badges are there.
  - With no sidebar or dock on screen (locked to a form, a form with the whole screen, the keyboard up) it floats at the top. On a locked phone it sits at the right of the title's row and the title wraps beside it.
- **What it says.** Each status in a word or two: "Test site", "Saving 12/39" with a ring that fills, "Offline", "3 not uploaded", "Viewing as Avery", "Locked". When there isn't room for every status in words, the first keeps its words and the rest show as icons, so no word is cut in half. Its colour is the most urgent status's.
- **Opening it.** A tap opens a small panel with the full wording and the actions (see what's saved on this device, stop viewing, act as them, switch person). On a computer, resting the pointer on it opens the panel and a click pins it open. Escape or a tap elsewhere closes it. On an iPad the panel opens above the dock.
- **One tap away.** "Stop" (viewing as) and "Show dock" / "Show nav bar" (locked) are buttons on the pill itself.
- **Order.** Entries that failed to upload, or being offline, come first; then viewing as; then locked; then uploading / saving / done; then test site.
- **Test site stays visible.** The amber "Test site" tag is on the pill on every ordinary screen. It is left out only where a form has the whole screen (a resident signing); on a locked device it shows as an icon.
- **Safe areas and motion.** It respects the notch and home-indicator insets, and its opening animation is off under "reduce motion".

Code: `frontend/src/components/shell/StatusPill.tsx` (the pill), `Dock.tsx` and `Sidebar.tsx` (where it sits), `glass.css` (its styles). The old strip files now only supply the wording (`OfflineBar.tsx`, `ViewAs.tsx`, `FormLock.tsx`, `TestSiteBar.tsx`).

## Forms changed in the database (local database only)

| Form | Change | Local draft | Local published | Patch file |
|---|---|---|---|---|
| Hot Foods (`hot-foods`) | `pages/record.tsx`: the left column keeps a gutter on a computer (`desktop:!pl-0` → `desktop:!pl-7`) | revision 7 | version 7 | `design/form-patches/hot-foods.diff` |
| Encounter Events (`encounters`) | `pages/record.tsx`: names on the sign-in tiles wrap to two lines instead of "Hana Kowa…" | revision 5 | version 5 | `design/form-patches/encounters.diff` |

No shared components and no basic forms were changed. Both edits are layout only: no fields, rules or data.

**Other things that exist only in the local database** (none of it leaves this computer):

- The Case management switch is on, so those screens could be checked.
- Two test forms: "Glass test: public (local only)" (`glass-test-public`) and "Glass test: shared by link (local only)" (`glass-test-link`, with one share link).
- An API key named "Glass redesign (local)", used by the tools to read and write local forms.
- Petty Cash settings: a fund switched on for the first site and the first quarter opened, so the report could be filled in.
- Test entries made by the click-throughs: laundry log, Hot Foods meals, an incentive, a content release, an encounter, an event request, one of each incident report, a wellness assessment, a petty cash report, and public and shared-link test entries. About 25 notifications came from those.
- Form tutorials are marked skipped for the local Collin account, so they don't start in the middle of a screenshot.

## What was checked

**Every screen, at every size, in both themes.** 121 screens, 812 pictures across the eight sets; 0 with a console error or sideways scroll. Sizes: computer 1280×800, iPad on its side 1180×820, iPad upright 820×1180, phone 390×844. The full list is in the tables below.

**Click-throughs.** A tool filled in and sent each form through its real page, with typing, taps and a drawn signature. Eight of the nine code forms, a basic form (Laundry Assistance Log), the public page and a shared link all went through to "saved" at all four sizes in light and dark. Petty Cash's guided report did not finish in the final pass (see Known gaps). The status pill was captured in each of its states (plain, opened, offline, viewing as someone, locked) at every size. The click-through pictures come from the build just before the last two small fixes (the Review card's height and the dark-mode grey text); the screens those touch were re-taken afterwards.

**Contrast.** 12,486 pieces of text were measured on the screenshots themselves (glass over a colour field can't be worked out from the stylesheet). 25 fall under WCAG AA, and all 25 are measuring artefacts: white initials on an avatar measured against the card around it, a chip half under a foot bar, a button caught mid-fade. One real problem turned up on the way and is fixed: grey tab labels in dark mode sat at about 4:1 where the field is brightest on a phone.

**Type-check and build.** `tsc --noEmit` passes for the backend and the frontend, and the shared theme copies match (`npm run check:engine`). `next build --webpack` compiles the real worktree. Plain `npm run build` (Turbopack) stops on this Windows computer inside a dependency used for Azure monitoring: `powershell-utils` looks for `powershell.exe` at a path that doesn't resolve. No dependencies were changed in this work and the error is nowhere near the redesign, but I did not confirm that the same thing happens on `main`. The Azure pipeline builds on Linux. Worth one check on your side before a release.

Each ✓ is a picture at `glass-shots/<set>/<screen>.jpg` (and `<screen>__tall.jpg` for the whole of a long page), taken with no console error and no sideways scroll. Sets: `desktop`, `ipad-land`, `ipad-port`, `phone`, each `-light` and `-dark`. A dash means the screen doesn't exist at that size (the editors are computer-only).

### Everyday screens

| Screen (file name) | Address | Computer | iPad wide | iPad tall | Phone |
|---|---|---|---|---|---|
| `calendar` | `/calendar` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `calendar-month` | `/calendar?view=month` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `caseload` | `/caseload` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `caseload-tasks` | `/caseload/tasks` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `caseload-unassigned` | `/caseload/unassigned` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `forms` | `/forms` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `help` | `/help` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `help-article` | `/help/getting-around` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `help-role` | `/help/role/admin` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `home` | `/home` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `more` | `/more` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `notifications` | `/notifications` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `profile` | `/profile` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `resident` | `/tenants/cmwp8qtsw001hbh93af4legy9` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster` | `/roster` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-activity` | `/roster/activity` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-applicants` | `/roster/applicants` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-attendance` | `/roster/attendance` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-checklist` | `/roster/checklist` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-moves` | `/roster/moves` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-overview` | `/roster/overview` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-review` | `/roster/review` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `roster-units` | `/roster/units` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |

### Signing in and the public pages

| Screen (file name) | Address | Computer | iPad wide | iPad tall | Phone |
|---|---|---|---|---|---|
| `connect-claude` | `/connect/claude` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `public-form` | `/p/glass-test-public` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `shared-form` | `/s/ds-rTkwqHHW3pGk_7apCzo4V` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `signin` | `/signin` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `welcome` | `/welcome` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |

### Basic forms (form builder)

| Screen (file name) | Address | Computer | iPad wide | iPad tall | Phone |
|---|---|---|---|---|---|
| `f-content-submission` | `/f/content-submission` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-content-submission-entries` | `/f/content-submission/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-onboarding` | `/f/employee-onboarding` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-onboarding-entries` | `/f/employee-onboarding/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-separation` | `/f/employee-separation` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-separation-entries` | `/f/employee-separation/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-transfer` | `/f/employee-transfer` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-employee-transfer-entries` | `/f/employee-transfer/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-glass-test-link` | `/f/glass-test-link` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-glass-test-link-entries` | `/f/glass-test-link/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-glass-test-link-notifications` | `/f/glass-test-link/notifications` | ✓ light, dark | – | – | – |
| `f-glass-test-link-preview` | `/f/glass-test-link/preview` | ✓ light, dark | – | – | – |
| `f-glass-test-link-share` | `/f/glass-test-link/share` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-glass-test-public` | `/f/glass-test-public` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-glass-test-public-entries` | `/f/glass-test-public/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-high-acuity-case-conference` | `/f/high-acuity-case-conference` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-high-acuity-case-conference-entries` | `/f/high-acuity-case-conference/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-laundry-assistance-log` | `/f/laundry-assistance-log` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-laundry-assistance-log-entries` | `/f/laundry-assistance-log/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-rent-collection` | `/f/rent-collection` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-rent-collection-entries` | `/f/rent-collection/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-unit-inspection` | `/f/unit-inspection` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `f-unit-inspection-entries` | `/f/unit-inspection/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |

### Code forms

| Screen (file name) | Address | Computer | iPad wide | iPad tall | Phone |
|---|---|---|---|---|---|
| `app-content-release-sign` | `/apps/content-release/sign` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-content-release-status` | `/apps/content-release/status` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-encounters-entries` | `/apps/encounters/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-encounters-record` | `/apps/encounters/record` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-encounters-reports` | `/apps/encounters/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-encounters-settings` | `/apps/encounters/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-events-meeting` | `/apps/events/meeting` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-events-new` | `/apps/events/new` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-events-overview` | `/apps/events/overview` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-events-settings` | `/apps/events/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-hot-foods-entries` | `/apps/hot-foods/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-hot-foods-record` | `/apps/hot-foods/record` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-hot-foods-reports` | `/apps/hot-foods/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-hot-foods-settings` | `/apps/hot-foods/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-incentives-entries` | `/apps/incentives/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-incentives-record` | `/apps/incentives/record` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-incentives-reports` | `/apps/incentives/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-inventory-reporting-entries` | `/apps/inventory-reporting/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-inventory-reporting-form` | `/apps/inventory-reporting/form` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-metrocard-pickup-entries` | `/apps/metrocard-pickup/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-metrocard-pickup-form` | `/apps/metrocard-pickup/form` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-metrocard-report-entries` | `/apps/metrocard-report/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-metrocard-report-form` | `/apps/metrocard-report/form` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-pantry-form-entries` | `/apps/pantry-form/entries` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-pantry-form-form` | `/apps/pantry-form/form` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-dashboard` | `/apps/petty-cash/dashboard` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-file` | `/apps/petty-cash/file` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-funds` | `/apps/petty-cash/funds` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-pickups` | `/apps/petty-cash/pickups` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-settings` | `/apps/petty-cash/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-sign` | `/apps/petty-cash/sign` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-petty-cash-spending` | `/apps/petty-cash/spending` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-shelter-incidents-incidents` | `/apps/shelter-incidents/incidents` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-shelter-incidents-report` | `/apps/shelter-incidents/report` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-shelter-incidents-reports` | `/apps/shelter-incidents/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-shelter-incidents-settings` | `/apps/shelter-incidents/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-supportive-incidents-incidents` | `/apps/supportive-incidents/incidents` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-supportive-incidents-report` | `/apps/supportive-incidents/report` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-supportive-incidents-reports` | `/apps/supportive-incidents/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-supportive-incidents-settings` | `/apps/supportive-incidents/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-wellness-assessments-assessments` | `/apps/wellness-assessments/assessments` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-wellness-assessments-new` | `/apps/wellness-assessments/new` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-wellness-assessments-reports` | `/apps/wellness-assessments/reports` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `app-wellness-assessments-settings` | `/apps/wellness-assessments/settings` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |

### Admin

| Screen (file name) | Address | Computer | iPad wide | iPad tall | Phone |
|---|---|---|---|---|---|
| `admin` | `/admin` | ✓ light, dark | – | – | – |
| `admin-ai` | `/admin/ai` | ✓ light, dark | – | – | – |
| `admin-api-keys` | `/admin/api-keys` | ✓ light, dark | – | – | – |
| `admin-app-editor-hot-foods` | `/admin/apps/cmwp8uwaw008gie204dpufaun` | ✓ light, dark | – | – | – |
| `admin-apps` | `/admin/apps` | ✓ light, dark | – | – | – |
| `admin-builder` | `/admin/builder` | ✓ light, dark | – | – | – |
| `admin-builder-editor` | `/admin/builder/cmx6mnbve00yat82zx94re8de` | ✓ light, dark | – | – | – |
| `admin-devlog` | `/admin/devlog` | ✓ light, dark | – | – | – |
| `admin-external-forms` | `/admin/external-forms` | ✓ light, dark | – | – | – |
| `admin-forms` | `/admin/forms` | ✓ light, dark | – | – | – |
| `admin-groups` | `/admin/groups` | ✓ light, dark | – | – | – |
| `admin-import` | `/admin/import` | ✓ light, dark | – | – | – |
| `admin-notifications` | `/admin/notifications` | ✓ light, dark | – | – | – |
| `admin-notifications-look` | `/admin/notifications/look` | ✓ light, dark | – | – | – |
| `admin-notifications-sent` | `/admin/notifications/sent` | ✓ light, dark | – | – | – |
| `admin-notifications-system` | `/admin/notifications/system` | ✓ light, dark | – | – | – |
| `admin-notifications-templates` | `/admin/notifications/templates` | ✓ light, dark | – | – | – |
| `admin-notifications-types` | `/admin/notifications/types` | ✓ light, dark | – | – | – |
| `admin-people` | `/admin/people` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `admin-person-records` | `/admin/people/cmwp8qtnl0002bh9379piy4u0/records` | ✓ light, dark | ✓ light, dark | ✓ light, dark | ✓ light, dark |
| `admin-routing-form` | `/admin/notifications/forms/cmx6mnbve00yat82zx94re8de` | ✓ light, dark | – | – | – |
| `admin-settings` | `/admin/settings` | ✓ light, dark | – | – | – |
| `admin-sign-in` | `/admin/sign-in` | ✓ light, dark | – | – | – |
| `admin-sites` | `/admin/sites` | ✓ light, dark | – | – | – |
| `admin-webhooks` | `/admin/webhooks` | ✓ light, dark | – | – | – |
| `admin-wordpress` | `/admin/wordpress` | ✓ light, dark | – | – | – |

### Click-throughs (the tools fill each form in and send it)

`flow-<form>-<n>-<step>.jpg` in each set's folder is a picture of each step; `x-<state>.jpg` are popups, menus and status states.

**Code forms, filled in and sent through their own pages**

| Flow | Computer light | Computer dark | iPad wide light | iPad wide dark | iPad tall light | iPad tall dark | Phone light | Phone dark |
|---|---|---|---|---|---|---|---|---|
| content-release | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps | ✓ 5 steps |
| encounters | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps | ✓ 7 steps |
| events | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps |
| hot-foods | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps |
| incentives | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps | ✓ 4 steps |
| petty-cash | stopped | stopped | stopped | stopped | stopped | stopped | stopped | stopped |
| shelter-incidents | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps | ✓ 9 steps |
| supportive-incidents | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps | ✓ 8 steps |
| wellness-assessments | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps | ✓ 6 steps |

**Site states and a basic form**

| Flow | Computer light | Computer dark | iPad wide light | iPad wide dark | iPad tall light | iPad tall dark | Phone light | Phone dark |
|---|---|---|---|---|---|---|---|---|
| customize | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a |
| dialogs | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| focus | ✓ | ✓ | n/a | n/a | n/a | n/a | n/a | n/a |
| launcher | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| laundry | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| offline | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| palette | ✓ | ✓ | n/a | n/a | n/a | n/a | n/a | n/a |
| public | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| sidebar | ✓ | ✓ | n/a | n/a | n/a | n/a | n/a | n/a |
| status | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| toast | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| tour | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## Review passes

Six independent reviewers went through the screenshots against the concept pictures and a written brief (`glass-review-brief.md` in the session notes folder), each writing findings without seeing the code. Their full notes are beside it (`review-1` to `review-7`).

| Pass | Set | Findings | Outcome |
|---|---|---|---|
| 1 | Computer, light: everyday screens, Roster, Admin | 5 broken, 21 off-design, 17 polish | fixed, except the items under "Decisions" and "Known gaps" |
| 2 | Computer, light: every form and click-through | 3 broken, 27 off-design, 13 polish | fixed where the site's stylesheet can reach; per-form items are under "Proposals" |
| 4 | iPad, light (both ways up) | 3 broken, 13 off-design, 11 polish | fixed, except the items under "Known gaps" and "Proposals" |
| 5 | Phone, light | 4 broken, 15 off-design, 12 polish | fixed, with the same exceptions |
| 6 | Dark mode: computer and iPad on its side | 0 broken, 12 off-design, 11 polish | fixed, with the same exceptions |
| 7 | Dark mode: phone and iPad upright | 4 broken, 20 off-design, 12 polish | fixed, with the same exceptions |

(Pass 3 was the dark-mode pass that was cut short when usage ran out; passes 6 and 7 replaced it.) The fixes that followed passes 4 to 7 were checked by me in the final pictures and in the browser, not by a second round of reviewers.

The problems worth knowing about, all fixed:

- **Empty radio choices looked filled in.** My own tick-box styling drew every unchosen Yes / No as a solid dot. Found in review, fixed, and re-checked.
- The status pill touched a form's bottom buttons on a phone (now bottom-left and slimmer), and its words were cut in the sidebar ("Viewing a… Tes…").
- Code forms' foot bars were opaque slabs with text ghosting through; their own tabs and switches were still the old style; in dark, a chosen switch was darker than its track.
- Review's three buttons were half under the dock on a phone and an iPad on its side.
- Dark mode: the field read as flat black and the cards as solid slate (the field is now stronger and the cards clearer); the signature box glared; the sign-in button vanished into its card.
- Tables and tab tracks cut off at the edge with nothing to say they scroll.

## Known gaps

- **Petty Cash's guided report.** The tool's Petty Cash run did not reach the end in the final pass: on a computer and a phone it got eight steps in and stopped at a question whose wording depends on the site's figures; on an iPad it didn't find a report to start. Earlier in the day it ran all 13 steps on a computer, before the last changes. Every Petty Cash screen is in the pictures at all sizes, but its guided report has not been proven end to end on an iPad or a phone. (The other forms first stopped at phone and iPad sizes too. That was the tool pressing Save before the button was ready, and not knowing the phone shows a dropdown for the kind of event; with the tool fixed they all pass.)
- **Code forms differ from each other inside.** Each was built separately, so step lists, signature boxes, entry lists and choice buttons are not the same design from form to form. The shared stylesheet brings colours, type, corners, bars, tabs and switches into line, but not their layouts. See Proposals 1.
- **Event Requests on an iPad upright:** the Cancel / Next bar sits about 75px above the foot of its sheet. That is the form's own layout.
- **A code form with little on its page** (the four forms that link to the old forms site, an empty entries list) shows a tall, mostly empty glass sheet on an iPad.
- **Browser date and time boxes** in basic forms and some code forms are the browser's own, at their own widths. See Proposals 3.
- **Form builder at 1280px with the preview open:** the form canvas is squeezed to about 265px. It was like this before; closing the preview fixes it.
- **`/more` on a computer** is the phone's menu page; nothing links to it on a computer.
- **Calendar week view:** the hour lines stop where the scrollbar's lane starts, about 10px short of the card's edge.
- **Home on an iPad:** the two columns end at different heights, leaving a gap under the shorter one.
- **First paint of a code form** can show the fallback font for a moment before Montserrat and Source Sans arrive.
- **Lock a device while a form has the whole screen** (a signing screen): the pill sits top-centre there. Checked in the code and at phone size on an ordinary form page, not on every form's full-screen page.
- **Real devices.** Everything was checked in a desktop browser set to each size, with touch switched on. Blur and scrolling speed on an older iPad, the notch insets, and the on-screen keyboard are the things to try on a real one.
- **The fade on long tab tracks** needs a recent browser (Chrome and Edge now, Safari 26); older ones show the plain cut-off as before.
- **In the screenshots of full-screen incident forms on an iPad upright** a pale strip runs down the right edge. That is the test browser's scrollbar lane; iPads don't draw one.

## Decisions to review

Calls I made without asking, each with the reason. Say which you want changed.

1. **Glass is the only design; the Style lab is gone.** You chose Glass, and keeping 13 styles switchable would have doubled every change. It's still in commit `0aafd98`.
2. **No Lora anywhere.** The brand guide says "sparingly"; no screen called for a serif, so headings are all Montserrat semibold.
3. **Links are a deeper teal (#1D5B74) than the brand teal (#27728C), and grey text is darker.** The brand teal on glass over the colour field fell under the 4.5:1 contrast line.
4. **Every pill and circle button became an 8px rectangle, and ALL-CAPS labels became sentence case, by one site-wide rule.** It also reaches inside code forms. Chips, counts, status badges and avatars stay round.
5. **The sidebar's search box opens a command menu (Ctrl K)** instead of filtering the sidebar in place. It finds screens, forms and residents; the old box only filtered the menu.
6. **The status pill sits bottom-left on every device.** Details above. The alternatives each covered something: top corners have page buttons and the title; bottom-right has toasts on a computer and badges on the dock.
7. **On a locked device the pill shows icons only on a phone** (lock, saving, test site) with "Show dock" in words, so the form's title keeps the room.
8. **"Test site" is hidden only while a form has the whole screen** and the device isn't locked (a resident signing shouldn't be told about test sites). Everywhere else it is always there.
9. **Basic forms get a step list from three sections up**, and the sheet starts at the title's left edge instead of the middle of the page.
10. **Code forms sit in one glass sheet on a computer and iPad** rather than straight on the field. Their own columns and bars only made sense inside a frame; one reviewer in dark mode would rather they sat on the field.
11. **Code forms were restyled from the site's stylesheet, not by editing each form.** It needs no republishing and can't change what a form does. The cost is the differences listed under Known gaps.
12. **A form's answers keep a navy chosen state** (Yes / No tiles, AM / PM), while view switches and filters get the lit tile. An answer has to read more strongly than a view.
13. **Fields keep a darker outline than buttons.** A field's edge has to be findable (3:1); a reviewer found the pair mismatched.
14. **The roster stays one table in one card**, not a card per site as in the concept. With 500+ residents the table scrolls and batches well; the concept's rows also put a button on every row, which changes how the roster works (see Proposals 5).
15. **Home keeps thin rules between rows and cards of unequal height.** The concept has neither; rows of different kinds were hard to tell apart without rules.
16. **The Review card stays solid white** (the cards behind it would show through glass), and its three buttons are rounded squares, not circles.
17. **Charts keep their colours** rather than moving to navy / teal / green only. The current set was checked for telling series apart, including for colour-blind readers.
18. **Blur is used sparingly on phones and iPads:** the dock, popups and a form's foot bar are blurred; cards are clear without blur, so long lists stay smooth on an older iPad.
19. **Dark mode's signature box is shown inverted** (dark field, pale ink) while the saved picture stays dark ink on white.
20. **Dark mode was made lighter and clearer after review:** stronger colour pools, clearer cards, a brighter lit edge, and paler grey text so it holds its contrast on the field.
21. **Phone screens under Roster and Caseload have no page title above the tabs**, as before. The concept has one; it costs a row.
22. **Small non-design tidy-ups that came with the layout work:** a site's entity name is hidden in Admin → Sites when it only repeats the site's name; in a narrow month view the event's time is dropped from the cell (it is in the day list and the tooltip); the dev-only "N" badge moved to the bottom right.
23. **The moving background** (your request, 2026-12-03). My calls: on by default on a computer only; off on phones and iPads unless switched on, because the blurred dock has to redraw whenever the field moves and that costs battery on a device left open all shift. One loop takes 84 seconds for half the pools and 118 for the rest, and no pool travels more than 7% of the screen. It moves about six times a second rather than sixty, which the eye can't tell at that speed. The choice is kept per device, like dark mode. Checked: it runs on a computer in light and dark, stays off at iPad and phone sizes, and stays still under "reduce motion". Not measured: what it costs in processor or battery on a real machine.

## Proposals

Things that would change a form's fields, rules or data, or how a screen works. None of these was done.

1. **Bring the code forms' insides into one design** by moving their step lists, signature boxes, entry lists and choice buttons onto the shared components. It means editing and re-releasing each of the nine forms.
2. **Show dates as "Dec 2, 2026" and money as "$12.50" in entries lists.** They show as `2026-12-02` and `$12.5` now. The same formatter feeds emails and merge tags, so changing it changes those too.
3. **Replace the browser's date and time boxes with the app's own pickers** in basic forms. It changes how those answers are entered.
4. **Event Requests and both incident reports:** "Point of contact" / "Prepared by" put name, email and phone on one row, so the email is cut off on an iPad. Giving email its own row is a change to those forms.
5. **Roster in the concept's style:** a card per site, compact rows with "Still here" / "Open" on each row, and the controls folded into two rows.
6. **Home's "Needs your attention":** one quiet arrow per row and icons coloured by kind, instead of a button on every row.
7. **Encounter Events:** the "Save encounter" button is green; the other forms' main buttons are navy.
8. **Hot Foods entries on a phone:** the entry card runs edge to edge while the filters above it have a gutter.
9. **Form builder:** open with the preview closed on a window under about 1440px, so the canvas isn't squeezed.

## Releasing it later

Nothing here is released. When you want it on Azure dev:

1. The code is all on `feature/style-lab`. The first commit on the branch (`0aafd98`) is the Style lab checkpoint and the Glass commits follow it; merging the branch brings the net result (Style lab removed, Glass in).
2. After it deploys, published code forms pick up the look by themselves.
3. Make the two one-line form edits on Azure dev by hand from the patch files, check them, and publish. Your sync carries them to production.
4. The local test forms, API key and test entries stay in the local database; nothing needs cleaning up elsewhere.

## Tools left in the repo

`design/glass-tools/`: `shoot.mjs` (every screen at every size and theme), `flows.mjs` and `appflows.mjs` (click-throughs), `contrast.mjs` + `contrast.py` (text contrast measured on the picture), `sheet.py` (contact sheets), `checked.py` (the tables above), `forms.mjs` (read and write local forms only), `preview-build.sh` (a production build of a copy, served on 5235). They refuse any address that isn't `localhost`. Screenshots are in `glass-shots/` (not committed).
