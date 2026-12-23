// GENERATED from backend/src/apps/sdk.d.ts by `npm run sync:engine` (backend). Do not edit here.
/**
 * Lantern code forms — the SDK.
 *
 * A code form is a small project: pages (React, run in a sandboxed frame in
 * the browser), optional server code (run in a sandbox on the server), styles
 * and a manifest (form.json). These are the modules its code can import.
 * Nothing else is importable: pages reach data only through @lcs/sdk, always
 * as the person using the form and within their permissions.
 *
 *   react, react/jsx-runtime      React 19
 *   @lcs/sdk                      data, the person, navigation, offline queue
 *   @lcs/ui                       the app's own components (identical look)
 *   @lcs/charts                   the app's chart components
 *   lucide-react                  icons
 *   @lcs/server                   (server/*.ts only) hooks, actions, the database
 *
 * Styling: Tailwind classes with the app's tokens (bg-surface, text-ink,
 * text-muted, border-hairline, bg-navy, rounded-card, …) work in any page, plus
 * styles.css. Dark mode and the person's theme follow the app automatically.
 */

declare module "@lcs/sdk" {
  export interface User {
    id: string;
    name: string;
    email: string;
    roleKey: string;
    roleName: string;
    permissions: string[];
    /** Null = every site (admins); otherwise the site ids they're assigned. */
    siteIds: string[] | null;
    /**
     * Filling the form in through someone's share link, not signed in (form.json "shareLink"):
     * id and email are "", name is "Guest", roleKey "guest", and siteIds are the sites of whoever
     * shared the link. Only the shareLink page opens; entries can't be read back.
     */
    guest?: boolean;
    /** With guest: whose link it is. */
    sharedBy?: { id: string; name: string };
  }

  export interface AppContext {
    user: User;
    form: { id: string; slug: string; title: string; version: number; draft: boolean };
    /** The page being shown (its id from form.json) and its URL parameters. */
    page: string;
    params: Record<string, string>;
    /** Pages this person can open, in tab order. */
    pages: { id: string; label: string }[];
    online: boolean;
    /** "YYYY-MM-DD" in New York, where Lantern's sites are. */
    today: string;
    /** What the form is being used on — the real window, not the frame. */
    device: Device;
    /** The language the page is shown in ("en", "es"…): see useLanguage. */
    lang: string;
    /** The languages the form offers (form.json "languages" that the site has on), its own first. */
    languages: Language[];
  }

  /** A language on the site: "es", "Spanish", "Español". */
  export interface Language {
    code: string;
    /** In English. */
    name: string;
    /** In itself: what the language switch shows. */
    native: string;
    /** "rtl" for Arabic, Urdu…: the frame is laid out right to left. */
    dir: "ltr" | "rtl";
  }

  /**
   * The form in other languages. List them in form.json — "languages": ["en", "es"], the form's own
   * first — and put each other one's words in lang/<code>.json: { "Save": "Guardar", "Hello {name}":
   * "Hola {name}" }. Write every word the page shows through t(): t("Save") is "Guardar" while the
   * page is in Spanish, and "Save" whenever the file has no words for it. {name}s are filled from
   * vars: t("Hello {name}", { name: user.name }). The site puts a language switch on the form and
   * opens it in the language on the person's Profile when the form has it; setLanguage changes it
   * from the page (a "Español" button for a resident). Entries record the language they were filled
   * in. Answers you store should be values ("yes", "late_rent"), not the words shown, so an entry
   * reads the same whichever language it was filled in. The MCP's get_form_translation /
   * set_form_translation find every t("…") text and fill the file.
   */
  export function useLanguage(): {
    lang: string;
    languages: Language[];
    dir: "ltr" | "rtl";
    setLanguage(code: string): void;
    t(text: string, vars?: Record<string, string | number>): string;
  };

  /** t() outside a component, in the language shown now (a component re-renders on a switch only through useLanguage). */
  export function t(text: string, vars?: Record<string, string | number>): string;

  /**
   * phone: a touch device with a short side under 600px, or any window under 768px.
   * tablet: any other touch device (iPads). desktop: everything else.
   * Inside a page, Tailwind's sm: md: lg: xl: and portrait: / landscape: follow this
   * window (not the frame), exactly as on the app's own screens, and there are
   * phone: tablet: desktop: variants too. form.json "views" can give a page a whole
   * different file per kind of device.
   */
  export interface Device {
    kind: "phone" | "tablet" | "desktop";
    orientation: "portrait" | "landscape";
    width: number;
    height: number;
    touch: boolean;
    /** Breakpoints the window is at or past: ["sm", "md", "lg"]. */
    breakpoints: string[];
  }

  /** The device, as a React hook (re-renders on rotate and resize). */
  export function useDevice(): Device;

  /** The context, as a React hook (re-renders on navigation / going offline). */
  export function useApp(): AppContext;

  export const app: {
    context(): Promise<AppContext>;
    /** Switch to another page of this form, with URL parameters. */
    navigate(page: string, params?: Record<string, string>): void;
    /** Change this page's URL parameters without a reload (filters, selection). */
    setParams(params: Record<string, string>): void;
    toast(message: string, tone?: "success" | "error"): void;
    /**
     * Full screen while a multi-step report is filled in: on a phone or tablet the site hides its
     * dock and this form's tabs, so the page has the whole screen. Show your own way out (a close
     * button) and your Next. `focus(false)` gives them back; leaving the page does too. Nothing
     * happens on a computer. Older sites lack it: call it as `app.focus?.(true)`.
     */
    focus?(on: boolean): void;
    /** Hand the person a file to save. Content is text, or base64 with `base64: true`. */
    download(filename: string, content: string, opts?: { mime?: string; base64?: boolean }): void;
    /**
     * Print. With no spec, the browser prints the page as it is (fine for a simple page; charts and
     * dark mode don't print well). With a spec, the PDF that app.export would make is printed instead —
     * charts redrawn for paper — in the browser's print dialog, as the app's own reports do.
     */
    print(spec?: Omit<ExportSpec, "format">): Promise<void>;
    /**
     * An Excel workbook, a PDF or a CSV of what the page shows, made on the server in the app's own
     * export style: a title, optional headline numbers, charts (PDF), and one or more tables (CSV: the
     * first one). Up to 12 tables and 20,000 rows each. Every export is recorded in the audit log.
     */
    export(spec: ExportSpec): Promise<void>;
    /**
     * Open the app's Export dialog for this form's entries: every entry (not just the loaded page) as a PDF
     * (each entry as its paper form when form.json has "pdf", else as labelled boxes), Excel or CSV. What the
     * dialog offers is form.json "export" (dates, sites, mine, search, voided, the form's own filters,
     * formats, print). Start it from what the list page has picked: from / to as YYYY-MM-DD ("" = no limit),
     * sites as site codes (empty = all their sites), mine, search, voided, and filters by export.filters id
     * (a value or values; true for a check filter). Wire it to the page's Export button
     * (@lcs/components/ExportControls does, given `entries`). Not on a share link or in the editor's preview.
     */
    exportEntries(preset?: { from?: string; to?: string; sites?: string[]; mine?: boolean; search?: string; voided?: boolean; filters?: Record<string, string | string[] | boolean> }): Promise<void>;
    /** Open another part of the Lantern app (e.g. "/tenants/<id>") in the main window. */
    openApp(path: string): void;
    /**
     * Open an outside page (e.g. the old Gravity Forms page this form stands in for) in a new tab. Only
     * https:// links starting with one of form.json "links" open; others are refused. Call it from a tap
     * (a button's onClick): if the browser blocks the new tab, the app shows its own "Open" button instead.
     */
    openLink(url: string): void;
  };

  export interface ExportSpec {
    format: "xlsx" | "pdf" | "csv";
    filename: string;
    title: string;
    subtitle?: string;
    stats?: { label: string; value: string | number }[];
    sheets: {
      /** Sheet tab / section name (31 characters at most). */
      name: string;
      /** type: text (default), number, date ("YYYY-MM-DD" or ISO), datetime (ISO, shown in New York time). width: in Excel characters, 2–120 (the PDF splits the page in the same proportions). */
      columns: { key: string; label: string; type?: "text" | "number" | "date" | "datetime"; width?: number }[];
      /** Objects keyed by column key. Arrays and objects are written as text. */
      rows: Record<string, unknown>[];
      /**
       * Excel only: a Total row under the table summing each number column. Every Excel sheet is a
       * table with sort and filter buttons, and the Total row follows the filter: filter a site and it
       * totals that site. Give a sheet one row per thing (site, meal type, day) for the most ways to cut it.
       */
      totals?: boolean;
    }[];
    /** PDF: landscape (default when a table has more than 5 columns and there are no charts). */
    landscape?: boolean;
    /**
     * PDF only: charts drawn above the tables, in order, in the app's chart style — the same kinds as
     * @lcs/charts. Colors: a palette slot (0-7, null = "Other" gray, as slotColor), a siteType
     * ("supportive" | "shelter" | "other", as siteTypeOf), or a hex color ("#2c3453").
     */
    charts?: ExportChart[];
    /** PDF only: false leaves the tables out (a report whose charts say it all). Excel and CSV always have them. */
    pdfTables?: boolean;
    /**
     * PDF only: records laid out as their paper form (up to 25), each from a new portrait page, after
     * any tables. A PDF of documents alone needs no sheets (pass []) and has no report header: each
     * document has its own title block. Keep the whole spec under 5 MB (signature images count).
     */
    documents?: ExportDocument[];
  }

  /**
   * One record as its paper form: a title block, then blocks top to bottom.
   * style "lantern" (default) is the app's paper style (shaded bars and boxes). style "official" copies an
   * agency's printed form: black on white, Helvetica (Arial's metrics), bordered cells that touch with the label
   * inside, a logo and form number at the top, the title bold and centred — for a record that must look like
   * the agency's own form (a DHS incident report, a DHS-31 notice). Every block works in both styles.
   */
  export interface ExportDocument {
    title: string;
    style?: "lantern" | "official";
    /** Official: a logo at the top (PNG/JPEG data: URL, under 400 KB), logoWidth points wide (default 150). */
    logo?: string;
    logoWidth?: number;
    logoAlign?: "left" | "center";
    /** Official: the form's number at the top right, small ("DHS-31 (E) 06/04/2019"). */
    formNumber?: string;
    /** Official: the title's size in points (default 13.5). */
    titleSize?: number;
    /** Right of the title, in small capitals (e.g. "Lantern Community Services"). Lantern style. */
    org?: string;
    /** Italic line under the title. */
    intro?: string;
    /** In red under the title, e.g. "VOIDED". */
    stamp?: string;
    /** Left of each of its pages' footers. */
    footer?: string;
    blocks: ExportDocumentBlock[];
  }

