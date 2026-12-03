# Glass redesign: report

Branch `feature/style-lab`, in `C:\Users\CollinFalkowski\Desktop\LCS_Forms-styles`. Local commits only.
**Nothing was pushed, merged or deployed, and nothing was written through the production or Azure dev form tools.** `FORM_BACKUP_REPO` is still blank in `backend/.env`.

## How to try it

1. Open **http://localhost:5233** (the site) while the local backend is on 4233. If they aren't running, start `styles-backend` and `styles-frontend` from `.claude/launch.json` in the `LCS_Forms` folder.
2. Sign in with the local sign-in. The local database is `lcs_forms_design`, a copy with made-up residents.
3. To see it as an iPad or a phone on the computer, open the browser's device toolbar and pick a size; the site switches to the dock by itself on a touch device. To force it from the address bar's console: `window.name = "lcs-device:tablet"` (or `phone`), then reload. Clear it with `window.name = ""`.
4. Dark mode and the four colour themes are on **Profile → Appearance**.
5. If a code form looks like the old design, press Ctrl+F5 once: the browser can hold on to the old stylesheet for forms.

Things worth opening first: Home, Roster, a resident, All forms, Calendar, a basic form (Laundry Assistance Log, Unit Inspection), Hot Foods, Event Requests, an incident report, Admin → People, and Profile (themes, dark mode). On an iPad or phone size: the dock, the launcher (All forms), and the status pill at the bottom left.

## What changed

**The look, everywhere.** Glass is now the site's only design. It is built into the site's own colours, type and shapes, so every screen and every form takes it without being styled one by one:

- A soft colour field (sky, teal, green and navy pools) behind everything; a deep navy field in dark mode.
- On a computer, a floating see-through sidebar. On an iPad or phone, a floating glass dock.
- Cards are part-clear panels with a lit edge. Page headers, toolbars and footers sit on the field: no solid white bands.
- Tabs and filters are a clear track with the current one as a white lit tile. This includes section tabs (Roster, Caseload), a form's tabs, the form builder and code editor, and rows that switch a view (Notifications, People, Dev log).
- Corners: 8px on buttons and fields, 12–14px on cards, 16px on dialogs, the dock and the sidebar. Nothing rounder; pills only for chips, counts and status badges. Round and pill-shaped buttons were squared off across the site, including inside code forms.
- Type: Montserrat semibold for headings, Source Sans 3 for text. Labels are sentence case; the ALL-CAPS labels are gone, including inside code forms.
- The four themes (Lantern, Ocean, Plum, Forest) and the custom colour were re-made as Glass fields, each with a dark version.

**Screens that were rebuilt, not just re-skinned**

- Sidebar and dock, the launcher, the account menu, dialogs, side sheets, toasts and the guided-tour popup.
- A command menu (Ctrl K, or the sidebar's search box): search and jump to a screen, form or resident.
- Sign-in, Welcome and Connect Claude: a glass card on the field.
- Home: compact "Start a form" tiles; the Customize panel floats with a gap all round.
- All forms: a floating header; long form names take a second line.
- Roster: the filter is a track sized to its labels; every tab under Roster and Caseload starts at the title's left edge.
- Calendar: the grid sits in a card; the view switch is a track.
- Admin: the Admin menu is a glass panel with the same lit tile as the sidebar; Dev log tiles, chips and tables fit their cards.
- Profile: theme swatches show each theme's field.

**Basic forms (built in the form builder).** A form is one glass sheet. With pages, or three or more sections, it gets a step list down the side when the sheet is wide (current step a lit tile, finished steps a green tick) and a "Step 2 of 5" bar when it is narrow (phone, iPad portrait). Buttons sit in a bar along the foot. The public page and shared-link page use the same sheet. A first and last name on their own now share the full row.

**Code forms (Hot Foods, Event Requests, incident reports and the rest).** Each form's page sits in a glass sheet under its title on a computer and iPad, and edge to edge on a phone. Inside the form, the shared stylesheet does the work: colours, type, corners, the clear bars and columns, tick boxes, tabs and switches. That reaches the forms as they are published now, so none of them needs republishing for the new look. Two forms needed a small fix of their own (see "Forms changed in the database").

**The status pill** has its own section below.

**For whoever builds forms next.** The design brief that Claude reads before building a code form (`backend/src/apps/designBrief.ts`) now describes Glass, so new forms come out in this look.

**Removed.** The Style lab (the 13 switchable styles and six redesign concepts) is no longer in the app. It is still in commit `0aafd98` on this branch.

## The status pill

The full-width strips at the top (test site, saving for offline use, offline, viewing as someone, locked to a form) are gone. In their place is one small glass pill that sits on top of the page and takes no room, so nothing moves when a status comes or goes. The `--safe-top: 0px` override on the page area was removed with the strips.

- **Where it sits: the bottom-left corner.**
  - Computer: at the foot of the sidebar, above your name. With the sidebar folded it is a small dot with a count.
  - iPad: left of the dock, level with it, so it is over no part of the page. In portrait, or with many pinned forms, it says less; with no room left it rides the dock's top edge.
  - Phone: a slim pill riding the dock's top-left edge. It sits below a form's bottom buttons and above the dock's icons, clear of both (the right end was ruled out because the Roster and Profile badges are there).
  - When there is no sidebar or dock on screen (locked to a form, a form with the whole screen, the keyboard up) it floats at the top. On a locked phone it sits at the right of the title's row and the title wraps beside it.
- **What it says.** Each status in a word or two: "Test site", "Saving 12/39" with a ring that fills, "Offline", "3 not uploaded", "Viewing as Avery", "Locked". When there isn't room for every status in words, the first one keeps its words and the rest show as icons, so no word is ever cut in half. Its colour is the most urgent status's.
- **Opening it.** A tap opens a small panel with the full wording and the actions (see what's saved on this device, stop viewing, act as them, switch person). On a computer, resting the pointer on it opens the panel; a click pins it open. Escape or a tap elsewhere closes it.
- **One tap away.** "Stop" (viewing as) and "Show dock" / "Show nav bar" (locked) are buttons on the pill itself.
- **Order.** Entries that failed to upload or being offline come first, then viewing as, then locked, then uploading / saving / done, then test site.
- **Test site stays visible.** The amber "Test site" tag is always on the pill on every ordinary screen. It is left out only where a form has the whole screen (a resident signing), unless the device is locked, where it shows as an icon.
- **Safe areas and motion.** It respects the notch and home-indicator insets, and its opening animation is off under "reduce motion".

Code: `frontend/src/components/shell/StatusPill.tsx` (the pill), `Dock.tsx` and `Sidebar.tsx` (where it sits), `glass.css` (its styles). The old strip components now only supply the wording (`OfflineBar.tsx`, `ViewAs.tsx`, `FormLock.tsx`, `TestSiteBar.tsx`).