  /** A signature line: label under it (caption "below") or before it ("left"); value / image written on it. */
  export interface ExportSignature {
    label?: string;
    value?: string;
    /** A signature, as a PNG/JPEG data: URL. */
    image?: string;
    width?: number;
  }

  export type ExportDocumentBlock =
    /** A shaded bar: "1.  VISIT INFORMATION" on the left, an italic note on the right.
     *  Official: bold words with the note after them in bold italic ("DHS REVIEW: To be completed by DHS Staff"). */
    | { type: "section"; title: string; note?: string }
    /** One row of labelled boxes. width: share of the row (default 1). lines: the box's minimum
     *  height in lines (it grows to fit). image: a signature, as a PNG/JPEG data: URL, drawn in the box.
     *  Official: bordered cells that touch (rows stack into a grid), the label inside above the value. */
    | { type: "fields"; fields: { label?: string; value?: string; width?: number; lines?: number; image?: string }[] }
    /** Every option with a check box, the checked ones ticked. Each inner array is one printed line.
     *  inline: the label starts the first line ("Was the client present?  [ ] Yes  [X] No"). */
    | { type: "choices"; label?: string; rows: string[][]; checked: string[]; strong?: boolean; inline?: boolean }
    /** An italic line of guidance. */
    | { type: "note"; text: string }
    /** A paragraph: text, or runs of bold / italic / underlined text (underline a filled-in blank:
     *  [{ text: "On " }, { text: "  12/09/2026  ", underline: true }, { text: " at …" }]). size in points.
     *  check: a check box in front of the paragraph, ticked when true (a notice's "check one" options). */
    | { type: "text"; text?: string; runs?: { text: string; bold?: boolean; italic?: boolean; underline?: boolean }[]; size?: number; align?: "left" | "center" | "right"; indent?: number; check?: boolean | null }
    /** One printed line of "Label: value" pairs without boxes, each wrapping in its share (width) of the line —
     *  a CARES print-out's header ("Incident Date: 12/09/2026   Incident Time: 3:15 PM"). strong: bold labels.
     *  underline: each value on a line to the end of its share, as a filled-in blank ("Shelter Name: ______"),
     *  one line each; an item with no label or value is then empty space. */
    | { type: "pairs"; items: { label?: string; value?: string; width?: number }[]; size?: number; strong?: boolean; underline?: boolean }
    /** A bordered table: a header row (bold; header "shaded" fills it gray, "none" leaves it out), then rows of
     *  cells; a row { section: "UNIT INTERIOR" } is a bold line across every column. minRows pads it with empty
     *  rows; lines: each row's height in lines, at least. The header repeats on each new page. */
    | { type: "table"; columns: { label?: string; width?: number; align?: "left" | "center" | "right" }[]; rows: (string[] | { section: string })[]; minRows?: number; lines?: number; size?: number; header?: "plain" | "shaded" | "none" }
    /** Rows of signature lines (up to 4 a row). caption "below" (default) prints each label under its line
     *  ("Staff Signature"); "left" before it ("Date: ______"). title: a bordered box under a gray title bar; a row
     *  { title } is another gray bar inside the same box (a DHS-31's two staff sections). An item with no label,
     *  value or image is empty space. */
    | { type: "signatures"; title?: string; caption?: "below" | "left"; rows: (ExportSignature[] | { title: string })[]; size?: number }
    /** Ruled lines with the text written on them, at least count lines ("Comments: ______"). */
    | { type: "lines"; label?: string; value?: string; count?: number; size?: number }
    /** A line across the page (weight in points, default 1). */
    | { type: "rule"; weight?: number }
    /** Empty space, in points (default 12). */
    | { type: "space"; points?: number }
    /** Carry on from the top of a new page. */
    | { type: "pageBreak" };

  /** A color for an exported chart: a palette slot, a site type, or a hex color. */
  export type ExportColor = { slot: number | null } | { siteType: string } | { color: string };

  export type ExportChart =
    /** DailyBars: stacked bars per day. parts: { [series.key]: count }; meals is the bar's total. */
    | { type: "dailyBars"; title: string; data: { day: string; meals: number; parts: Record<string, number> }[]; series: { key: string; name: string; slot: number | null }[] }
    /** RankedBars: horizontal bars, biggest first as given. legend names every color used. */
    | { type: "rankedBars"; title: string; unit: string; rows: ({ name: string; value: number; note?: string } & Partial<ExportColor>)[]; limit?: number; legend?: ({ label: string } & ExportColor)[] }
    /** HeatGrid: 7 rows (Sunday first) × 24 hours, as the HeatGrid chart. */
    | { type: "heatGrid"; title: string; note?: string; unit?: string; heat: number[][] };

  export interface Site {
    id: string;
    code: string;
    name: string;
    siteType: string;
    latitude: number | null;
    longitude: number | null;
    geofenceMeters: number | null;
  }

  export interface Resident {
    id: string;
    siteId: string;
    name: string;
    firstName: string;
    lastName: string;
    preferredName: string | null;
    unit: string | null;
    /** "YYYY-MM-DD", or null. */
    moveInDate: string | null;
    /** Last form activity about them (ISO), or null. */
    lastActivityAt: string | null;
    /** Quiet past their site's check-in window (the roster's Review queue). */
    needsAttention: boolean;
    /** Flagged High Acuity on their roster page (the CSH High Acuity Pilot). */
    highAcuity: boolean;
    /** Shelter residents: their DHS CARES number (digits), the client's ID on DHS forms. Null if none is on file. */
    caresId: string | null;
    /** Shelter residents: their bed, beside the unit. Null if none is on file. */
    bed: string | null;
  }

  /** One resident in full, with their recent activity (needs roster access, like their roster page). */
  export interface ResidentDetail extends Omit<Resident, "needsAttention"> {
    site: { code: string; name: string } | null;
    status: "active" | "archived";
    moveOutDate: string | null;
    notes: string | null;
    needsAttention: boolean;
    /** Newest first, up to 25: forms filled about them, check-ins. */
    activities: { source: string; label: string | null; occurredAt: string; recordedBy: string | null }[];
  }

  export const roster: {
    /**
     * Sites this person can use. Office sites (siteType "office", the Main Office: no roster) only when
     * the form's editor has "Include the Main Office" on, and then for everyone using the form.
     */
    sites(): Promise<Site[]>;
    /** Active residents at a site (code) — the device's own copy, so it's instant and works offline. */
    residents(siteCode: string): Promise<Resident[]>;
    resident(id: string): Promise<ResidentDetail>;
    /** Open the resident's roster page in the app. */
    open(id: string): void;
  };

  export interface Entry<T = Record<string, unknown>> {
    id: string;
    data: T;
    site: { id: string; code: string; name: string } | null;
    tenantId: string | null;
    occurredAt: string;
    createdAt: string;
    createdById: string | null;
    createdByName: string;
    status: "active" | "voided";
    overrideReason: string | null;
    voidReason: string | null;
    voidedByName: string | null;
    voidedAt: string | null;
    source: string;
    clientId: string | null;
    /** The kind of device it was filled on (recorded for every entry made from a page), or null. */
    deviceKind: "phone" | "tablet" | "desktop" | null;
    /** Seconds from the person's first tap or keystroke on the page to saving it (since the page opened or the last save), or null. */
    fillSeconds: number | null;
    updatedAt: string;
    /** Who last edited it (entries.update), or null. */
    updatedByName: string | null;
  }

  /** One thing that happened to an entry after it was made. `changes` values are cut short past 500 characters. */
  export type EntryHistoryItem = { at: string; byName: string } & (
    | { kind: "edit"; reason: string | null; changes: { field: string; from: unknown; to: unknown }[] }
    | { kind: "void"; reason: string }
    | { kind: "restore" }
  );

  export type UpdateResult<T> =
    | { status: "saved"; entry: Entry<T> }
    /** The server's beforeUpdate refused it. */
    | { status: "invalid"; errors: Record<string, string>; message: string };

  export interface EntryQuery {
    /** Site code(s). Omit for every site this person can see. */
    site?: string | string[];
    tenantId?: string;
    /** "YYYY-MM-DD" (New York day, inclusive) or an ISO time. */
    from?: string;
    to?: string;
    status?: "active" | "voided" | "all";
    /** Matches anywhere in the entry's data or who made it. */
    search?: string;
    /** Only entries this person made (allowed even without read access). */
    mine?: boolean;
    /** Only these top-level data fields (leave out big ones like signatures in lists). */
    fields?: string[];
    order?: "newest" | "oldest";
    limit?: number;
    offset?: number;
  }

  export interface NewEntry<T> {
    data: T;
    /** Site code. */
    site?: string;
    /** Roster id of the resident it's about (logs roster activity). */
    tenantId?: string;
    /** When it happened, ISO. Defaults to now; clamped to now. */
    occurredAt?: string;
    /** Your id for this entry, so a retry never saves twice. Made for you if omitted. */
    clientId?: string;
    /** A reason, when the server's rules said this needs an override. */
    override?: string;
  }

  export type CreateResult<T> =
    | { status: "saved"; entry: Entry<T> }
    /** offline: kept on the device; uploads when the connection is back. */
    | { status: "queued"; clientId: string }
    /** The server's rules (server/index.ts beforeCreate) want a reason: resend with `override`. */
    | { status: "needs_override"; problems: string[] }
    | { status: "invalid"; errors: Record<string, string>; message: string };

  export const entries: {
    list<T = Record<string, unknown>>(query?: EntryQuery): Promise<{ items: Entry<T>[]; total: number }>;
    get<T = Record<string, unknown>>(id: string): Promise<Entry<T>>;
    /**
     * Save an entry. With `offline: true` it's queued on the device first and
     * uploaded in the background — safe to call with no signal. If the server
     * then wants an override, `offlineOverride` is used as the reason.
     */
    create<T = Record<string, unknown>>(entry: NewEntry<T>, opts?: { offline?: boolean; offlineOverride?: string }): Promise<CreateResult<T>>;
    /**
     * Replace an entry's data (online only). Allowed for form.json entries.edit roles (default: admins and
     * developers), or for its maker within entries.editOwnMinutes. Every change is kept: see history().
     * New photos in the data are attached; the server's beforeUpdate can refuse or rewrite.
     */
    update<T = Record<string, unknown>>(id: string, data: T, opts?: { reason?: string }): Promise<UpdateResult<T>>;
    /** Edits (with what changed), voids and restores, oldest first. */
    history(id: string): Promise<EntryHistoryItem[]>;
    /** Void with a reason (roles in form.json entries.void, or your own entry within the undo window). */
    void(id: string, reason: string): Promise<void>;
    restore(id: string): Promise<void>;
  };

  /** One day's showing of a calendar event (a repeating event has one per day it falls on). */
  export interface CalendarOccurrence {
    /** Unique per occurrence. */
    key: string;
    eventId: string;
    /** The day the series puts it on — pass it as `date` to change just this one. */
    date: string;
    title: string;
    description: string | null;
    location: string | null;
    categoryId: string | null;
    allSites: boolean;
    sites: { code: string; name: string }[];
    allDay: boolean;
    startDate: string;
    /** "HH:MM", New York; null when all day. */
    startTime: string | null;
    endDate: string;
    endTime: string | null;
    repeats: boolean;
    repeatText: string | null;
    changed: boolean;
    /** This person may change or remove it. */
    canEdit: boolean;
    teamsJoinUrl: string | null;
    /** Waiting on approval in the form that put it there (shown "Needs approval"; not in Outlook yet). */
    pending: boolean;
    /** The code form that owns it (open /apps/<slug>) and that form's reference for it, e.g. a request's entry id. */
    source: { slug: string; title: string; ref: string | null } | null;
    /** The room it books (the Main Office's conference rooms), if any. */
    room: { id: string; name: string; siteName: string } | null;
  }

  /** A repeat rule. Weekdays: 0 = Sunday … 6 = Saturday. */
  export interface CalendarRepeat {
    freq: "daily" | "weekly" | "monthly" | "yearly";
    interval: number;
    weekdays?: number[];
    monthDay?: { kind: "day"; day: number } | { kind: "nth"; nth: 1 | 2 | 3 | 4 | 5 | -1 | -2; of: number | "day" | "weekday" | "weekend" };
    months?: number[];
    end: { kind: "never" } | { kind: "count"; count: number } | { kind: "until"; date: string };
  }

  export interface CalendarEventInput {
    title: string;
    description?: string | null;
    location?: string | null;
    categoryId?: string | null;
    /** For every site (Admins only), or for siteIds (site ids from roster.sites(), every one the person's). */
    allSites: boolean;
    siteIds?: string[];
    allDay: boolean;
    startDate: string;
    startTime?: string | null;
    endDate: string;
    endTime?: string | null;
    recurrence?: CalendarRepeat | null;
    /** Give it a Teams link in Outlook. */
    teamsMeeting?: boolean;
    /**
     * The room it books (a CalendarRoom id, at one of its sites), or null for no room / Other. Left out
     * on a change, the room stays. Two events can't book one room at the same time: a save that would
     * fails with what's in the way (check first with ctx.calendar.rooms). The calendar screens ask for
     * one whenever a site with rooms is chosen; a form decides for itself whether to require it.
     */
    roomId?: string | null;
  }

  /** A room calendar events book (the Main Office's conference rooms), and whether it's free for the times asked about. */
  export interface CalendarRoom {
    id: string;
    name: string;
    site: { id: string; code: string; name: string };
    /** Free at every occurrence from today on (two years ahead for one that repeats forever); null when no times were given or they don't make sense yet. */
    free: boolean | null;
    /**
     * The first thing in the way when it isn't free. title and eventId are null when the person can't
     * see that event on the calendar. text: "Tue, Dec 8, 2pm – 3pm". outlook: booked straight in the
     * room's own Outlook calendar (someone invited the room), not on this calendar.
     */
    booked: { title: string | null; pending: boolean; eventId: string | null; outlook: boolean; allDay: boolean; startDate: string; startTime: string | null; endDate: string; endTime: string | null; text: string } | null;
  }

  /**
   * The site calendar (/calendar), as this person sees it: events for every site plus their own sites'.
   * Adding, changing and removing need the person's own calendar rights (Admin, or the calendar editor
   * switch for their own sites) and don't work in the draft preview. Changes go to Outlook like any other.
   */
  export const calendar: {
    /** Occurrences from `from` to `to` (days, inclusive, at most a year). `site`: codes; omit for all of theirs. */
    events(q: { from: string; to: string; site?: string | string[] }): Promise<CalendarOccurrence[]>;
    /** Event kinds, with their chart palette slot (slotColor in @lcs/charts). */
    categories(): Promise<{ id: string; name: string; colorSlot: number }[]>;
    /** One whole series (its repeat rule, sites, who made it). */
    event(id: string): Promise<CalendarEventInput & { id: string; canEdit: boolean; repeatText: string | null; createdByName: string; pending: boolean; source: CalendarOccurrence["source"] }>;
    create(event: CalendarEventInput): Promise<{ id: string }>;
    /** scope "this" / "following" change one day (or it and the rest) of a repeating event; give its `date`. */
    update(id: string, change: { scope?: "all" | "this" | "following"; date?: string; event: CalendarEventInput }): Promise<{ id: string }>;
    remove(id: string, opts?: { scope?: "all" | "this" | "following"; date?: string }): Promise<void>;
  };

  export interface Doc<T = Record<string, unknown>> {
    id: string;
    data: T;
    updatedAt: string;
    updatedByName: string | null;
  }

  /** The form's own data: lists and settings (who can read/write each is in form.json). */
  export const collections: {
    list<T = Record<string, unknown>>(name: string): Promise<Doc<T>[]>;
    get<T = Record<string, unknown>>(name: string, id: string): Promise<Doc<T> | null>;
    /** Create (id omitted) or replace a document. */
    put<T = Record<string, unknown>>(name: string, id: string | null, data: T): Promise<Doc<T>>;
    remove(name: string, id: string): Promise<void>;
  };

  /**
   * Call a server action (server/index.ts `actions`). Actions listed in form.json
   * "offline": { "actions": [...] } (read-only ones) return this device's last
   * answer when there's no connection — possibly from an earlier day.
   */
  export const actions: {
    call<T = unknown>(name: string, args?: unknown): Promise<T>;
  };

  /**
   * Small values kept on this device for this person and this form — the last
   * site used, a remembered choice. (The sandboxed page has no storage of its own.)
   */
  export const local: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };

  export const device: {
    /** The device's position (asked for by the app on the form's behalf), or null if unavailable. */
    location(opts?: { timeoutMs?: number }): Promise<{ latitude: number; longitude: number; accuracy: number } | null>;
    /**
     * Open the camera (a live preview with a shutter, plus "Choose a photo") and upload the photo.
     * Resolves to its FileRef, or null if the person closes it. Works offline: the photo is kept on the
     * device and uploads ahead of the entry that holds it. Photos are shrunk to 1600px JPEG.
     */
    takePhoto(opts?: { title?: string; facing?: "environment" | "user"; label?: string }): Promise<FileRef | null>;
    /**
     * Scan one barcode with the camera (or a Bluetooth scanner, or by typing the number under it).
     * Resolves to the code, or null if the person closes the scanner. Retail codes, Code 128/39, ITF,
     * DataBar and QR. A UPC-A read as EAN-13 comes back as the 12-digit UPC-A, so one product always
     * has one code. known: code -> your name for it, shown when it's read. Works offline.
     */
    scanBarcode(opts?: { title?: string; hint?: string; known?: Record<string, string> }): Promise<BarcodeScan | null>;
    /**
     * Scan several items in a row: the camera stays open and lists each scan (with your name for codes in
     * known, "New barcode" for the rest) until they tap Done. The same code counts again only after it
     * has been out of view for a moment, and the list has - / + to fix counts. [] if they close it.
     */
    scanBarcodes(opts?: { title?: string; hint?: string; known?: Record<string, string>; doneLabel?: string }): Promise<(BarcodeScan & { count: number })[]>;
  };

  export interface BarcodeScan {
    /** The digits or text, e.g. "041196910506". */
    code: string;
    /** "upc_a", "upc_e", "ean_13", "ean_8", "code_128", "code_39", "itf", "databar", "qr_code", "typed" (typed in) or "scanner" (a Bluetooth scanner). */
    format: string;
  }

  /**
   * An uploaded photo or file. Put refs anywhere in an entry's data (a field, an array, a nested object):
   * every { fileId } is attached to the entry when it's saved. A ref whose fileId starts with "local:" was
   * taken offline and is still on the device.
   */
  export interface FileRef {
    fileId: string;
    name: string;
    mime: string;
    size: number;
  }

  /** Photos and files. Allowed types and size: form.json "files" (default 10 MB; images, PDF, office files). */
  export const files: {
    /** Upload a File or Blob (e.g. from a canvas). Images are shrunk unless shrink: false. */
    upload(file: Blob, opts?: { name?: string; label?: string; shrink?: boolean }): Promise<FileRef>;
    /** The device's file picker. Call it from a tap (a click handler), or the browser won't open it. */
    pick(opts?: { accept?: string; capture?: "environment" | "user"; multiple?: boolean }): Promise<File[]>;
    /** pick() then upload() each. [] if the person cancels. */
    choose(opts?: { accept?: string; capture?: "environment" | "user"; multiple?: boolean; label?: string }): Promise<FileRef[]>;
    /** A data: URL of the file, for <img src> (only for people who can read its entry, or who uploaded it). */
    url(ref: FileRef | string): Promise<string>;
    /** Hand the person the file to save. */
    download(ref: FileRef, filename?: string): Promise<void>;
    /**
     * An image of the file to show in an <img>: a photo as it is, a PDF page rendered by the app (page 1 unless
     * you ask; width in pixels, default 1100). Throws a plain message for files with no preview (HEIC, Office).
     * Most pages want <FilePreview file={ref} /> from @lcs/ui instead.
     */
    preview(ref: FileRef | string, opts?: { page?: number; width?: number }): Promise<FilePreviewImage>;
  };

  export interface FilePreviewImage {
    /** An image data: URL. */
    url: string;
    page: number;
    pages: number;
    kind: "image" | "pdf";
  }

  /** files.preview as a hook (re-renders on page change). */
  export function useFilePreview(ref: FileRef | string | null | undefined, page?: number): { preview?: FilePreviewImage; error?: string; loading: boolean };

  /** What ai.readReceipt read off a receipt. Always show it for the person to check before it's saved. */
  export interface ReceiptReading {
    /** false: the file isn't a receipt or invoice (notes says what it is). */
    isReceipt: boolean;
    /** "YYYY-MM-DD", or "" when it couldn't be read. */
    date: string;
    vendor: string;
    /** The total paid, in dollars; 0 when it couldn't be read. */
    total: number;
    /** A short "what was bought". */
    items: string;
    /** One of the codes you passed, or "" when none fits. */
    code: string;
    confidence: "high" | "medium" | "low";
    /** Anything to double-check (a tip, a refund, two receipts in one photo), or "". */
    notes: string;
    /** The Claude model that read it. */
    model: string;
  }

  /** One product line of an invoice, as ai.readInvoice read it. */
  export interface InvoiceLine {
    /** The supplier's item number as printed (leading zeros kept), or "". The steadiest key for a product. */
    itemNo: string;
    brand: string;
    description: string;
    /** A plain shelf name from the brand, description and size: "Goya pinto beans, 15 oz can". */
    name: string;
    /** Quantity shipped, in `unit` (usually cases). */
    qty: number;
    unit: string;
    /** As printed, e.g. "24/15.5 OZ". */
    pack: string;
    /** Retail units in one `unit` (24 for "24/15.5 OZ"; 1 when sold by the each). */
    unitsPerCase: number;
    size: string;
    /** Price per `unit`. */
    unitPrice: number;
    /** The line's total as printed. */
    amount: number;
    /** One of the categories you passed, or "". */
    category: string;
    /** Set when qty x unitPrice doesn't come to amount: say so next to the line. */
    check: string;
  }

  /** What ai.readInvoice read. Always show it for the person to check before anything is saved. */
  export interface InvoiceReading {
    /** false: the file isn't an invoice or packing slip (notes says what it is). */
    isInvoice: boolean;
    vendor: string;
    invoiceNumber: string;
    /** "YYYY-MM-DD", or "". */
    date: string;
    /** The ship-to name and address on one line. */
    shipTo: string;
    /** The code of the site it ships to, from the sites you passed, or "". */
    site: string;
    lines: InvoiceLine[];
    /** Non-product charges (fuel surcharge, delivery, tax). */
    charges: { label: string; amount: number }[];
    /** The total as printed. */
    total: number;
    /** The lines' amounts added up. */
    linesTotal: number;
    confidence: "high" | "medium" | "low";
    notes: string;
    /** What didn't add up (a line that doesn't multiply out, a total that doesn't match). Show these. */
    checks: string[];
    model: string;
  }

  /** What ai.identifyProduct made of a product photo. */
  export interface ProductMatch {
    /** false: the photo isn't of a product. */
    isProduct: boolean;
    /** What the package says, with its size: "Goya black beans, 15.5 oz can". */
    readName: string;
    brand: string;
    size: string;
    /** Up to 3 of your choices' ids, best first ([] when none fits). */
    matches: { id: string; confidence: "high" | "medium" | "low"; why: string }[];
    notes: string;
    model: string;
  }

  /**
   * Claude, run by the site (needs ANTHROPIC_API_KEY on the API; check ai.available() and hide the
   * button when it's false). Files must be ones this person uploaded or can read.
   */
  export const ai: {
    /** Is reading with Claude switched on for this site (and not for a share-link guest)? */
    available(): boolean;
    /**
     * Read a supplier's invoice or packing slip: one PDF, or photos of one invoice's pages in order (up to 8).
     * Gives the supplier, number, date, ship-to (matched to one of `sites` when it can) and every product
     * line, plus `checks` where the arithmetic doesn't add up. Takes 10-40 seconds: show progress. Files
     * taken offline must have uploaded first. Never save a reading unseen.
     */
    readInvoice(files: FileRef | FileRef[], opts?: { sites?: { code: string; name: string; address?: string | null }[]; categories?: string[] }): Promise<InvoiceReading>;
    /**
     * Say what a product photo shows and which of your items it could be (up to 3, best first), for an item
     * whose barcode you don't know yet. choices: your item list (up to 3000), each { id, name, detail? }.
     * Let the person pick; never link a barcode unseen.
     */
    identifyProduct(photo: FileRef, opts: { choices: { id: string; name: string; detail?: string }[] }): Promise<ProductMatch>;
    /**
     * Read an uploaded receipt (JPEG/PNG/WebP photo or PDF): date, store, total, what was bought, and a
     * suggested code from `codes`. Takes a few seconds; read several at once with Promise.all (a few at a
     * time). Throws with a plain message when it can't (not set up, not a supported file, too many).
     */
    readReceipt(file: FileRef, opts?: { codes?: { code: string; label: string }[]; from?: string; to?: string }): Promise<ReceiptReading>;
  };

  /** What products.lookup found for a barcode. */
  export interface ProductInfo {
    /** false: neither database knows this barcode (store brands and food-service packs often aren't there). */
    found: boolean;
    /** The barcode, digits only. */
    barcode: string;
    /** As the database has it ("Black Beans", "Jif Creamy Peanut Butter - 16oz"): may be short, long or in capitals. */
    name: string;
    brand: string;
    /** "15.5 oz", or "" when it isn't known. */
    size: string;
    /** photos[0].image: the best photo as a data URL (JPEG, PNG, WebP or GIF, up to 4 MB), or null. Shrink it before keeping it. */
    image: string | null;
    /** Who photos[0] is from, to show beside it ("UPCitemdb (store photo)", "Open Food Facts"). */
    imageCredit: string;
    /**
     * Up to 4 photos to choose from: up to 3 store photos (the package on white, best stores first), then Open
     * Food Facts' (a photo someone took). Pick with a canvas if you like (a white border, not a placeholder).
     */
    photos: ProductPhoto[];
    source: "openfoodfacts" | "upcitemdb" | null;
    /**
     * Seconds until store photos can be asked for again; 0 when they were checked. The free store-photo source
     * allows 6 lookups a minute and 100 a day for the site: when it's over, the answer has only Open Food Facts'
     * name and photo (or found: false). Looking up many barcodes in a row, wait this long and ask again.
     */
    retryAfter: number;
  }

  export interface ProductPhoto {
    /** data:image/...;base64,... */
    image: string;
    /** Who it's from, to show beside it. */
    credit: string;
    /** A store's product photo (usually the package on white), not a photo someone took. */
    store: boolean;
  }

  /**
   * Products by barcode, from public product databases (Open Food Facts for the name, UPCitemdb for store
   * photos), looked up by the site. Only the barcode number leaves the site.
   */
  export const products: {
    /** Is looking up barcodes switched on for this site (and not for a share-link guest)? */
    available(): boolean;
    /**
     * What a barcode is: name, brand, size and a photo. Takes 1-5 seconds; online only (throws offline, or when
     * the databases don't answer). Use it for a barcode your form doesn't know yet: show the photo and name and
     * let the person confirm. Never link a barcode unseen. Credit the photo (imageCredit) where you show it.
     */
    lookup(barcode: string): Promise<ProductInfo>;
  };

  /** files.url as a hook: undefined while loading. */
  export function useFileUrl(ref: FileRef | string | null | undefined): string | undefined;

  export interface QueueStatus {
    pending: number;
    /** clientIds still waiting on this device. */
    pendingIds: string[];
    /** Entries the server refused; they stay until someone looks. */
    failed: { clientId: string; error: string; entry: NewEntry<unknown> }[];
    online: boolean;
    syncing: boolean;
    lastSyncedAt: string | null;
  }

  /** The device's offline queue for this form. */
  export const queue: {
    status(): Promise<QueueStatus>;
    /** Called now and whenever the queue changes. Returns an unsubscribe. */
    subscribe(fn: (s: QueueStatus) => void): () => void;
    retry(): Promise<void>;
    discard(clientId: string): Promise<void>;
  };

  /**
   * The form's guided tutorial (form.json "tutorial"; see the guide). It starts by itself the
   * first time someone opens the form, and from the app's "Show me how" button. Steps point at
   * elements with a data-tour="name" attribute: <Card data-tour="meal-picker">.
   */
  export const tutorial: {
    /** Run it now (from a Help button, say), whatever the person has seen. False if the form has none for them. */
    start(): Promise<boolean>;
    /** Move a click step on from code — for a target that isn't one tappable element (a custom picker). */
    next(): void;
    /** Whether a tutorial is showing right now. */
    active(): Promise<boolean>;
  };

  /** A tiny data hook: runs fn, re-runs when `deps` change or refresh() is called. */
  export function useData<T>(fn: () => Promise<T>, deps?: unknown[]): { data: T | undefined; error: Error | null; loading: boolean; refresh: () => void };

  /** Date helpers in New York time. */
  export const dates: {
    today(): string;
    addDays(day: string, n: number): string;
    /** "YYYY-MM-DD" New York day of an ISO time. */
    dayOf(iso: string): string;
    /** "HH:MM" New York time of an ISO time. */
    timeOf(iso: string): string;
    format(iso: string, style?: "date" | "datetime" | "time" | "relative"): string;
  };
}

/**
 * The shared component library: `import { SitePicker } from "@lcs/components/SitePicker"`. Each component's
 * exports and props are in the library (MCP list_components / get_component), not typed here.
 */
declare module "@lcs/components/*";

declare module "@lcs/ui" {
  import type * as React from "react";
  type Props<T = HTMLElement> = React.HTMLAttributes<T> & { className?: string; children?: React.ReactNode };

  export const Button: React.ForwardRefExoticComponent<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger" | "outlineDanger" | "success"; size?: "sm" | "md" | "lg" | "icon" } & React.RefAttributes<HTMLButtonElement>>;
  export function Card(props: Props<HTMLDivElement>): React.JSX.Element;
  /**
   * A text box. type="date", "time" and "datetime-local" draw the site's own box and open its calendar or
   * list of times (a popover; a sheet on a phone) instead of the browser's, and take typing (MM/DD/YYYY,
   * 9:30am); value and onChange(e) are the browser's ("YYYY-MM-DD", "HH:MM"). DatePicker and TimePicker
   * below add shortcuts (Today, Now, an end time's length) and are still the better pick in a new form.
   * type="search" shows no clear button (the browser's is hidden site-wide): a search box is SearchInput.
   * type="number" gets the site's up/down arrows on a computer (click or hold; arrow keys step too) and the
   * number keypad on a phone or iPad when min is 0 or more; value and onChange are the browser's (a string).
   * list="id" with a <datalist id="id"> on the page shows the site's list of suggestions under the box in place
   * of the browser's: keep the datalist as it is; anything can still be typed.
   */
  export const Input: React.ForwardRefExoticComponent<React.InputHTMLAttributes<HTMLInputElement> & React.RefAttributes<HTMLInputElement>>;
  export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>): React.JSX.Element;
  /**
   * A list's search box: magnifier, the site's clear button (an × once there's text; Escape clears too), and
   * the phone keyboard's Search key. Clearing calls your onChange with e.target.value "", so a controlled box
   * needs nothing extra; don't draw your own × (the browser's is hidden site-wide). Place it with
   * wrapperClassName; widths and margins in className go there too.
   */
  export function SearchInput(props: React.InputHTMLAttributes<HTMLInputElement> & { wrapperClassName?: string }): React.JSX.Element;
  /**
   * The site's dropdown: a box like the other fields that opens a styled list (a popover, or a sheet on a phone)
   * instead of the browser's own. Takes a native select's props (value, onChange(e) with e.target.value, disabled,
   * id for a <label htmlFor>, <option>/<optgroup> children) plus options and placeholder. Use it for every dropdown,
   * never a raw <select>. Size it with className on the Select itself (it's a button over a hidden native select,
   * so a [&_select] rule from outside doesn't reach what's shown).
   */
  export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement> & { options?: { value: string; label: string; disabled?: boolean }[]; placeholder?: string }): React.JSX.Element;
  export function Field(props: { label?: React.ReactNode; hint?: string; className?: string; children: React.ReactNode }): React.JSX.Element;
  export function Label(props: React.LabelHTMLAttributes<HTMLLabelElement>): React.JSX.Element;
  export function Checkbox(props: { checked?: boolean; onCheckedChange?: (v: boolean) => void; disabled?: boolean; className?: string }): React.JSX.Element;
  export function Switch(props: { checked?: boolean; onCheckedChange?: (v: boolean) => void; disabled?: boolean; className?: string }): React.JSX.Element;
  export function Chip(props: { active: boolean; onClick: () => void; className?: string; children: React.ReactNode }): React.JSX.Element;
  export function ToneBadge(props: { tone: "amber" | "blue" | "green" | "red" | "violet" | "neutral"; dot?: boolean; className?: string; children: React.ReactNode }): React.JSX.Element;
  export function Badge(props: { className?: string; style?: React.CSSProperties; children: React.ReactNode }): React.JSX.Element;
  export function Avatar(props: { name: string; color?: string | null; size?: number; className?: string }): React.JSX.Element;
  export function Spinner(props: { className?: string }): React.JSX.Element;
  export function LoadingState(props: { label?: string }): React.JSX.Element;
  export function EmptyState(props: { title: string; hint?: string; icon?: React.ReactNode; /** What to do next: a button or link under the hint. */ action?: React.ReactNode }): React.JSX.Element;
  /** Standard page container and header, as on every screen of the app. */
  export function Page(props: { className?: string; children: React.ReactNode }): React.JSX.Element;
  export function PageHeader(props: { title: string; subtitle?: string; actions?: React.ReactNode }): React.JSX.Element;
  /** A modal. open/onOpenChange controlled. */
  export function Modal(props: { open: boolean; onOpenChange: (open: boolean) => void; title: string; subtitle?: string; footer?: React.ReactNode; children?: React.ReactNode; wide?: boolean }): React.JSX.Element;
  /** A bottom sheet on phones, a side sheet on wider screens. */
  export function Sheet(props: { open: boolean; onOpenChange: (open: boolean) => void; title: string; footer?: React.ReactNode; children?: React.ReactNode }): React.JSX.Element;
  /** An entry's history (entries.history): each edit with what changed, voids, restores. labels: data key → name. */
  export function EntryHistory(props: { entryId: string; labels?: Record<string, string>; className?: string }): React.JSX.Element;
  /** A photo from a FileRef (or fileId). */
  export function Photo(props: { file: import("@lcs/sdk").FileRef | string | null | undefined; alt?: string; className?: string; onClick?: () => void }): React.JSX.Element;
  /** Thumbnails + "Add photo" (opens the camera). Holds FileRefs — put value straight into the entry's data. */
  export function PhotoInput(props: { value: import("@lcs/sdk").FileRef[]; onChange: (v: import("@lcs/sdk").FileRef[]) => void; max?: number; label?: string; fileLabel?: string; disabled?: boolean; className?: string }): React.JSX.Element;
  /** File rows + "Attach a file" (the device's picker). */
  export function FileInput(props: { value: import("@lcs/sdk").FileRef[]; onChange: (v: import("@lcs/sdk").FileRef[]) => void; accept?: string; max?: number; label?: string; fileLabel?: string; disabled?: boolean; className?: string }): React.JSX.Element;
  /** One file as a row (name, size); tap downloads it. */
  export function FileChip(props: { file: import("@lcs/sdk").FileRef; onRemove?: () => void }): React.JSX.Element;
  /** Any uploaded file as an image: photos as they are, PDFs page by page (arrows when there's more than one); otherwise its name and Download. */
  export function FilePreview(props: { file: import("@lcs/sdk").FileRef | null | undefined; className?: string; imgClassName?: string }): React.JSX.Element | null;
  export function DropdownMenu(props: { trigger: React.ReactNode; items: ({ label: string; onSelect: () => void; danger?: boolean } | "separator")[]; align?: "start" | "end" }): React.JSX.Element;
  export interface SignaturePadHandle { clear(): void; toDataURL(): string | null; isEmpty(): boolean }
  export const SignaturePad: React.ForwardRefExoticComponent<{ className?: string; onChangeEmpty?: (empty: boolean) => void } & React.RefAttributes<SignaturePadHandle>>;
  /**
   * A day: a button like the other inputs that opens a calendar (a popover; a sheet on a phone), with
   * shortcuts (Today / Tomorrow / In a week, or Today / Yesterday when max is today or earlier). value is
   * "YYYY-MM-DD" or "" for none; nothing is picked until someone picks. Use it instead of <Input type="date">.
   */
  export function DatePicker(props: { value: string; onChange: (day: string) => void; min?: string; max?: string; placeholder?: string; clearable?: boolean; invalid?: boolean; label?: string }): React.JSX.Element;
  /**
   * A time ("HH:MM", New York): a list in 15-minute steps plus "type a time" (9:30am, 930, 14:00).
   * after: an end time's start, so the list begins there and shows how long it lasts. now: a "Now" button.
   * Use it instead of <Input type="time">.
   */
  export function TimePicker(props: { value: string | null; onChange: (time: string) => void; after?: string | null; now?: boolean; placeholder?: string; invalid?: boolean; label?: string }): React.JSX.Element;
  /** Typed time text ("930", "9:30pm", "21:30") → "HH:MM", or null. A bare 1–7 means the afternoon. */
  export function parseTime(text: string): string | null;
  /** Reading a record: a <dl> of DetailRows, each a label (left; above on a phone) and its value, hairlines between. */
  export function DetailList(props: { className?: string; children: React.ReactNode }): React.JSX.Element;
  export function DetailRow(props: { label: string; className?: string; children: React.ReactNode }): React.JSX.Element;
  /** A row of preset date ranges plus from/to, New York days. */
  export function DateRangeBar(props: { from: string; to: string; preset?: string | null; onChange: (r: { from: string; to: string }) => void; className?: string }): React.JSX.Element;
  export const DATE_PRESETS: { key: string; label: string }[];
  /** "today" | "7d" | "30d" | "month" | "lastMonth" | "90d" */
  export function presetRange(preset: string, today?: string): { from: string; to: string };
  export function cn(...classes: unknown[]): string;
  /** "Inez Ortiz" → "IO". */
  export function initials(name: string): string;
  /** A stable avatar color for an id (the roster's colors). */
  export function tintFor(id: string): string;
  /** Answered for the device's window, not the frame: (min-width: Npx), (max-width: Npx), (orientation: portrait). */
  export function useMediaQuery(query: string): boolean;
  /** Distance in metres between two points, and sites sorted nearest-first. */
  export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number;
  export function formatDistance(m: number): string;
}

declare module "@lcs/charts" {
  import type * as React from "react";
  /** A stacked series: key into DailyBars parts, its name, and a palette slot (0-7, null = "Other" gray). */
  export interface Series { key: string; name: string; slot: number | null }
  /** CSS color of chart palette slot 0-7 (colorblind-checked, light and dark), or "Other" gray for null. */
  export function slotColor(slot: number | null): string;
  export const SITE_TYPE: { supportive: { label: string; color: string }; shelter: { label: string; color: string }; other: { label: string; color: string } };
  export function siteTypeOf(siteType: string): { label: string; color: string };
  export function Legend(props: { items: { label: string; color: string }[]; className?: string }): React.JSX.Element;
  /** Stacked bars per day. parts: { [series.key]: count }; `meals` is the bar's total. */
  export function DailyBars(props: { data: { day: string; meals: number; entries: number; parts: Record<string, number> }[]; series: Series[] }): React.JSX.Element;
  /** Horizontal bars, biggest first as given. `lead` goes before the name (e.g. an Avatar). */
  export function RankedBars(props: { rows: { name: string; value: number; note?: string; color?: string; lead?: React.ReactNode }[]; unit: string; limit?: number }): React.JSX.Element;
  /** 7 rows (Sunday first, to Saturday) × 24 hours of counts. ctx.time.partsOf's weekday counts from Monday: use heat[(weekday + 1) % 7]. */
  /** `unit` names what is counted in tooltips and labels ("incidents"); meals by default. `empty`: the line shown with nothing to draw. */
  export function HeatGrid(props: { heat: number[][]; unit?: string; empty?: string }): React.JSX.Element;
  export function StatTile(props: { label: string; value: string; hint?: string; icon?: React.ReactNode; accent?: string }): React.JSX.Element;
  /**
   * Change over time: one line per series (up to 8, each its own palette slot), crosshair + tooltip.
   * x: a day ("YYYY-MM-DD", shown "Oct 6") or any label. area: shade under a single series. One axis only —
   * two measures of different size go in two charts.
   */
  export function TrendChart(props: { data: { x: string; values: Record<string, number> }[]; series: Series[]; unit?: string; area?: boolean; height?: number }): React.JSX.Element;
  /** Amounts for a few short categories as columns (many or long names: RankedBars). slot colors a column by what it is. */
  export function ColumnChart(props: { data: { label: string; value: number; slot?: number | null }[]; unit?: string; height?: number }): React.JSX.Element;
  /** Parts of a whole, up to 6 (fold the rest into "Other", slot null). Total in the middle; parts named with value and share. */
  export function DonutChart(props: { data: { label: string; value: number; slot: number | null }[]; unit?: string; totalLabel?: string; size?: number }): React.JSX.Element;
}

declare module "@lcs/server" {
  export interface ServerUser {
    id: string;
    name: string;
    email: string;
    roleKey: string;
    permissions: string[];
    siteIds: string[] | null;
    /**
     * Someone filling the form in through a share link, not signed in (form.json "shareLink"):
     * id and email are "", name "Guest", roleKey "guest", no permissions, and siteIds are the sites
     * of whoever shared the link. Only the actions in shareLink.actions, beforeCreate and
     * afterCreate run for them. Never hand them entries or residents.
     */
    guest?: boolean;
    /** With guest: whose share link it came through. */
    sharedBy?: { id: string; name: string };
  }

  export interface ServerSite {
    id: string;
    code: string;
    name: string;
    siteType: string;
    /** The street address on file (Admin → Sites), or null: for a printed form's "Address" line. */
    address: string | null;
  }
  export interface ServerResident {
    id: string;
    siteId: string;
    name: string;
    firstName: string;
    lastName: string;
    preferredName: string | null;
    unit: string | null;
    status: string;
    moveInDate: string | null;
    lastActivityAt: string | null;
    /** Flagged High Acuity on their roster page (the CSH High Acuity Pilot). */
    highAcuity: boolean;
    /** Shelter residents: their DHS CARES number (digits), the client's ID on DHS forms. Null if none is on file. */
    caresId: string | null;
    /** Shelter residents: their bed, beside the unit. Null if none is on file. */
    bed: string | null;
  }

  /** ctx.roster.clientInfo(id): a resident's client information. */
  export interface ServerClientInfo {
    tenantId: string;
    /** 0 = nothing saved yet. */
    version: number;
    /** Keyed by field: text, "YYYY-MM-DD" dates, option text, lists of options, numbers (years), { name, relationship, phone, email }[] for emergencyContacts. caseLead / headOfHousehold hold ids. */
    values: Record<string, unknown>;
    ssn: { last4: string; masked: string } | null;
    age: number | null;
    caseLead: { id: string; name: string; title: string | null; active: boolean } | null;
    updatedAt: string | null;
    updatedBy: string | null;
  }

  /** ctx.caseload.residents(): one resident on a caseload, with what they owe. */
  export interface CaseloadResident {
    id: string;
    name: string;
    unit: string | null;
    /** The site's code (the result's sites have the names). */
    site: string;
    caseLead: { id: string; name: string } | null;
    /** The day they moved into the unit they live in ("YYYY-MM-DD"). */
    movedInOn: string | null;
    /** Set for someone who has left (living false). residents() lists them only while they still owe their exit assessment. */
    movedOutOn: string | null;
    living: boolean;
    away: { since: string; reason: string | null } | null;
    highAcuity: boolean;
    /** Their open move-in checklist, soonest first. Which forms do each: the result's taskForms[key]. */
    tasks: { key: string; label: string; dueOn: string }[];
    /** Their newest Contact Form entry. */
    lastContact: { at: string; byName: string; entryId: string } | null;
  }

  /** ctx.caseload.applicants(): someone referred for a unit, not moved in yet. */
  export interface CaseloadApplicant {
    id: string;
    name: string;
    site: { id: string; code: string; name: string };
    program: string | null;
    /** referred, contacting, viewing_scheduled, pending_documents, pending_funder, move_in_scheduled, or accepted (on the roster, not moved in yet). */
    stage: string;
    stageLabel: string;
    stageDate: string;
    daysInStage: number;
    viewingDate: string | null;
    referralDate: string | null;
    residentId: string | null;
  }

  /** ctx.caseload.signOffs(): an entry waiting for this person's signature. */
  export interface CaseloadSignOff {
    entryId: string;
    form: { slug: string; title: string };
    /** The sign-off questions open now. */
    signOffs: string[];
    filedAt: string;
    filedByName: string;
    resident: { id: string; name: string; unit: string | null } | null;
    site: { id: string; code: string; name: string } | null;
    /** The entry page ("/f/<slug>/entries/<id>"), where they sign: app.openApp(link). */
    link: string;
  }

  /** ctx.caseload.tenant(id): one item of a resident's move-in checklist, whatever it stands at. */
  export interface CaseloadChecklistItem {
    key: string;
    label: string;
    /** The forms (slugs) whose entry for the resident does it. */
    forms: string[];
    /** "YYYY-MM-DD". */
    dueOn: string;
    /** open: still owed. done. skipped: marked not needed (why is in note). */
    status: "open" | "done" | "skipped";
    /** The day it was done or marked not needed ("YYYY-MM-DD"); null while open. */
    doneOn: string | null;
    doneByName: string | null;
    note: string | null;
    /** The entry that did it, when filing a form ticked it off; null when it was ticked off by hand. */
    entryRef: string | null;
  }

  /** ctx.caseload.tenant(id): one resident as residents() gives each one, with their whole checklist. */
  export interface CaseloadTenant extends CaseloadResident {
    /**
     * Every item, open, done and not needed, by due date, including ones done at a site they lived at before (never
     * the ones cancelled when they moved out). The open ones are tasks too.
     */
    checklist: CaseloadChecklistItem[];
  }

  /** ctx.caseload.timeline(id): one thing on a resident's Timeline. */
  export interface CaseloadTimelineItem {
    /** Unique on the timeline: "entry:<id>", "task:<id>", "stay:<id>:start"… */
    key: string;
    kind: "entry" | "moved_in" | "transferred" | "moved_out" | "removed" | "away" | "back" | "task_done" | "task_skipped" | "document";
    /** When (ISO time). A move or checklist item, which has only a day, sorts at the time it was recorded that day, else noon. */
    at: string;
    /** "YYYY-MM-DD" when only the day is known (moves, time away, checklist items); null for entries and documents. */
    day: string | null;
    /** The form's title, "Moved in", the checklist item's label… */
    title: string;
    detail: string | null;
    /** Who filed it, recorded it, or ticked it off. */
    by: string | null;
    /** The site's name. */
    site: string | null;
    /** kind "entry": the form entry about them. */
    entry?: {
      id: string;
      form: { id: string; slug: string; title: string; kind: "basic" | "code" };
      archived: boolean;
      followUp: { status: "open" | "done"; doneAt: string | null; doneByName: string | null } | null;
      /**
       * Signatures signed after filing: waiting or done, who has signed so far, and the sign-offs that can be
       * signed now (their labels; one that waits for an earlier one isn't open yet; none once it's done).
       */
      signOff: { status: "waiting" | "done"; signed: string[]; open: string[] } | null;
      noteCount: number;
      /** Where it opens: a basic form's entry page, or the code form (app.openApp(link)). */
      link: string;
    };
    /** kind "document": the document added to their record. */
    document?: { id: string; kind: string; kindLabel: string; label: string | null; name: string; mime: string; size: number; createdAt: string; createdByName: string };
  }

  export interface ServerEntry<T = Record<string, unknown>> {
    id: string;
    data: T;
    siteId: string | null;
    tenantId: string | null;
    occurredAt: string;
    createdAt: string;
    createdById: string | null;
    createdByName: string;
    status: "active" | "voided";
    overrideReason: string | null;
    /** The kind of device it was filled on (recorded for every entry made from a page), or null. */
    deviceKind: "phone" | "tablet" | "desktop" | null;
    /** Seconds from the person's first tap or keystroke on the page to saving it (since the page opened or the last save), or null. */
    fillSeconds: number | null;
    /** Pass to entries.update's ifUpdatedAt so a change made meanwhile isn't overwritten. */
    updatedAt: string;
  }

  export interface ServerEntryQuery {
    siteId?: string;
    tenantId?: string;
    /** "YYYY-MM-DD" (New York day, inclusive) or ISO time. */
    from?: string;
    to?: string;
    status?: "active" | "voided" | "all";
    /** Top-level data fields that must equal these values. */
    where?: Record<string, string | number | boolean | null>;
    /** Return only these top-level data fields — keep replies small (skip signatures, photos). */
    fields?: string[];
    order?: "newest" | "oldest";
    /** Default 500. Max 5,000, or 20,000 when `fields` is given. Check the count if you need to know it was cut short. */
    limit?: number;
  }

  export interface EntriesApi {
    find<T = Record<string, unknown>>(q?: ServerEntryQuery): ServerEntry<T>[];
    count(q?: ServerEntryQuery): number;
    get<T = Record<string, unknown>>(id: string): ServerEntry<T> | null;
  }

  /** This form's own entries: read, and change from server code. */
  export interface OwnEntriesApi extends EntriesApi {
    /**
     * Replace an entry's data — e.g. record an approval in an action that has checked who's asking.
     * The server is trusted: entries.edit roles and beforeUpdate don't apply. Kept in the entry's
     * history under the person's name. ifUpdatedAt (the entry's updatedAt as read) refuses the change
     * with an error starting "CONFLICT" if someone saved the entry since: read it again and retry.
     */
    update<T = Record<string, unknown>>(id: string, data: T, opts?: { reason?: string; ifUpdatedAt?: string }): ServerEntry<T>;
  }

  /** One of the form's own calendar events (ctx.calendar.form). */
  export interface FormCalendarEvent {
    id: string;
    ref: string | null;
    pending: boolean;
    title: string;
    allDay: boolean;
    startDate: string;
    startTime: string | null;
    endDate: string;
    endTime: string | null;
    /** The day its last occurrence ends; null = repeats forever. */
    lastDate: string | null;
    repeats: boolean;
    sites: { code: string; name: string }[];
    /** People it invites by name (create/update `invitees`). */
    invitees: { email: string; name: string }[];
    /** The shared-calendar feeds it's in (create/update `feeds`). */
    feeds: string[];
    /** The Teams link, once Outlook has made it (teamsMeeting events). */
    teamsJoinUrl: string | null;
    /** The room it books, if any. */
    room: { id: string; name: string; siteName: string } | null;
    /** Where it stands in Outlook: sent (the meeting exists), waiting to be sent, or why it can't be. */
    outlook: { sent: boolean; waiting: boolean; problem: string | null };
  }

  /**
   * Who a form's own event invites by name, besides anyone following its sites in Outlook.
   * `invitees` get the Outlook invite (an email from Exchange) whatever their calendar choices;
   * an event with no siteIds reaches only them (and shows on the calendar to Admins only).
   * `sendFrom` (user ids or emails, in order) is whose Outlook sends it: the first of them who
   * has signed in to Lantern Forms with Microsoft (only them, once given). Once sent, the
   * meeting stays with that person.
   * `feeds` puts it in the shared Outlook calendars set up for those feeds (the server's
   * OUTLOOK_MAILBOXES, e.g. "transportation"), besides the one for every event; pending
   * events go there as Tentative, "Needs approval: ...". An unknown feed does nothing.
   * null clears any of them; leave one out to keep it.
   */
  export interface FormEventPeople {
    invitees?: { email: string; name?: string }[] | null;
    sendFrom?: string[] | null;
    feeds?: string[] | null;
  }

  /** A member of staff, from ctx.directory. */
  export interface StaffMember {
    id: string;
    name: string;
    email: string;
    roleKey: string;
    roleName: string;
    avatarColor: string | null;
    /** Invited but hasn't signed in yet: the name is their email until they do. */
    pending: boolean;
    /** Site codes they're assigned to; null = every site (Admin, Main Office). */
    sites: string[] | null;
  }

  export interface Ctx {
    /** Who's using the form (null when called by an API key, the MCP server, or form.json "schedule"). */
    user: ServerUser | null;
    /** ISO time now, and today's New York day. */
    now: string;
    today: string;
    /** Is this the draft (preview) or the published form? */
    draft: boolean;
    /** The form's address, for links in emails: `${ctx.url}/request?id=…` opens that page. */
    url: string;
    db: {
      /** This form's entries — all of them, regardless of who's asking. */
      entries: OwnEntriesApi;
      collections: {
        list<T = Record<string, unknown>>(name: string): { id: string; data: T }[];
        get<T = Record<string, unknown>>(name: string, id: string): { id: string; data: T } | null;
        put<T = Record<string, unknown>>(name: string, id: string | null, data: T): { id: string; data: T };
        remove(name: string, id: string): void;
      };
      /**
       * Another form's entries (listed in form.json "reads"): when this person may read them, or always when
       * that form shares with this one (its form.json "share": { "forms": ["this-slug"] }) — then this code
       * decides what to show.
       */
      form(slug: string): {
        entries: EntriesApi & {
          /**
           * Make an entry in that form (it must accept this one: its form.json "share": { "create": ["this-slug"] }).
           * Queued and saved a moment later through that form's own rules (beforeCreate, limits — pass `override`
           * when it'll want a reason), as the person using this form. Photos and files in `data` from this form are
           * copied over. sourceEntryId ties it to this form's entry (ctx.jobs.list); label names it there.
           * Not from the draft (returns { queued: false }).
           */
          create(entry: { data: Record<string, unknown>; site?: string; tenantId?: string; occurredAt?: string; override?: string; sourceEntryId?: string; label?: string }): { queued: boolean; jobId?: string; reason?: string };
        };
        /** That form's collections, read-only — when it shares with this one ("share": { "forms": [...] }). */
        collections: {
          list<T = Record<string, unknown>>(name: string): { id: string; data: T }[];
          get<T = Record<string, unknown>>(name: string, id: string): { id: string; data: T } | null;
        };
      };
    };
    roster: {
      site(idOrCode: string): ServerSite | null;
      /**
       * The person's sites; { all: true } for every active site (names and codes, e.g. to choose where an event is).
       * Office sites (siteType "office", the Main Office) only when the form includes them ("Include the Main Office").
       */
      sites(opts?: { all?: boolean }): ServerSite[];
      resident(id: string): ServerResident | null;
      /** Active residents, by last name; includeArchived for everyone who has lived there. */
      residents(siteIdOrCode: string, opts?: { includeArchived?: boolean }): ServerResident[];
      /**
       * The resident's client information (what PlanStreet keeps on a case: date of birth and age, demographics,
       * veteran status, program and funding, case lead, referral, household, move-out), read only. `values` is keyed
       * by field (get the list from the list_client_fields tool); the SSN comes as its last four only. null while
       * client information is turned off (Admin → Roster rules), for someone without the "Client information" switch,
       * for a resident outside their sites, and for share-link guests.
       */
      clientInfo(id: string): ServerClientInfo | null;
      /**
       * Note that the resident was seen (it resets their roster review clock and shows on their page),
       * labelled with the form's title unless you give one. An entry with tenantId does this already;
       * use this for anything else. Skipped in the draft.
       */
      logActivity(tenantId: string, opts?: { label?: string; occurredAt?: string }): { logged: boolean; reason?: string };
    };
    /**
     * Case management, read only: what Caseload, the Checklist tab, Applicants and a resident's Timeline show. Only
     * while case management is on (Admin → Settings) and for a signed-in person (never a share-link guest);
     * otherwise each throws a UserError saying why. Supportive sites only (timeline: any of theirs), and only the
     * person's own. sites: codes or ids (all of theirs when left out).
     */
    caseload: {
      /**
       * Everyone living at the sites (and people who just left, while their exit assessment is open), with case
       * lead, move-in, away, their open checklist and last Contact Form. lead: "me", a staff id, or left out for
       * everyone. For people with client information or who manage a site's roster (like Caseload).
       */
      residents(q?: { sites?: string[]; lead?: string }): {
        today: string;
        sites: { id: string; code: string; name: string }[];
        residents: CaseloadResident[];
        /** The forms (slugs) whose entry for a resident does each kind of task, by task key. */
        taskForms: Record<string, string[]>;
        truncated: boolean;
      };
      /**
       * One resident, for their own dashboard: as residents() gives each one (whether they live there now, have
       * left, or haven't moved in yet), plus their whole checklist: every item open, done or not needed, with who
       * did it, when, the note and the entry that did it. null when they aren't at one of the person's supportive
       * sites. Same people as residents().
       */
      tenant(id: string): CaseloadTenant | null;
      /**
       * A resident's Timeline, newest first, as their roster page shows it to this person: the entries about them
       * that each form lets this person open (with follow-ups and sign-offs), their moves, time away, checklist
       * items done and documents added. A page at a time: limit up to 100 (30 by default); for the next page,
       * pass the result's next as before (null: that was the last). For people with client information, the
       * resident at one of their sites (any kind); null when they aren't.
       */
      timeline(id: string, q?: { before?: string; limit?: number }): { items: CaseloadTimelineItem[]; next: string | null } | null;
      /** Who leads someone at the sites, with how many (me: it's this person). Same people as residents. */
      leads(q?: { sites?: string[] }): { id: string; name: string; title: string | null; active: boolean; residents: number; me: boolean }[];
      /** The open applicant pipeline at the sites. For people with client information or who edit the roster. */
      applicants(q?: { sites?: string[] }): { items: CaseloadApplicant[]; truncated: boolean };
      /** Entries waiting for this person's signature (they're asked to sign, or are its backup now), oldest first. */
      signOffs(): CaseloadSignOff[];
      /**
       * Tick an open checklist item off by hand, named as residents() gives it (tenantId, key, dueOn): "done" on
       * doneOn (default today, never later), or "skipped" (not needed) with the reason in note. A monthly or yearly
       * item makes its next one, returned as next. For people who edit the roster or client information; audited.
       * Never from the draft (the preview).
       */
      settleTask(t: { tenantId: string; key: string; dueOn: string; status: "done" | "skipped"; doneOn?: string; note?: string }): { status: "done" | "skipped"; doneOn: string; next: { key: string; label: string; dueOn: string } | null };
      /**
       * Make leadId case lead for residents (leadId null clears it), saved as a client information change and
       * audited. Site managers and people who edit client information; the lead must work at the resident's site.
       * One that can't be changed is in skipped with the reason. Never from the draft (the preview).
       */
      assignLead(a: { tenantIds: string[]; leadId: string | null }): { lead: { id: string; name: string } | null; assigned: { tenantId: string; name: string }[]; skipped: { tenantId: string; name: string | null; reason: string }[] };
      /** Residents nobody leads yet at the sites, and who can lead at each. Site managers and admins. */
      unassigned(q?: { sites?: string[] }): { code: string; name: string; leads: { id: string; name: string; title: string | null }[]; residents: { id: string; name: string; unit: string | null; movedInOn: string | null; away: boolean }[] }[];
      /** Who can be case lead at one of the person's supportive sites. */
      leadChoices(q: { site: string }): { id: string; name: string; title: string | null }[];
    };
    /**
     * Email from the app's mailbox. Link-only: the email is your subject, a line naming this form, and a link to
     * `link` (a page of this site: `${ctx.url}/request?id=…` or "/apps/<slug>/…"; this form's first page by default).
     * Nothing else is sent: no form contents, no resident details, no attachments. Put the details on a page and link
     * to it. Keep resident names out of the subject too. Old html / text / attachments are accepted and ignored; the
     * result lists them in `dropped`.
     * Queued and sent in the background, so it returns at once: { queued: true }, or { queued: false, reason } in the
     * draft (nothing is sent) or when the server has no email set up.
     * To: up to 10 Lantern addresses, or ones listed in form.json "email": { "to": ["vendor@x.com", "@partner.org"] }.
     * replyTo defaults to the person using the form. Results go to the audit log.
     */
    email: {
      send(message: {
        to: string | string[];
        subject: string;
        link?: string;
        replyTo?: string;
        /** @deprecated Not sent: emails are link-only. */
        html?: string;
        /** @deprecated Not sent: emails are link-only. */
        text?: string;
        /** @deprecated Not sent: emails are link-only. Link to a page with an export button instead. */
        attachments?: import("@lcs/sdk").ExportSpec[];
      }): { queued: boolean; reason?: string; dropped?: string[]; note?: string };
    };
    /**
     * A notification in the app — the bell, for people with an account here — that's also emailed to whoever wants
     * this kind by email. Each person chooses on their Profile, and can turn this form's off. Use it rather than
     * email.send for anything meant for staff: an approval waiting, a request answered, a reminder.
     *
     * Who: `to` (addresses or user ids, e.g. an entry's createdById or ctx.user.id) and/or everyone with `roles`,
     * which `sites` (codes or ids) narrows to people at those sites; Admins and Main Office, who work at every site,
     * always count. Only active people; addresses that aren't one come back in `unknown`.
     *
     * `title` is one line and is the email's subject, so keep resident names out of it. `body` is shown in the app
     * only, so it may say more. `link` is the page it opens: `${ctx.url}/request?id=…` or "/apps/<slug>/…"
     * (this form's first page by default).
     *
     * type: "forms.message" (default) or "forms.entry" (a new entry for someone to look at).
     * urgent: true for something that needs attention now (shown apart, emailed at once).
     * In the draft only the person previewing gets it (titled "Preview: …", and `preview: true`).
     * At most 200 people a call and 1,000 notifications an hour per form.
     *
     * @example afterCreate(entry, ctx) {
     *   ctx.notify.send({ roles: ["site_manager"], sites: [entry.siteId!], title: "A request is waiting for your approval",
     *     body: `${ctx.user?.name} asked for ${entry.data.amount}.`, link: `${ctx.url}/approve?id=${entry.id}` });
     * }
     */
    notify: {
      send(notification: {
        to?: string | string[];
        roles?: string[];
        sites?: string[];
        title: string;
        body?: string;
        link?: string;
        type?: "forms.message" | "forms.entry";
        /** Needs attention now (a P1 incident, an approval that can't wait): always in the app, emailed at once, marked urgent. Use sparingly. */
        urgent?: boolean;
      }): { sent: number; recipients: number; emailed: number; muted: number; unknown?: string[]; preview?: boolean; reason?: string };
      /**
       * Fire one of this form's routing events and let its routes decide who's told. Declare events in form.json
       * "routing": { "events": [{ id, label, fields?, people? }], "defaults"?: [routes] }. Admins change the routes
       * (who, at which sites, for which values) in Admin → Notification routing or through the MCP, with no change
       * to the code. Prefer this to notify.send whenever who's told is an organisational choice.
       *
       * `entry` fills in the site, the person who filed it ({ kind: "submitter" }) and the entry id, and its data is
       * what routes test unless you pass `data`. `people` names the event's people by field id (an address, a user
       * id, or a list), for routes that tell { kind: "field", field }. `title` is the default subject (no resident
       * details); a route may set its own. Account holders are told in the app and emailed; other addresses get
       * the email. The email shows the route's "what to do" and, for Lantern addresses only, the values it chose
       * (only ones your event declares with `choices`). Nobody is told twice for one call.
       *
       * Every form also has "entry.created", routed automatically when an entry is saved — don't route it yourself.
       * In the draft only the person previewing is told ("Preview: …"); `reason` says whom the published form would tell.
       *
       * @example ctx.notify.route("review.requested", { entry, title: `Wellness assessment to sign at ${entry.site?.name}`,
       *   link: `${ctx.url}/review?id=${entry.id}`, data: { status: entry.data.status }, people: { supervisor: entry.data.supervisorId } });
       */
      route(
        event: string,
        message: {
          title: string;
          body?: string;
          link?: string;
          /** Site code or id; default the entry's. */
          site?: string;
          entry?: ServerEntry<any>;
          data?: Record<string, unknown>;
          people?: Record<string, string | string[] | null | undefined>;
          /** User id of whoever the route's "the person who filed it" means; default the entry's author. */
          submitter?: string;
        }
      ): {
        event: string;
        routes: { routeId: string; routeName: string; people: { id: string; name: string; email: string }[]; emails: string[]; notes: string[] }[];
        told: number;
        emailed: number;
        preview?: boolean;
        reason?: string;
      };
    };
    /** The site calendar, as the person using the form sees it. */
    calendar: {
      events(q: { from: string; to: string; site?: string | string[] }): Omit<import("@lcs/sdk").CalendarOccurrence, "canEdit">[];
      categories(): { id: string; name: string; colorSlot: number }[];
      /**
       * The rooms events book (the Main Office's conference rooms), of `site` (codes or ids; omit for
       * every room). With `event` (its times and repeat rule): whether each is free then, and what's in
       * the way if not. `exclude`: the event being changed (its calendar event id), so it doesn't clash
       * with itself. Pending events (waiting on approval) hold their room too. Works in the draft.
       */
      rooms(q?: {
        site?: string | string[];
        event?: Pick<import("@lcs/sdk").CalendarEventInput, "allDay" | "startDate" | "startTime" | "endDate" | "endTime" | "recurrence">;
        exclude?: string | string[] | null;
      }): import("@lcs/sdk").CalendarRoom[];
      /**
       * Add an event as the person using the form, with their calendar rights — e.g. from afterCreate
       * when an event request is approved. Not from the draft or an API key.
       */
      create(event: import("@lcs/sdk").CalendarEventInput): { id: string };
      /**
       * The form's own events (form.json "calendar": { "ownEvents": true }): added, changed and removed
       * by the form for any site, whatever the person's calendar rights — e.g. an event request goes on
       * the calendar as pending when it's made and is confirmed when the last approver says yes.
       * Pending events show on the calendar marked "Needs approval" and stay out of Outlook. Nobody can
       * change these on the calendar itself. Never for every site. In the draft nothing reaches the real
       * calendar: create returns a "preview:" id and the rest do nothing.
       */
      form: {
        /** Its events, or only those with this ref. */
        list(ref?: string): FormCalendarEvent[];
        create(event: import("@lcs/sdk").CalendarEventInput, opts?: { ref?: string; pending?: boolean } & FormEventPeople): { id: string };
        /** Change it (scope/date as calendar.update), mark it pending or approved, and/or change who it invites (no event needed). */
        update(id: string, change: { scope?: "all" | "this" | "following"; date?: string; event?: import("@lcs/sdk").CalendarEventInput; pending?: boolean } & FormEventPeople): { id: string };
        setPending(id: string, pending: boolean): void;
        remove(id: string, opts?: { scope?: "all" | "this" | "following"; date?: string }): void;
      };
    };
    /**
     * Active staff: to choose approvers or find who to email (e.g. a site's managers: roles
     * ["site_manager", "admin"], site "AUD"). site matches people assigned to it and those who
     * see every site. Up to 500, by name.
     */
    directory(q?: { search?: string; roles?: string[]; site?: string; ids?: string[]; limit?: number }): StaffMember[];
    time: {
      /** New York "YYYY-MM-DD" of an ISO time. */
      dayOf(iso: string): string;
      /** ISO time of midnight starting a New York day. */
      startOfDay(day: string): string;
      addDays(day: string, n: number): string;
      minutesBetween(aIso: string, bIso: string): number;
      /** New York day, hour (0-23) and weekday (0 = Monday) of an ISO time. */
      partsOf(iso: string): { day: string; hour: number; weekday: number };
    };
    /**
     * Staff by user id (an entry's createdById): their name and profile color (null = the app's
     * default avatar navy, #2c3453). For "who recorded it" charts, colored as their avatars are.
     */
    people(ids: string[]): { id: string; name: string; avatarColor: string | null }[];
    /** This form's own files: read one back as a data: URL (600 KB at most) — e.g. a signature another form keeps inline. */
    files: {
      read(ref: import("@lcs/sdk").FileRef | string): string;
      /**
       * Keep uploads that a draft (or any record not yet saved as an entry) holds: an upload that isn't on an
       * entry is normally deleted after a day and only its uploader can see it. Kept ones last 180 days, and
       * anyone who can open this form can see them and save them on an entry — so a coworker can pick up the
       * draft. Call it when the draft saves, with the files in it. Returns how many were newly kept.
       * { forever: true } is for the form's own lists (an item list's photos, a logo in settings): never deleted,
       * until you release() them when the list stops using them (a photo replaced, an item removed).
       */
      keep(refs: (import("@lcs/sdk").FileRef | string)[], opts?: { forever?: boolean }): number;
      /** Files kept forever that a list no longer uses: they're deleted 180 days after they were uploaded. */
      release(refs: (import("@lcs/sdk").FileRef | string)[]): number;
    };
    /** Entries this form asked other forms to make (db.form(slug).entries.create), by the entry they came from. */
    jobs: {
      list(sourceEntryId: string): { id: string; form: string; status: "queued" | "running" | "done" | "failed"; error: string | null; entryId: string | null; label: string | null; at: string }[];
      /** Send a failed one again, with a reason when that form's rules asked for one. */
      retry(jobId: string, override?: string): { queued: boolean };
    };
    /** Goes to the editor's console (and the server log). */
    log(...args: unknown[]): void;
  }

  export interface IncomingEntry<T = Record<string, unknown>> {
    data: T;
    site: ServerSite | null;
    resident: ServerResident | null;
    occurredAt: string;
    clientId: string | null;
    /** A reason, when the person was asked for one and gave it. */
    override: string | null;
  }

  export interface BeforeCreateResult<T> {
    /** Refuse: field → message (422). */
    errors?: Record<string, string | undefined>;
    /** Allowed only with a reason: the person is shown these and asked why. */
    needsOverride?: string[];
    /** Replace the data that gets saved (e.g. add computed fields). */
    data?: T;
  }

  export interface ServerDefinition {
    /** Runs before every entry is saved. The server's word is final. */
    beforeCreate?(entry: IncomingEntry<any>, ctx: Ctx): BeforeCreateResult<any> | void | Promise<BeforeCreateResult<any> | void>;
    /** Runs after an entry is saved (notifications, follow-up records). */
    afterCreate?(entry: ServerEntry<any>, ctx: Ctx): void | Promise<void>;
    /**
     * Runs before an entry's data is changed with entries.update. Return errors to refuse, or data to
     * rewrite what's saved. (beforeCreate does not run on edits.)
     */
    beforeUpdate?(change: { entry: ServerEntry<any>; data: any; reason: string | null }, ctx: Ctx): { errors?: Record<string, string | undefined>; data?: any } | void | Promise<{ errors?: Record<string, string | undefined>; data?: any } | void>;
    /** Endpoints your pages call with actions.call(name, args). Return JSON. */
    actions?: Record<string, (args: any, ctx: Ctx) => unknown>;
  }

  /**
   * What the action named in form.json "home": { "action": "home" } returns. It runs as each person
   * when the Forms home loads (args: { home: true }); keep it quick (a count or two), and only read. The answer is
   * kept per person: for a minute as it is, then shown while the action runs again. page / params open that tab of the form. Up to 5 items and 3 tiles; return {} for none.
   */
  export interface HomeCards {
    /** Joins "Needs your attention". warn = amber, act soon; info = a reminder. */
    attention?: { title: string; detail?: string; action?: string; page?: string; params?: Record<string, string>; tone?: "warn" | "info" }[];
    /** Stat tiles in a row under the home screen's own. */
    tiles?: { label: string; value: string | number; hint?: string; page?: string; params?: Record<string, string>; /** The button on the form's card on Home ("Report an incident"; default "Open"). */ action?: string }[];
  }

  /** server/index.ts: `export default defineServer({ … })` */
  export function defineServer(def: ServerDefinition): ServerDefinition;

  /** Throw to refuse with a message the person sees (status 400). */
  export class UserError extends Error {}
}
