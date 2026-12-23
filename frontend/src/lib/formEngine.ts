// GENERATED from backend/src/forms/engine.ts by `npm run sync:engine` (backend). Do not edit here.
/**
 * The form engine: what a built form *means*, shared by the server and the
 * browser so both sides agree on it exactly.
 *
 *   - the lcs-form document types (a form is one JSON document)
 *   - the field type catalog (the builder palette, the MCP reference)
 *   - conditional logic (show/hide fields, pages and sections)
 *   - calculations (a small, safe expression language — never eval)
 *   - merge tags ({field_id}, {user:name}, {all_fields} …)
 *   - submission validation
 *
 * THIS FILE IS THE ORIGINAL. frontend/src/lib/formEngine.ts is a copy made by
 * `npm run sync:engine` (backend). Edit here, then sync; `npm run check:engine`
 * fails when the copies differ. It must stay dependency-free.
 */

// ───────────────────────── Document types ─────────────────────────

export const FORMAT = "lcs-form" as const;
export const FORMAT_VERSION = 1 as const;

export type FieldType =
  // Standard
  | "text" | "textarea" | "number" | "email" | "phone" | "url" | "date" | "time"
  | "select" | "multiselect" | "radio" | "checkbox" | "consent" | "hidden"
  // Advanced
  | "name" | "address" | "file" | "signature" | "rating" | "slider" | "likert" | "repeater" | "calculation"
  // Lantern
  | "site" | "resident"
  // Layout
  | "section" | "html" | "page"
  // Code
  | "code";

export interface Choice {
  label: string;
  value: string;
}

export type RuleOp =
  | "is" | "is_not" | "gt" | "lt" | "gte" | "lte"
  | "contains" | "not_contains" | "starts_with" | "ends_with" | "empty" | "not_empty";

export interface Rule {
  /** Field id the rule looks at. For name/address, "field.part" (e.g. "applicant.first"). */
  field: string;
  op: RuleOp;
  value?: string | number | boolean;
}

export interface Conditional {
  action: "show" | "hide";
  match: "all" | "any";
  rules: Rule[];
}

export interface CodeBlock {
  /** Markup placed in the block's body. */
  html?: string;
  css?: string;
  /**
   * Runs inside a sandboxed frame (no access to the app, its cookies or its
   * data). Talks to the form through the `lcs` object — see CODE_BLOCK_API.
   */
  js?: string;
  /** Starting height in pixels; the block can resize itself with lcs.resize(). */
  height?: number;
}

export interface Field {
  /** Stable key: entries, merge tags, rules and calculations all use it. a-z, 0-9, _. */
  id: string;
  type: FieldType;
  label: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  /** Starting value. Strings may use merge tags: {user:name}, {date:today}. */
  defaultValue?: unknown;
  width?: "full" | "half" | "third";
  /** Not shown to the person filling in (kept for "administrative" fields, set by entry editors). */
  adminOnly?: boolean;
  /** Can't be changed by the person filling in (shown, sent with its default). */
  readOnly?: boolean;
  conditional?: Conditional;
  cssClass?: string;

  // Text-like validation
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  patternMessage?: string;
  /** Rows for a textarea. */
  rows?: number;

  // number / slider / rating
  min?: number;
  max?: number;
  step?: number;
  /** Shown before / after a number ("$", "hrs"). */
  prefix?: string;
  suffix?: string;

  // date
  minDate?: string;
  maxDate?: string;
  /**
   * Put the date on the calendar of whoever files the entry: only they see it there and in their
   * Outlook, with a reminder the day before and on the day (services/entryDates.ts). `title` is
   * what it's called (default: the label); it goes to Outlook and in emails, so never an answer.
   * Inside a repeater, each row's date is one of its own.
   */
  calendar?: { title?: string };

  // choices (select, multiselect, radio, checkbox, likert columns)
  choices?: Choice[];
  /** radio / checkbox: add an "Other" option with a text box. */
  allowOther?: boolean;
  /** A text box that offers a list as people type, and still takes anything else: "job_titles" (every job title in the system). */
  suggest?: "job_titles";
  /**
   * text / select / radio: filled in when a resident is picked, with what the roster says of them:
   * "<resident field>.program" (or .unit, .name). A choice is matched by its value or its label.
   * It can be changed, and one that was changed is left alone.
   */
  fillFrom?: string;
  /** name / email: a staff member's name or address (not a resident's) may go in emails, like other answers. */
  inEmails?: boolean;
  /** radio / checkbox: lay choices out in columns. */
  columns?: 1 | 2 | 3;
  /** checkbox / multiselect: at most this many picked. */
  maxSelections?: number;

  // likert
  /** Statements, each rated on the `choices` scale. */
  statements?: Choice[];

  // name
  nameParts?: ("prefix" | "first" | "middle" | "last" | "suffix")[];
  // address
  addressParts?: ("line1" | "line2" | "city" | "state" | "zip" | "country")[];

  // file
  accept?: string;
  maxFiles?: number;
  maxSizeMb?: number;

  // consent
  consentText?: string;

  // repeater
  fields?: Field[];
  minRows?: number;
  maxRows?: number;
  addLabel?: string;

  // calculation
  expression?: string;
  decimals?: number;
  /** "number" | "currency" | "percent" */
  display?: "number" | "currency" | "percent";

  // resident
  /** Id of the site field that picks which roster to show. Empty = the form's site. */
  siteField?: string;
  /** Log a roster activity for the picked resident when the entry is saved (default true). */
  logActivity?: boolean;
  /** Only list residents flagged High Acuity on the roster. */
  highAcuityOnly?: boolean;

  // section / html / page
  /** HTML for an html block, or the lead text of a section / page. Merge tags work. */
  content?: string;
  /** page: label on the Next button. */
  nextLabel?: string;

  // code
  code?: CodeBlock;

  // signature
  /**
   * Signed after the entry is filed, by someone else (a supervisor, a licensed
   * reviewer), or by whoever filed it once the others have (`by` a submitter):
   * left out when the form is filled in, then signed on the entry by one of `by`
   * (services/signOff.ts). Its own conditional still decides whether an entry
   * needs it.
   */
  signOff?: SignOff;
}

export interface SignOff {
  /** Who may sign: the same kinds of people as a notification route's (forms/routingSchema.ts), resolved at the entry's site. */
  by: { kind: string; [key: string]: unknown }[];
  /** Other questions the signer fills in as they sign (a license number, the date), left out of filling too. */
  fields?: string[];
  /** What the signer is asked to do, in the request (plain text). */
  whatToDo?: string;
  /**
   * The id of another sign-off on the form that's signed first (a Program
   * Director's before a Vice President's). Its people are asked only once that
   * one is signed, or at once when this entry doesn't need that one.
   */
  after?: string;
  /** Others who may sign it too once it has waited `afterDays` (from when it could first be signed); they're asked once. */
  backup?: { by: { kind: string; [key: string]: unknown }[]; afterDays: number };
}

/** Questions answered after filing: each sign-off signature, and the questions its signer fills in. */
export function signOffFieldIds(doc: Pick<FormDoc, "fields">): Set<string> {
  const ids = new Set<string>();
  for (const f of doc.fields) {
    if (f.type !== "signature" || !f.signOff) continue;
    ids.add(f.id);
    for (const id of f.signOff.fields ?? []) ids.add(id);
  }
  return ids;
}

/** Whether whoever filed the entry signs this one themselves (staff signing after their supervisor). Otherwise nobody signs off their own entry. */
export const filerSigns = (f: Pick<Field, "signOff">): boolean => Boolean(f.signOff?.by?.some((r) => r.kind === "submitter"));

/** The same name written two ways compares equal: "Amber Hall - HASA-CoC Single Adults (85)" and "Amber Hall - HASA/CoC Single Adults". */
export const nameKey = (s: string) => s.replace(/\s*\(\d+\)\s*$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** What a resident's answer gives a question filled in from it (fillFrom), or undefined: nothing to give, or no such choice. */
function fillFromAnswer(f: Field, resident: unknown): string | undefined {
  const part = f.fillFrom?.split(".")[1] ?? "";
  const given = String((resident as Record<string, unknown> | null | undefined)?.[part] ?? "").trim();
  if (!given) return undefined;
  if (!hasChoices(f)) return given;
  const choices = f.choices ?? [];
  return (choices.find((c) => c.value === given) ?? choices.find((c) => nameKey(c.label) === nameKey(given)))?.value;
}

/**
 * The answers after a resident was picked, changed or cleared (`after`; `before` is what they were):
 * the questions filled in from that resident (fillFrom) follow, except one somebody answered themselves.
 */
export function fillFromResident(doc: Pick<FormDoc, "fields">, residentId: string, before: Values, after: Values): Values {
  let next = after;
  for (const f of doc.fields) {
    if (f.fillFrom?.split(".")[0] !== residentId) continue;
    const had = before[f.id];
    if (!isEmptyValue(had) && had !== fillFromAnswer(f, before[residentId])) continue;
    const now = fillFromAnswer(f, after[residentId]);
    if (now === had) continue;
    next = { ...next };
    if (now === undefined) delete next[f.id];
    else next[f.id] = now;
  }
  return next;
}

/**
 * What a staff member adding to an entry later (settings.editLater) can't change: a
 * signature once given, the site and the resident it's about once picked, admin-only
 * questions, and sign-offs (those change only by signing). `before` is the entry's answers.
 */
export function editLocks(doc: Pick<FormDoc, "fields">, before: Values): Set<string> {
  const locked = new Set(signOffFieldIds(doc));
  for (const f of doc.fields) {
    if (f.adminOnly) locked.add(f.id);
    else if ((f.type === "signature" || f.type === "site" || f.type === "resident") && !isEmptyValue(before[f.id])) locked.add(f.id);
  }
  return locked;
}

export interface Notification {
  id: string;
  name: string;
  enabled: boolean;
  /**
   * "email" sends mail; "webhook" POSTs the entry as signed JSON; "notify" is a
   * notification in the app (the bell), emailed too to whoever wants new-entry
   * notifications by email — each person chooses on their Profile.
   */
  kind: "email" | "webhook" | "notify";
  /**
   * email: comma-separated addresses; merge tags allowed ({email_field}).
   * notify: people with an account, by address ({user:email} is whoever filled it in).
   */
  to?: string;
  /** email: the subject. notify: the notification's title. Answer tags are dropped (it may be emailed). */
  subject?: string;
  /** notify: more detail, shown in the app only, so any merge tag works ({field_id}, {all_fields}). Plain text. */
  body?: string;
  /** notify: everyone with these roles… */
  roles?: string[];
  /** email and notify: what the reader has to do, shown in the email (plain text, no answer tags). */
  whatToDo?: string;
  /** email and notify: field ids whose answers go in the email, to Lantern addresses only (EMAIL_FIELD_TYPES). */
  fields?: string[];
  /** notify: …everyone in these staff groups (ids)… */
  groups?: string[];
  /** notify: …everyone with these positions (exact job titles, any case)… */
  titles?: string[];
  /** notify: needs attention now — always in the app, emailed at once, marked urgent. */
  urgent?: boolean;
  /** notify: …only those (by role, group or position) at the entry's site (people at every site always count). */
  siteOnly?: boolean;
  /** notify: the page it opens; the entry by default. Merge tags work ({entry:id}). */
  link?: string;
  /** webhook: where to POST. */
  url?: string;
  /** webhook: HMAC secret; the X-Lantern-Signature header is sha256=<hex>. */
  secret?: string;
  /** Only send when these rules pass. */
  conditional?: Conditional;
}

export interface FormSettings {
  submitLabel?: string;
  /**
   * Who can fill it in. "signed_in": anyone with an account. "roles": only
   * the listed roles. "public": anyone with the link, no sign-in (/p/<slug>).
   * "link": anyone outside Lantern, but only through an employee's own share
   * link (/s/<token>, backend services/shareLinks.ts); staff fill it signed in.
   */
  access?: { mode: "signed_in" | "roles" | "public" | "link"; roles?: string[] };
  /** Roles (besides Admin) that can read entries. Default: Main Office, Site Manager, Site Staff. */
  entriesRoles?: string[];
  /** Ask which site the entry is for (entries are then limited to that site's staff). */
  requireSite?: boolean;
  limits?: {
    maxEntries?: number;
    perUser?: { count: number; period: "day" | "week" | "month" | "ever" };
    /** ISO date-times. */
    opensAt?: string;
    closesAt?: string;
    closedMessage?: string;
  };
  confirmation?: {
    type: "message" | "redirect";
    /** HTML; merge tags work. */
    message?: string;
    url?: string;
    /** Show the person a copy of their answers under the message. */
    showSummary?: boolean;
  };
  notifications?: Notification[];
  progressBar?: boolean;
  /** Keep an unfinished form on the device so it survives a reload. Default true. */
  saveDrafts?: boolean;
  /** CSS applied to this form only (selectors are scoped to the form). */
  customCss?: string;
  /** Catalog icon key (see FORM_ICONS). */
  icon?: string;
  /**
   * A clinical record (diagnoses, medications, substance use, risk): its entries, their files
   * and exports are only for Admins and people who can see client information (clients.view),
   * on top of who sees entries; opening and exporting them is audited; its answers never go in
   * an email; exports carry the 42 CFR Part 2 notice (backend forms/clinical.ts).
   */
  clinical?: boolean;
  /**
   * Staff add to entries later: whoever can see an entry (and may fill the form in) can open it
   * again to fill in or change answers — one plan filled in over months (a service plan's monthly
   * check-ins), a case conference's later levels. Every change is kept on the entry with who made
   * it and when (backend forms/entries.ts updateEntry). Signatures, the site and the resident, once
   * answered, stay as they are (editLocks); a sign-off is asked for once its part is filled in.
   */
  editLater?: boolean;
}

export interface FormDoc {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  title: string;
  description?: string;
  fields: Field[];
  settings: FormSettings;
  /** The guided tutorial shown the first time someone opens the form. */
  tutorial?: FormTutorial;
  /** The language the form's own words are in (a code from the site's languages). Default "en". */
  language?: string;
  /**
   * The form in other languages, by language code: its title, each question's words and each
   * choice's label (by the choice's value, so answers stay the same whatever the language). Any
   * text left out shows in the form's own language. See "Languages" below.
   */
  translations?: Record<string, FormTranslation>;
}

export type Values = Record<string, unknown>;

// ───────────────────────── Tutorials ─────────────────────────
//
// A form's tutorial walks someone through it the first time they open it: one
// thing highlighted at a time, the rest of the screen dimmed and locked. Basic
// forms keep it in the document ("tutorial"); code forms in form.json. Both use
// this shape. The app's own welcome tour is built in code (frontend lib/tour).

/** Named spots on a basic form a step can highlight (`target`), besides a field (`field`). */
export const FORM_TUTORIAL_TARGETS: Record<string, string> = {
  title: "The form's title and description at the top.",
  site: "The “Which site is this for?” picker (forms with requireSite).",
  progress: "The page progress bar (forms with more than one page).",
  next: "The Next button (forms with more than one page).",
  back: "The Back button (from the second page on).",
  submit: "The Submit button.",
  entries: "The Entries link (people who can read entries).",
  help: "The “Show me how” button that replays this tutorial.",
};

/** Spots the app puts around every code form, besides a page's own data-tour anchors. */
export const APP_TUTORIAL_TARGETS: Record<string, string> = {
  tabs: "The row of tabs (pages) across the top.",
  "tab:<page id>": "One tab, e.g. tab:entries.",
  help: "The “Show me how” button that replays this tutorial.",
};

export type TutorialAction = "next" | "click" | "fill";
export type TutorialPlacement = "auto" | "top" | "bottom" | "left" | "right";
export type TutorialDevice = "phone" | "tablet" | "desktop";

export interface TutorialStep {
  /** Your own name for the step (unique), used in progress reports. */
  id?: string;
  title: string;
  /** Plain text: a blank line starts a paragraph, **bold** works, and {user:first} / {user:name} are filled in. */
  body?: string;
  /** Basic forms: the id of the field to highlight. */
  field?: string;
  /**
   * A named spot to highlight. Basic forms: a FORM_TUTORIAL_TARGETS key. Code forms: the value of a
   * data-tour="…" attribute in the page, or tabs / tab:<page id> / help. Neither field nor target: a
   * card in the middle of the screen.
   */
  target?: string;
  /** Code forms: the page (tab) the step is on; the tutorial opens it. Default: the previous step's page. */
  page?: string;
  /** Where the card goes, next to the highlighted spot. Default auto. Phones always use the top or bottom edge. */
  placement?: TutorialPlacement;
  /**
   * next (default): they look, then press Next. click: they have to tap the highlighted thing,
   * which moves the tutorial on. fill: they have to answer the highlighted field before Next unlocks.
   * Everything outside the highlighted spot is locked whichever it is.
   */
  action?: TutorialAction;
  /** Only for these roles (role keys). Admins see every step. */
  roles?: string[];
  /** Only on these kinds of device. */
  devices?: TutorialDevice[];
}

export interface FormTutorial {
  /** Raise it to show the tutorial again to everyone who saw an older one. Default 1. */
  version?: number;
  /** The tutorial's name on its cards ("How to record a meal"). Default: “How to use <form title>”. */
  title?: string;
  /** Start it by itself the first time someone opens the form. Default true. False: only from “Show me how”. */
  autoStart?: boolean;
  /** Who it starts by itself for (role keys). Default: everyone who can open the form. “Show me how” works for anyone. */
  roles?: string[];
  steps: TutorialStep[];
}

export const TUTORIAL_MAX_STEPS = 30;

/** The steps one person gets, on this kind of device. */
export function tutorialStepsFor(t: FormTutorial, who: { roleKey: string; device: TutorialDevice }): TutorialStep[] {
  return t.steps.filter(
    (s) => (!s.roles?.length || who.roleKey === "admin" || s.roles.includes(who.roleKey)) && (!s.devices?.length || s.devices.includes(who.device))
  );
}

/** Whether the tutorial starts by itself for this role (it can always be started by hand). */
export function tutorialAutoStartsFor(t: FormTutorial, roleKey: string): boolean {
  return t.autoStart !== false && (!t.roles?.length || t.roles.includes(roleKey));
}

/**
 * Problems with a tutorial that its JSON shape can't express: a step pointing at
 * a field or page that doesn't exist, an unknown spot, an action with nothing to act on.
 * A code form's own data-tour anchors live in its page code, so they're checked
 * (as warnings) where the pages are: apps/tutorialAnchors.ts.
 */
export function lintTutorial(
  t: FormTutorial,
  ctx: { kind: "basic"; fieldIds: Set<string> } | { kind: "code"; pages: Set<string> },
  base = "tutorial"
): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  if (!t.steps.length) problems.push({ path: `${base}.steps`, message: "A tutorial needs at least one step." });
  if (t.steps.length > TUTORIAL_MAX_STEPS) problems.push({ path: `${base}.steps`, message: `Keep a tutorial to ${TUTORIAL_MAX_STEPS} steps or fewer.` });
  const ids = new Set<string>();
  t.steps.forEach((s, i) => {
    const p = `${base}.steps[${i}]`;
    if (s.id) {
      if (ids.has(s.id)) problems.push({ path: `${p}.id`, message: `Two steps use the id "${s.id}".` });
      ids.add(s.id);
    }
    if (s.field && s.target) problems.push({ path: p, message: "A step highlights a field or a target, not both." });
    const action = s.action ?? "next";
    if (ctx.kind === "basic") {
      if (s.page) problems.push({ path: `${p}.page`, message: "page is for code forms. On a basic form, add a step on the Next button (target: \"next\", action: \"click\") to move on a page." });
      if (s.field && !ctx.fieldIds.has(s.field)) problems.push({ path: `${p}.field`, message: `No field with id "${s.field}".` });
      if (s.target && !(s.target in FORM_TUTORIAL_TARGETS)) problems.push({ path: `${p}.target`, message: `Unknown target "${s.target}". Targets: ${Object.keys(FORM_TUTORIAL_TARGETS).join(", ")} (or use field for a field).` });
      if (action === "fill" && !s.field) problems.push({ path: `${p}.action`, message: "A fill step needs a field to fill in." });
      if (action === "click" && s.target === "submit") problems.push({ path: `${p}.action`, message: "A click on Submit would send a real entry in the middle of the tutorial. Use next, and let them press it once the tutorial is over." });
    } else {
      if (s.field) problems.push({ path: `${p}.field`, message: "Code forms have no fields: put data-tour=\"…\" on the element in the page and use target." });
      if (s.page && !ctx.pages.has(s.page)) problems.push({ path: `${p}.page`, message: `No page "${s.page}". Pages: ${[...ctx.pages].join(", ")}.` });
      if (s.target?.startsWith("tab:") && !ctx.pages.has(s.target.slice(4))) problems.push({ path: `${p}.target`, message: `No page "${s.target.slice(4)}" for ${s.target}.` });
      if (s.target !== undefined && !/^(tab:)?[A-Za-z][\w-]{0,63}$/.test(s.target)) problems.push({ path: `${p}.target`, message: "A target is a data-tour name: letters, digits, - and _." });
    }
    if ((action === "click" || action === "fill") && !s.field && !s.target) problems.push({ path: `${p}.action`, message: `A ${action} step needs something highlighted (field or target).` });
    if (action === "fill" && s.target && ["tabs", "help", "submit", "next", "back", "progress", "title", "entries"].includes(s.target)) {
      problems.push({ path: `${p}.action`, message: `"${s.target}" can't be filled in; use click or next.` });
    }
  });
  return problems;
}

// ───────────────────────── Field catalog ─────────────────────────

export interface FieldTypeInfo {
  type: FieldType;
  label: string;
  group: "Standard" | "Choices" | "Advanced" | "Lantern" | "Layout" | "Code";
  description: string;
  /** Holds an answer (layout blocks don't). */
  input: boolean;
  /** Uses the `choices` list. */
  choices?: boolean;
  /** Shape of the stored value, for docs and exports. */
  value: string;
}

/**
 * The answers that may be chosen to appear in an email (a route's, a rule's or
 * a summary report's "Answers in the email"). Never a resident, a name, contact
 * details, a signature, a file or free paragraphs: those stay behind sign-in.
 */
export const EMAIL_FIELD_TYPES: FieldType[] = ["text", "number", "date", "time", "select", "radio", "checkbox", "multiselect", "consent", "rating", "slider", "calculation", "site"];

/**
 * May this field's answer go in an email? Its type allows it, or it's a staff
 * name or an email address marked inEmails (e.g. a new hire's personal email
 * for the IT vendor). Phone numbers, residents and files never do.
 */
export const canEmailField = (f: Pick<Field, "type" | "inEmails">) =>
  EMAIL_FIELD_TYPES.includes(f.type) || ((f.type === "name" || f.type === "email") && f.inEmails === true);

export const FIELD_TYPES: FieldTypeInfo[] = [
  { type: "text", label: "Single line", group: "Standard", input: true, value: "string", description: "One line of text. minLength, maxLength, pattern. suggest \"job_titles\": offers every job title in the system as they type; a new one can still be typed." },
  { type: "textarea", label: "Paragraph", group: "Standard", input: true, value: "string", description: "Several lines of text. rows, maxLength." },
  { type: "number", label: "Number", group: "Standard", input: true, value: "number", description: "A number. min, max, step, prefix, suffix." },
  { type: "email", label: "Email", group: "Standard", input: true, value: "string", description: "An email address, checked for shape. suffix \"@domain\" (e.g. \"@lanterncommunity.org\"): people type the name, the whole address is kept. inEmails: true lets a staff member's address (never a resident's) be picked as a route's answer in the email, like a name." },
  { type: "phone", label: "Phone", group: "Standard", input: true, value: "string", description: "A phone number (10+ digits)." },
  { type: "url", label: "Website", group: "Standard", input: true, value: "string", description: "An http(s) link." },
  { type: "date", label: "Date", group: "Standard", input: true, value: "string YYYY-MM-DD", description: "A calendar date. minDate / maxDate accept YYYY-MM-DD or 'today'." },
  { type: "time", label: "Time", group: "Standard", input: true, value: "string HH:MM", description: "A time of day, 24-hour." },
  { type: "hidden", label: "Hidden", group: "Standard", input: true, value: "string", description: "Not shown; carries defaultValue (merge tags work, e.g. {user:email})." },
  { type: "select", label: "Dropdown", group: "Choices", input: true, choices: true, value: "string (a choice value)", description: "Pick one from a list." },
  { type: "multiselect", label: "Multi-select", group: "Choices", input: true, choices: true, value: "string[]", description: "Pick several from a searchable list. maxSelections." },
  { type: "radio", label: "Multiple choice", group: "Choices", input: true, choices: true, value: "string", description: "Pick one; all options visible. allowOther, columns." },
  { type: "checkbox", label: "Checkboxes", group: "Choices", input: true, choices: true, value: "string[]", description: "Tick any number. allowOther, columns, maxSelections." },
  { type: "consent", label: "Consent", group: "Choices", input: true, value: "boolean", description: "A single 'I agree' tick box. consentText." },
  { type: "likert", label: "Likert / matrix", group: "Choices", input: true, choices: true, value: "{ [rowValue]: columnValue }", description: "Several statements (`statements`) rated on one scale (choices)." },
  { type: "name", label: "Name", group: "Advanced", input: true, value: "{ prefix?, first, middle?, last, suffix? }", description: "A person's name in parts. nameParts. inEmails: true lets a staff member's name (never a resident's) go in emails to Lantern addresses." },
  { type: "address", label: "Address", group: "Advanced", input: true, value: "{ line1, line2?, city, state, zip, country? }", description: "A postal address. addressParts." },
  { type: "file", label: "File upload", group: "Advanced", input: true, value: "[{ id, name, size, mime }]", description: "Upload files. accept, maxFiles, maxSizeMb (max 50; photos are shrunk on the device and not held to it)." },
  { type: "signature", label: "Signature", group: "Advanced", input: true, value: "PNG data URL", description: "Sign with a finger, mouse or pen." },
  { type: "rating", label: "Rating", group: "Advanced", input: true, value: "number", description: "Stars from 1 to max (default 5)." },
  { type: "slider", label: "Slider", group: "Advanced", input: true, value: "number", description: "A range slider. min, max, step." },
  { type: "repeater", label: "Repeater", group: "Advanced", input: true, value: "Values[] (one per row)", description: "A group of sub-fields (fields) the person can add rows of. minRows, maxRows." },
  { type: "calculation", label: "Calculation", group: "Advanced", input: true, value: "number | string", description: "Worked out from other fields with `expression`. Read-only; recomputed on the server." },
  { type: "site", label: "Site", group: "Lantern", input: true, value: "string (site code)", description: "Pick a Lantern site, limited to the person's own sites." },
  { type: "resident", label: "Resident", group: "Lantern", input: true, value: "{ id, name, unit, program? }", description: "Pick a resident from a site's roster (siteField). Logs roster activity. highAcuityOnly lists only High Acuity residents. program: the funded program they live under (their stay's, else their unit's; case management), for rules such as client.program contains HASA." },
  { type: "section", label: "Section", group: "Layout", input: false, value: "—", description: "A heading that groups the fields after it. Its conditional hides the whole section." },
  { type: "html", label: "Content", group: "Layout", input: false, value: "—", description: "Text, links, images (HTML in `content`). Merge tags work." },
  { type: "page", label: "Page break", group: "Layout", input: false, value: "—", description: "Starts a new page. Its conditional skips the whole page." },
  { type: "code", label: "Custom code", group: "Code", input: true, value: "whatever the code sets", description: "Your own HTML/CSS/JS in a sandboxed frame (`code`). Can read answers and set its own value." },
];

export const FIELD_TYPE_KEYS = FIELD_TYPES.map((t) => t.type);

export function typeInfo(type: string): FieldTypeInfo | undefined {
  return FIELD_TYPES.find((t) => t.type === type);
}

export const isInputField = (f: Pick<Field, "type">) => Boolean(typeInfo(f.type)?.input);
export const hasChoices = (f: Pick<Field, "type">) => Boolean(typeInfo(f.type)?.choices);

export const NAME_PARTS = { prefix: "Prefix", first: "First", middle: "Middle", last: "Last", suffix: "Suffix" } as const;
export const ADDRESS_PARTS = { line1: "Street address", line2: "Address line 2", city: "City", state: "State", zip: "ZIP code", country: "Country" } as const;
export const DEFAULT_NAME_PARTS: NonNullable<Field["nameParts"]> = ["first", "last"];
export const DEFAULT_ADDRESS_PARTS: NonNullable<Field["addressParts"]> = ["line1", "line2", "city", "state", "zip"];

/** The documented `lcs` API a custom code block runs against. */
export const CODE_BLOCK_API = `lcs.value            // this block's current value
lcs.values           // every answer in the form, by field id (read-only copy)
lcs.setValue(v)      // store a value for this block (any JSON)
lcs.setValid(ok, message?)  // block submit until ok is true
lcs.onChange(fn)     // fn(values) whenever any answer changes
lcs.resize(px?)      // fit the frame to its content, or a given height
lcs.user             // { name, email } of the person filling in (null on public forms)`;

export const PERIOD_LABELS = { day: "a day", week: "a week", month: "a month", ever: "in total" } as const;

// ───────────────────────── Helpers ─────────────────────────

/** Every field, with repeater sub-fields excluded (they live inside their row). */
export function topLevelInputs(doc: Pick<FormDoc, "fields">): Field[] {
  return doc.fields.filter(isInputField);
}

export function findField(doc: Pick<FormDoc, "fields">, id: string): Field | undefined {
  return doc.fields.find((f) => f.id === id);
}

export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).every(isEmptyValue);
  return false;
}

/** A valid field id: starts with a letter, then letters, digits, underscores. */
export const FIELD_ID_RE = /^[a-z][a-z0-9_]{0,63}$/;

/** A new unique id from a label ("Date of birth" → "date_of_birth", "date_of_birth_2"). */
export function makeFieldId(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (!base || !/^[a-z]/.test(base)) base = `field${base ? `_${base}` : ""}`;
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** Resolve "today", "today+7", "today-30" or a literal YYYY-MM-DD. */
export function resolveDate(spec: string | undefined, now = new Date()): string | undefined {
  if (!spec) return undefined;
  const m = /^today\s*([+-]\s*\d+)?$/i.exec(spec.trim());
  if (!m) return spec;
  const d = new Date(now);
  if (m[1]) d.setDate(d.getDate() + Number(m[1].replace(/\s/g, "")));
  return isoDate(d);
}

export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

/** HH:MM on the 24-hour clock, the value of an <input type="time">. The device's own time, like isoDate. */
export function clockTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Month names for {date:month}, {date:last_month} and {date:pay_month}, on New York's calendar.
 * pay_month is the month a payment or report is usually for: last month during the first
 * 10 days of a month, this month after that.
 */
export function monthTag(which: "month" | "last_month" | "pay_month", now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).formatToParts(now);
  const month = Number(parts.find((p) => p.type === "month")?.value) - 1;
  const day = Number(parts.find((p) => p.type === "day")?.value);
  const back = which === "last_month" || (which === "pay_month" && day <= 10);
  return MONTHS[(month + (back ? 11 : 0)) % 12];
}

// ───────────────────────── Reading a value ─────────────────────────

/** A field's value as the rules and calculations see it ("applicant.first" reaches a part). */
export function readPath(values: Values, path: string): unknown {
  const [id, part] = path.split(".");
  const v = values[id];
  if (part === undefined) return v;
  if (v && typeof v === "object" && !Array.isArray(v)) return (v as Record<string, unknown>)[part];
  return undefined;
}

function asNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = Number(v.replace(/[$,%\s]/g, ""));
    return Number.isFinite(n) ? n : NaN;
  }
  if (Array.isArray(v)) return v.length;
  return NaN;
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.map(asText).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.name === "string") return o.name;
    return Object.values(o).filter((x) => !isEmptyValue(x)).map(asText).join(" ");
  }
  return String(v);
}

// ───────────────────────── Conditional logic ─────────────────────────

export function ruleMatches(rule: Rule, values: Values): boolean {
  const v = readPath(values, rule.field);
  const target = rule.value;
  switch (rule.op) {
    case "empty":
      return isEmptyValue(v);
    case "not_empty":
      return !isEmptyValue(v);
    case "is":
      return equalsLoose(v, target);
    case "is_not":
      return !equalsLoose(v, target);
    case "gt":
    case "lt":
    case "gte":
    case "lte": {
      // Dates compare as strings (YYYY-MM-DD sorts correctly); everything else numerically.
      const dateLike = typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && typeof target === "string";
      const a = dateLike ? (v as string) : asNumber(v);
      const b = dateLike ? resolveDate(String(target)) ?? "" : asNumber(target);
      if (!dateLike && (Number.isNaN(a) || Number.isNaN(b))) return false;
      if (rule.op === "gt") return a > b;
      if (rule.op === "lt") return a < b;
      if (rule.op === "gte") return a >= b;
      return a <= b;
    }
    case "contains":
      return Array.isArray(v) ? v.some((x) => equalsLoose(x, target)) : asText(v).toLowerCase().includes(String(target ?? "").toLowerCase());
    case "not_contains":
      return !(Array.isArray(v) ? v.some((x) => equalsLoose(x, target)) : asText(v).toLowerCase().includes(String(target ?? "").toLowerCase()));
    case "starts_with":
      return asText(v).toLowerCase().startsWith(String(target ?? "").toLowerCase());
    case "ends_with":
      return asText(v).toLowerCase().endsWith(String(target ?? "").toLowerCase());
    default:
      return false;
  }
}

/** Case-insensitive, and an array "is" X when it includes X (a checkbox list). */
function equalsLoose(v: unknown, target: unknown): boolean {
  if (Array.isArray(v)) return v.some((x) => equalsLoose(x, target));
  if (typeof v === "boolean" || typeof target === "boolean") return String(v ?? false) === String(target ?? false);
  if (v && typeof v === "object" && "id" in (v as object)) return String((v as { id: unknown }).id) === String(target);
  return String(v ?? "").trim().toLowerCase() === String(target ?? "").trim().toLowerCase();
}

export function conditionPasses(c: Conditional | undefined, values: Values): boolean {
  if (!c || !c.rules?.length) return true;
  const hits = c.rules.map((r) => ruleMatches(r, values));
  const matched = c.match === "any" ? hits.some(Boolean) : hits.every(Boolean);
  return c.action === "hide" ? !matched : matched;
}

export interface PageInfo {
  /** Index into the pages array. */
  index: number;
  /** The page-break field that starts it (none for the first page). */
  pageField?: Field;
  fields: Field[];
}

/** Split fields into pages at each page break. There is always at least one page. */
export function pagesOf(doc: Pick<FormDoc, "fields">): PageInfo[] {
  const pages: PageInfo[] = [{ index: 0, fields: [] }];
  for (const f of doc.fields) {
    if (f.type === "page") pages.push({ index: pages.length, pageField: f, fields: [] });
    else pages[pages.length - 1].fields.push(f);
  }
  // A leading page break makes an empty first page; drop it.
  if (pages.length > 1 && pages[0].fields.length === 0) {
    pages.shift();
    pages.forEach((p, i) => (p.index = i));
  }
  return pages;
}

/**
 * Which fields are showing for these answers. A field is visible when its own
 * rule passes, its section's rule passes and its page's rule passes. Rules
 * that read a hidden field see it as empty, so a chain of rules collapses the
 * way people expect. Iterates until stable (a rule can depend on a field that
 * comes later). Questions signed after filing (signOffFieldIds) are left out
 * unless includeSignOff: the person filling in never sees them.
 */
export function visibleFieldIds(doc: Pick<FormDoc, "fields">, values: Values, opts: { includeAdminOnly?: boolean; includeSignOff?: boolean } = {}): Set<string> {
  let current = { ...values };
  let visible = new Set<string>();
  const later = opts.includeSignOff ? new Set<string>() : signOffFieldIds(doc);
  for (let pass = 0; pass < 6; pass++) {
    const next = new Set<string>();
    let pageOn = true;
    let sectionOn = true;
    for (const f of doc.fields) {
      if (f.type === "page") {
        pageOn = conditionPasses(f.conditional, current);
        sectionOn = true;
        if (pageOn) next.add(f.id);
        continue;
      }
      if (f.type === "section") {
        sectionOn = conditionPasses(f.conditional, current);
        if (pageOn && sectionOn) next.add(f.id);
        continue;
      }
      if (f.adminOnly && !opts.includeAdminOnly) continue;
      if (later.has(f.id)) continue;
      if (pageOn && sectionOn && conditionPasses(f.conditional, current)) next.add(f.id);
    }
    // A sign-off's own questions (a license number) show only with the sign-off they belong to.
    if (opts.includeSignOff) {
      for (const f of doc.fields) if (f.type === "signature" && f.signOff && !next.has(f.id)) for (const id of f.signOff.fields ?? []) next.delete(id);
    }
    const same = next.size === visible.size && [...next].every((id) => visible.has(id));
    visible = next;
    if (same && pass > 0) break;
    current = Object.fromEntries(Object.entries(values).filter(([k]) => visible.has(k) || !doc.fields.some((f) => f.id === k)));
  }
  return visible;
}

// ───────────────────────── Expressions ─────────────────────────
//
// Calculations use a tiny language, parsed here — never eval'd — so a form
// definition from an import or an LLM can't run code on the server.
//
//   {qty} * {price}            field references in braces ("{applicant.first}" reaches a part)
//   + - * / % ^  ( )           arithmetic
//   == != > < >= <=  && || !   comparisons and logic
//   "text"  'text'             strings; + joins text when either side is text
//   sum(a, b, …) min max avg round(x, places) floor ceil abs
//   if(condition, then, else)  len(x)  count(list)  concat(…)  upper lower
//   today()  days_between(dateA, dateB)  age(date)  year(date)

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "ref"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
  | { t: "(" }
  | { t: ")" }
  | { t: "," };

export class ExprError extends Error {}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "{") {
      const end = src.indexOf("}", i);
      if (end < 0) throw new ExprError("A { has no closing }.");
      out.push({ t: "ref", v: src.slice(i + 1, end).trim() });
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\" && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        s += src[j++];
      }
      if (j >= src.length) throw new ExprError("A string has no closing quote.");
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?/i.exec(src.slice(i));
      if (!m) throw new ExprError(`Unexpected "${c}".`);
      out.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[a-z_]/i.test(c)) {
      const m = /^[a-z_][a-z0-9_]*/i.exec(src.slice(i))!;
      const word = m[0].toLowerCase();
      if (word === "true" || word === "false") out.push({ t: "num", v: word === "true" ? 1 : 0 });
      else if (word === "and") out.push({ t: "op", v: "&&" });
      else if (word === "or") out.push({ t: "op", v: "||" });
      else if (word === "not") out.push({ t: "op", v: "!" });
      else out.push({ t: "id", v: word });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", ">=", "<=", "&&", "||"].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/%^<>!".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (c === "=") { out.push({ t: "op", v: "==" }); i++; continue; }
    if (c === "(") { out.push({ t: "(" }); i++; continue; }
    if (c === ")") { out.push({ t: ")" }); i++; continue; }
    if (c === ",") { out.push({ t: "," }); i++; continue; }
    throw new ExprError(`Unexpected "${c}".`);
  }
  return out;
}

type Node =
  | { k: "lit"; v: number | string }
  | { k: "ref"; path: string }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

const PREC: Record<string, number> = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6, "^": 7 };

export function parseExpression(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const expr = (minPrec: number): Node => {
    let left = unary();
    for (;;) {
      const t = peek();
      if (!t || t.t !== "op" || PREC[t.v] === undefined || PREC[t.v] < minPrec) break;
      p++;
      // ^ is right-associative; everything else left.
      const right = expr(t.v === "^" ? PREC[t.v] : PREC[t.v] + 1);
      left = { k: "bin", op: t.v, a: left, b: right };
    }
    return left;
  };
  const unary = (): Node => {
    const t = peek();
    if (t && t.t === "op" && (t.v === "-" || t.v === "!" || t.v === "+")) {
      p++;
      return { k: "un", op: t.v, a: unary() };
    }
    return primary();
  };
  const primary = (): Node => {
    const t = toks[p++];
    if (!t) throw new ExprError("The expression ends too early.");
    if (t.t === "num") return { k: "lit", v: t.v };
    if (t.t === "str") return { k: "lit", v: t.v };
    if (t.t === "ref") return { k: "ref", path: t.v };
    if (t.t === "(") {
      const e = expr(1);
      if (toks[p++]?.t !== ")") throw new ExprError("A ( has no closing ).");
      return e;
    }
    if (t.t === "id") {
      if (!(t.v in FUNCTIONS)) throw new ExprError(`Unknown function "${t.v}".`);
      if (toks[p++]?.t !== "(") throw new ExprError(`${t.v} needs ( ) after it.`);
      const args: Node[] = [];
      if (peek()?.t !== ")") {
        for (;;) {
          args.push(expr(1));
          const sep = toks[p++];
          if (sep?.t === ")") break;
          if (sep?.t !== ",") throw new ExprError(`Expected , or ) in ${t.v}( ).`);
        }
      } else p++;
      return { k: "call", name: t.v, args };
    }
    throw new ExprError("Unexpected symbol in the expression.");
  };
  const tree = expr(1);
  if (p < toks.length) throw new ExprError("Unexpected text after the end of the expression.");
  return tree;
}

type V = number | string | unknown[] | boolean | null | undefined | object;

const num = (v: V) => { const n = asNumber(v); return Number.isNaN(n) ? 0 : n; };
const truthy = (v: V) => (typeof v === "number" ? v !== 0 : typeof v === "string" ? v !== "" : Array.isArray(v) ? v.length > 0 : Boolean(v));
const dayMs = 86_400_000;
const parseDay = (v: V) => { const s = asText(v); const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
const flat = (args: V[]) => args.flatMap((a) => (Array.isArray(a) ? a : [a])) as V[];

const FUNCTIONS: Record<string, (args: V[]) => V> = {
  sum: (a) => flat(a).reduce<number>((s, x) => s + num(x), 0),
  min: (a) => { const n = flat(a).map(num); return n.length ? Math.min(...n) : 0; },
  max: (a) => { const n = flat(a).map(num); return n.length ? Math.max(...n) : 0; },
  avg: (a) => { const n = flat(a).map(num); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : 0; },
  round: ([x, d]) => { const f = 10 ** num(d ?? 0); return Math.round(num(x) * f) / f; },
  floor: ([x]) => Math.floor(num(x)),
  ceil: ([x]) => Math.ceil(num(x)),
  abs: ([x]) => Math.abs(num(x)),
  if: ([c, a, b]) => (truthy(c) ? a : b),
  len: ([x]) => (Array.isArray(x) ? x.length : asText(x).length),
  count: ([x]) => (Array.isArray(x) ? x.length : isEmptyValue(x) ? 0 : 1),
  concat: (a) => a.map(asText).join(""),
  upper: ([x]) => asText(x).toUpperCase(),
  lower: ([x]) => asText(x).toLowerCase(),
  today: () => isoDate(new Date()),
  days_between: ([a, b]) => { const x = parseDay(a), y = parseDay(b); return Number.isNaN(x) || Number.isNaN(y) ? 0 : Math.round((y - x) / dayMs); },
  age: ([d]) => {
    const t = parseDay(d);
    if (Number.isNaN(t)) return 0;
    const born = new Date(t), now = new Date();
    let years = now.getFullYear() - born.getUTCFullYear();
    if (now.getMonth() < born.getUTCMonth() || (now.getMonth() === born.getUTCMonth() && now.getDate() < born.getUTCDate())) years--;
    return years;
  },
  year: ([d]) => { const t = parseDay(d); return Number.isNaN(t) ? 0 : new Date(t).getUTCFullYear(); },
};

export const EXPRESSION_FUNCTIONS = Object.keys(FUNCTIONS);

function evalNode(n: Node, values: Values): V {
  switch (n.k) {
    case "lit":
      return n.v;
    case "ref": {
      const v = readPath(values, n.path);
      if (typeof v === "number" || Array.isArray(v)) return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
      return (v ?? "") as V;
    }
    case "un": {
      const a = evalNode(n.a, values);
      if (n.op === "-") return -num(a);
      if (n.op === "!") return truthy(a) ? 0 : 1;
      return num(a);
    }
    case "bin": {
      if (n.op === "&&") return truthy(evalNode(n.a, values)) && truthy(evalNode(n.b, values)) ? 1 : 0;
      if (n.op === "||") return truthy(evalNode(n.a, values)) || truthy(evalNode(n.b, values)) ? 1 : 0;
      const a = evalNode(n.a, values);
      const b = evalNode(n.b, values);
      switch (n.op) {
        case "+":
          return typeof a === "string" || typeof b === "string" ? asText(a) + asText(b) : num(a) + num(b);
        case "-": return num(a) - num(b);
        case "*": return num(a) * num(b);
        case "/": return num(b) === 0 ? 0 : num(a) / num(b);
        case "%": return num(b) === 0 ? 0 : num(a) % num(b);
        case "^": return num(a) ** num(b);
        case "==": return equalsLoose(a, b) ? 1 : 0;
        case "!=": return equalsLoose(a, b) ? 0 : 1;
        default: {
          const bothText = typeof a === "string" && typeof b === "string" && (Number.isNaN(Number(a)) || Number.isNaN(Number(b)));
          const x = bothText ? a : num(a), y = bothText ? b : num(b);
          if (n.op === ">") return x > y ? 1 : 0;
          if (n.op === "<") return x < y ? 1 : 0;
          if (n.op === ">=") return x >= y ? 1 : 0;
          return x <= y ? 1 : 0;
        }
      }
    }
    case "call":
      return FUNCTIONS[n.name](n.args.map((a) => evalNode(a, values)));
  }
}

/** Field ids an expression reads. */
export function expressionRefs(src: string): string[] {
  try {
    return tokenize(src).filter((t): t is { t: "ref"; v: string } => t.t === "ref").map((t) => t.v.split(".")[0]);
  } catch {
    return [];
  }
}

export function evaluate(src: string, values: Values): number | string {
  const v = evalNode(parseExpression(src), values);
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  return asText(v as V);
}

function roundTo(v: number | string, decimals: number | undefined) {
  if (typeof v !== "number") return v;
  const d = decimals ?? 2;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

/**
 * Fill in every calculation field, in order, so one calculation can use
 * another above it. A broken expression gives an empty value rather than
 * breaking the form (the builder reports it before it's ever published).
 */
export function applyCalculations(doc: Pick<FormDoc, "fields">, values: Values): Values {
  const out = { ...values };
  for (const f of doc.fields) {
    if (f.type !== "calculation" || !f.expression) continue;
    try {
      out[f.id] = roundTo(evaluate(f.expression, out), f.decimals);
    } catch {
      out[f.id] = "";
    }
  }
  return out;
}

// ───────────────────────── Display ─────────────────────────

function choiceLabel(f: Field, value: unknown): string {
  const hit = f.choices?.find((c) => c.value === value);
  return hit ? hit.label : asText(value);
}

/**
 * A Site question's answer is kept as the site's code (rules and routing
 * compare codes, {field:value} gives it); a person reads the site's name. Each
 * side tells the engine the names it knows: the server's site list
 * (services/siteNames.ts), the app's (lib/siteNames.ts). A code it doesn't know
 * shows as itself.
 */
let siteNameOf: (code: string) => string | undefined = () => undefined;
export function setSiteNameLookup(lookup: (code: string) => string | undefined) {
  siteNameOf = lookup;
}

/** One answer as a person reads it — used by entries, exports, emails and merge tags. */
/** A time answer ("13:05") as people read it in an email ("1:05 PM"). Anything else is left as it is. */
export function timeLabel(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (!m) return value == null ? "" : String(value);
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

export function formatValue(f: Field, value: unknown): string {
  if (isEmptyValue(value)) return "";
  switch (f.type) {
    case "select":
    case "radio":
      return choiceLabel(f, value);
    case "checkbox":
    case "multiselect":
      return (Array.isArray(value) ? value : [value]).map((v) => choiceLabel(f, v)).join(", ");
    case "consent":
      return value === true ? "Agreed" : "Not agreed";
    case "name": {
      const o = value as Record<string, string>;
      return ["prefix", "first", "middle", "last", "suffix"].map((k) => o[k]).filter(Boolean).join(" ");
    }
    case "address": {
      const o = value as Record<string, string>;
      const cityLine = [o.city, [o.state, o.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      return [o.line1, o.line2, cityLine, o.country].filter(Boolean).join(", ");
    }
    case "file":
      return (value as { name: string }[]).map((x) => x.name).join(", ");
    case "signature":
      return "Signed";
    case "rating":
      return `${value} / ${f.max ?? 5}`;
    case "likert": {
      const o = value as Record<string, string>;
      return (f.statements ?? []).filter((r) => o[r.value]).map((r) => `${r.label}: ${choiceLabel(f, o[r.value])}`).join("; ");
    }
    case "repeater": {
      const rows = value as Values[];
      return rows
        .map((row, i) => `#${i + 1} ${(f.fields ?? []).filter(isInputField).map((sf) => `${sf.label}: ${formatValue(sf, row[sf.id])}`).filter((s) => !s.endsWith(": ")).join(", ")}`)
        .join("; ");
    }
    case "resident": {
      const o = value as { name?: string; unit?: string };
      return [o.name, o.unit ? `(${o.unit})` : ""].filter(Boolean).join(" ");
    }
    case "site": {
      const code = asText(value);
      return siteNameOf(code) ?? code;
    }
    case "calculation": {
      if (typeof value !== "number") return asText(value);
      if (f.display === "currency") return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
      if (f.display === "percent") return `${value}%`;
      return String(value);
    }
    case "number":
      return `${f.prefix ?? ""}${value}${f.suffix ? ` ${f.suffix}` : ""}`;
    case "code":
      return typeof value === "string" ? value : JSON.stringify(value);
    default:
      return asText(value);
  }
}

// ───────────────────────── Merge tags ─────────────────────────

export interface MergeContext {
  values: Values;
  doc: Pick<FormDoc, "fields" | "title">;
  user?: { name: string; email: string } | null;
  entry?: { id: string; createdAt?: string | Date } | null;
  site?: { name: string; code: string } | null;
  /** Escape answers for an HTML context (emails, content blocks). */
  html?: boolean;
  /** Absolute link to the entry, for notifications. */
  entryUrl?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function allFieldsText(ctx: MergeContext): string {
  const visible = visibleFieldIds(ctx.doc, ctx.values);
  const rows = ctx.doc.fields
    .filter((f) => isInputField(f) && f.type !== "hidden" && visible.has(f.id))
    .map((f) => [f.label, formatValue(f, ctx.values[f.id])] as const)
    .filter(([, v]) => v !== "");
  if (!ctx.html) return rows.map(([l, v]) => `${l}: ${v}`).join("\n");
  return `<table cellpadding="6" style="border-collapse:collapse">${rows
    .map(([l, v]) => `<tr><td style="border-bottom:1px solid #e5e7eb;color:#555;vertical-align:top"><b>${esc(l)}</b></td><td style="border-bottom:1px solid #e5e7eb">${esc(v)}</td></tr>`)
    .join("")}</table>`;
}

/**
 * Replace merge tags. Unknown tags are left as written so a typo is visible
 * rather than silently blank.
 *   {field_id} {field_id.part} {field_id:value}   an answer (label form, or raw value)
 *   {all_fields}  {form:title}  {entry:id}  {entry:url}  {entry:date}
 *   {user:name}  {user:email}  {site:name}  {site:code}  {date:today}  {date:now}  {time:now}
 *   {date:month}  {date:last_month}  {date:pay_month}   month names (see monthTag)
 */
export function renderTemplate(tpl: string | undefined, ctx: MergeContext): string {
  if (!tpl) return "";
  const out = (s: string) => (ctx.html ? esc(s) : s);
  return tpl.replace(/\{([a-z][a-z0-9_]*)(?:([.:])([a-z0-9_]+))?\}/gi, (whole, key: string, sep?: string, sub?: string) => {
    const k = key.toLowerCase();
    if (k === "all_fields" && !sep) return allFieldsText(ctx);
    if (sep === ":") {
      switch (`${k}:${sub}`) {
        case "form:title": return out(ctx.doc.title);
        case "entry:id": return out(ctx.entry?.id ?? "");
        case "entry:url": return out(ctx.entryUrl ?? "");
        case "entry:date": return out(ctx.entry?.createdAt ? new Date(ctx.entry.createdAt).toLocaleString("en-US", { timeZone: "America/New_York" }) : "");
        case "user:name": return out(ctx.user?.name ?? "");
        case "user:email": return out(ctx.user?.email ?? "");
        case "site:name": return out(ctx.site?.name ?? "");
        case "site:code": return out(ctx.site?.code ?? "");
        case "date:today": return out(isoDate(new Date()));
        case "time:now": return out(clockTime(new Date()));
        case "date:month":
        case "date:last_month":
        case "date:pay_month": return out(monthTag(sub as "month" | "last_month" | "pay_month"));
        case "date:now": return out(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
      }
    }
    const f = ctx.doc.fields.find((x) => x.id === key);
    if (!f) return whole;
    if (sep === ".") return out(asText(readPath(ctx.values, `${key}.${sub}`)));
    if (sep === ":" && sub === "value") return out(asText(ctx.values[key]));
    return out(formatValue(f, ctx.values[key]));
  });
}

/** Resolve a default value (merge tags in strings) for a fresh form. */
export function initialValues(doc: Pick<FormDoc, "fields" | "title">, ctx: Omit<MergeContext, "values" | "doc">): Values {
  const out: Values = {};
  for (const f of doc.fields) {
    if (!isInputField(f) || f.defaultValue === undefined || f.defaultValue === null) continue;
    out[f.id] = typeof f.defaultValue === "string" ? renderTemplate(f.defaultValue, { ...ctx, values: {}, doc }) : f.defaultValue;
  }
  return applyCalculations(doc, out);
}

// ───────────────────────── Validation ─────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SIGNATURE_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export type Errors = Record<string, string>;

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Problem with one field's value, or null. `values` is the whole form (for context). */
export function fieldError(f: Field, value: unknown, tr: Tr = plainText): string | null {
  const empty = isEmptyValue(value) || (f.type === "consent" && value !== true);
  if (empty) return f.required && f.type !== "calculation" ? (f.type === "consent" ? tr("Please tick to agree.") : tr("This is required.")) : null;

  const text = typeof value === "string" ? value : null;
  switch (f.type) {
    case "text":
    case "textarea":
    case "hidden": {
      if (text === null) return tr("Expected text.");
      if (f.minLength && text.length < f.minLength) return tr("At least {n} characters.", { n: f.minLength });
      if (f.maxLength && text.length > f.maxLength) return tr("At most {n} characters.", { n: f.maxLength });
      if (f.pattern) {
        try {
          if (!new RegExp(`^(?:${f.pattern})$`).test(text)) return f.patternMessage || tr("That isn't in the expected format.");
        } catch {
          /* a bad pattern is reported by the builder, not the person filling in */
        }
      }
      return text.length > 20000 ? tr("That's too long.") : null;
    }
    case "email":
      return text !== null && EMAIL_RE.test(text.trim()) ? null : tr("Enter an email address, like name@example.org.");
    case "phone":
      return text !== null && text.replace(/\D/g, "").length >= 10 && text.length <= 30 ? null : tr("Enter a phone number with area code.");
    case "url":
      return text !== null && /^https?:\/\/[^\s]+\.[^\s]+/.test(text.trim()) ? null : tr("Enter a full link starting with https://.");
    case "number":
    case "slider":
    case "rating": {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) return tr("Enter a number.");
      const min = f.type === "rating" ? 1 : f.min;
      const max = f.type === "rating" ? f.max ?? 5 : f.max;
      if (min !== undefined && n < min) return tr("At least {n}.", { n: min });
      if (max !== undefined && n > max) return tr("At most {n}.", { n: max });
      return null;
    }
    case "date": {
      if (text === null || !DATE_RE.test(text)) return tr("Enter a date.");
      const lo = resolveDate(f.minDate), hi = resolveDate(f.maxDate);
      if (lo && text < lo) return tr("On or after {date}.", { date: lo });
      if (hi && text > hi) return tr("On or before {date}.", { date: hi });
      return null;
    }
    case "time":
      return text !== null && TIME_RE.test(text) ? null : tr("Enter a time.");
    case "select":
    case "radio": {
      if (text === null) return tr("Pick one.");
      if (f.choices?.some((c) => c.value === text)) return null;
      return f.allowOther && f.type === "radio" && text.length <= 500 ? null : tr("Pick one of the options.");
    }
    case "checkbox":
    case "multiselect": {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) return tr("Pick from the options.");
      if (f.maxSelections && value.length > f.maxSelections) return tr("Pick at most {n}.", { n: f.maxSelections });
      const known = new Set((f.choices ?? []).map((c) => c.value));
      const unknown = value.filter((v) => !known.has(v));
      if (unknown.length > (f.allowOther && f.type === "checkbox" ? 1 : 0)) return tr("Pick from the options.");
      return null;
    }
    case "consent":
      return value === true ? null : tr("Please tick to agree.");
    case "name": {
      if (!isObj(value)) return tr("Enter a name.");
      const parts = f.nameParts ?? DEFAULT_NAME_PARTS;
      if (f.required) {
        const missing = parts.filter((p) => (p === "first" || p === "last") && isEmptyValue(value[p]));
        if (missing.length) return missing.length > 1 ? tr("Enter the first and last name.") : missing[0] === "first" ? tr("Enter the first name.") : tr("Enter the last name.");
      }
      return null;
    }
    case "address": {
      if (!isObj(value)) return tr("Enter an address.");
      const parts = f.addressParts ?? DEFAULT_ADDRESS_PARTS;
      if (f.required) {
        const need = parts.filter((p) => p !== "line2" && isEmptyValue(value[p]));
        if (need.length) return tr("Enter the {parts}.", { parts: need.map((p) => tr(ADDRESS_PARTS[p]).toLowerCase()).join(", ") });
      }
      if (typeof value.zip === "string" && value.zip && !/^\d{5}(-\d{4})?$/.test(value.zip) && (!value.country || value.country === "United States")) return tr("Enter a 5-digit ZIP code.");
      return null;
    }
    case "file": {
      if (!Array.isArray(value) || value.some((x) => !isObj(x) || typeof x.id !== "string")) return tr("Upload a file.");
      if (value.length > (f.maxFiles ?? 1)) return (f.maxFiles ?? 1) === 1 ? tr("At most 1 file.") : tr("At most {n} files.", { n: f.maxFiles ?? 1 });
      return null;
    }
    case "signature":
      return text !== null && SIGNATURE_RE.test(text) && text.length < 600_000 ? null : tr("Please sign.");
    case "likert": {
      if (!isObj(value)) return tr("Answer each row.");
      const cols = new Set((f.choices ?? []).map((c) => c.value));
      if (Object.values(value).some((v) => typeof v !== "string" || !cols.has(v))) return tr("Pick from the scale.");
      if (f.required && (f.statements ?? []).some((r) => isEmptyValue(value[r.value]))) return tr("Answer each row.");
      return null;
    }
    case "repeater": {
      if (!Array.isArray(value)) return tr("Expected rows.");
      if (f.minRows && value.length < f.minRows) return f.minRows === 1 ? tr("Add at least 1 row.") : tr("Add at least {n} rows.", { n: f.minRows });
      if (f.maxRows && value.length > f.maxRows) return tr("At most {n} rows.", { n: f.maxRows });
      return null;
    }
    case "site":
      return text !== null && text.length <= 80 ? null : tr("Pick a site.");
    case "resident":
      return isObj(value) && typeof value.id === "string" ? null : tr("Pick a resident.");
    case "code":
      return JSON.stringify(value).length > 200_000 ? tr("That's too much data.") : null;
    default:
      return null;
  }
}

/** Errors inside repeater rows, keyed "repeater.rowIndex.fieldId". */
function repeaterErrors(f: Field, rows: unknown, errors: Errors, tr: Tr) {
  if (!Array.isArray(rows)) return;
  const subs = (f.fields ?? []).filter(isInputField);
  rows.forEach((row, i) => {
    const r = isObj(row) ? row : {};
    const vis = visibleFieldIds({ fields: f.fields ?? [] }, r);
    for (const sf of subs) {
      if (!vis.has(sf.id)) continue;
      const e = fieldError(sf, r[sf.id], tr);
      if (e) errors[`${f.id}.${i}.${sf.id}`] = e;
    }
  });
}

export interface ValidateOptions {
  /** Only check these field ids (one page of a multi-page form). */
  only?: Set<string>;
  includeAdminOnly?: boolean;
  /** Check the questions signed after filing too (signing an entry). */
  includeSignOff?: boolean;
  /** Custom code blocks that reported themselves invalid: { fieldId: message }. */
  codeErrors?: Record<string, string>;
  /** The messages in the language the form was filled in (translator()). Default: the form's own words. */
  tr?: Tr;
}

export function validateValues(doc: Pick<FormDoc, "fields">, values: Values, opts: ValidateOptions = {}): Errors {
  const errors: Errors = {};
  const visible = visibleFieldIds(doc, values, { includeAdminOnly: opts.includeAdminOnly, includeSignOff: opts.includeSignOff });
  for (const f of doc.fields) {
    if (!isInputField(f) || !visible.has(f.id)) continue;
    if (opts.only && !opts.only.has(f.id)) continue;
    const e = fieldError(f, values[f.id], opts.tr);
    if (e) errors[f.id] = e;
    else if (f.type === "repeater") repeaterErrors(f, values[f.id], errors, opts.tr ?? plainText);
    if (!errors[f.id] && f.type === "code" && opts.codeErrors?.[f.id]) errors[f.id] = opts.codeErrors[f.id];
  }
  return errors;
}

/**
 * What gets stored: calculations recomputed, hidden fields' answers dropped
 * (an answer to a question the person never saw means nothing), layout blocks
 * and unknown keys removed, strings trimmed.
 */
export function cleanValues(doc: Pick<FormDoc, "fields">, values: Values, opts: { includeAdminOnly?: boolean; includeSignOff?: boolean } = {}): Values {
  const calculated = applyCalculations(doc, values);
  const visible = visibleFieldIds(doc, calculated, opts);
  const out: Values = {};
  for (const f of doc.fields) {
    if (!isInputField(f) || !visible.has(f.id)) continue;
    let v = calculated[f.id];
    if (typeof v === "string") v = v.trim();
    if (f.type === "number" || f.type === "slider" || f.type === "rating") v = isEmptyValue(v) ? undefined : Number(v);
    if (f.type === "repeater" && Array.isArray(v)) {
      const sub = { fields: f.fields ?? [] };
      v = v.map((row) => cleanValues(sub, isObj(row) ? row : {}));
    }
    if (!isEmptyValue(v) || v === false || v === 0) out[f.id] = v;
  }
  return out;
}

// ───────────────────────── Structural checks ─────────────────────────

/**
 * Problems with a form definition that the JSON shape can't express: repeated
 * ids, rules pointing at fields that don't exist, expressions that don't
 * parse. Returned as { path, message } so the code editor and the MCP server
 * can point at the exact spot.
 */
export function lintForm(doc: Pick<FormDoc, "fields" | "settings"> & { tutorial?: FormTutorial }): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  const ids = new Map<string, number>();
  doc.fields.forEach((f, i) => {
    if (ids.has(f.id)) problems.push({ path: `fields[${i}].id`, message: `"${f.id}" is used by another field (fields[${ids.get(f.id)}]). Ids must be unique.` });
    else ids.set(f.id, i);
  });
  const known = new Set(doc.fields.map((f) => f.id));
  const checkRules = (c: Conditional | undefined, path: string) =>
    c?.rules?.forEach((r, j) => {
      const id = r.field.split(".")[0];
      if (!known.has(id)) problems.push({ path: `${path}.rules[${j}].field`, message: `No field with id "${id}".` });
    });
  const lintCalendar = (f: Field, path: string) => {
    if (f.calendar && f.type !== "date") problems.push({ path: `${path}.calendar`, message: "Only a date question goes on the calendar." });
    if (f.calendar?.title && /[{}]/.test(f.calendar.title)) problems.push({ path: `${path}.calendar.title`, message: "The calendar title goes to Outlook and in emails, so it can't have answers in it." });
  };
  doc.fields.forEach((f, i) => {
    const p = `fields[${i}]`;
    checkRules(f.conditional, `${p}.conditional`);
    if (f.conditional?.rules?.some((r) => r.field.split(".")[0] === f.id)) problems.push({ path: `${p}.conditional`, message: "A field's rule can't depend on the field itself." });
    if (hasChoices(f) && !(f.choices ?? []).length) problems.push({ path: `${p}.choices`, message: `${f.label || f.id} needs at least one choice.` });
    if (hasChoices(f)) {
      const seen = new Set<string>();
      (f.choices ?? []).forEach((c, j) => {
        if (seen.has(c.value)) problems.push({ path: `${p}.choices[${j}].value`, message: `Two choices share the value "${c.value}".` });
        seen.add(c.value);
      });
    }
    if (f.type === "likert" && !(f.statements ?? []).length) problems.push({ path: `${p}.statements`, message: "A likert field needs at least one row." });
    if (f.type === "calculation") {
      if (!f.expression) problems.push({ path: `${p}.expression`, message: "A calculation needs an expression." });
      else {
        try {
          parseExpression(f.expression);
          for (const ref of expressionRefs(f.expression)) if (!known.has(ref)) problems.push({ path: `${p}.expression`, message: `The expression reads {${ref}}, which isn't a field.` });
        } catch (e) {
          problems.push({ path: `${p}.expression`, message: e instanceof Error ? e.message : "The expression doesn't parse." });
        }
      }
    }
    if (f.pattern) {
      try {
        new RegExp(f.pattern);
      } catch {
        problems.push({ path: `${p}.pattern`, message: "The pattern isn't a valid regular expression." });
      }
    }
    if (f.type === "resident" && f.siteField) {
      const sf = doc.fields.find((x) => x.id === f.siteField);
      if (!sf || sf.type !== "site") problems.push({ path: `${p}.siteField`, message: `siteField must be the id of a Site field.` });
    }
    lintCalendar(f, p);
    if (f.fillFrom !== undefined) {
      const [from, part, more] = f.fillFrom.split(".");
      if (!["text", "select", "radio"].includes(f.type)) problems.push({ path: `${p}.fillFrom`, message: "Only a text, dropdown or multiple choice question can be filled in from a resident." });
      if (doc.fields.find((x) => x.id === from)?.type !== "resident") problems.push({ path: `${p}.fillFrom`, message: `"${from}" isn't a Resident question on this form.` });
      if (more !== undefined || !["name", "unit", "program"].includes(part ?? "")) problems.push({ path: `${p}.fillFrom`, message: 'Say what to fill in: "<resident question>.program", ".unit" or ".name".' });
    }
    if (f.type === "repeater") {
      if (!(f.fields ?? []).length) problems.push({ path: `${p}.fields`, message: "A repeater needs at least one sub-field." });
      const subIds = new Set<string>();
      (f.fields ?? []).forEach((sf, j) => {
        if (subIds.has(sf.id)) problems.push({ path: `${p}.fields[${j}].id`, message: `"${sf.id}" is repeated inside the repeater.` });
        subIds.add(sf.id);
        if (["repeater", "page", "file", "signature", "code", "resident"].includes(sf.type)) problems.push({ path: `${p}.fields[${j}].type`, message: `A ${sf.type} field can't go inside a repeater.` });
        if (sf.fillFrom) problems.push({ path: `${p}.fields[${j}].fillFrom`, message: "A question inside a repeater can't be filled in from a resident." });
        lintCalendar(sf, `${p}.fields[${j}]`);
      });
    }
    if (f.signOff) {
      if (f.type !== "signature") problems.push({ path: `${p}.signOff`, message: "Only a signature question can be signed after filing." });
      if (!f.signOff.by?.length) problems.push({ path: `${p}.signOff.by`, message: "Say who signs it: at least one person, role, group or position." });
      (f.signOff.fields ?? []).forEach((id, j) => {
        const other = doc.fields.find((x) => x.id === id);
        const at = `${p}.signOff.fields[${j}]`;
        if (!other) problems.push({ path: at, message: `There's no question "${id}" on this form.` });
        else if (!["text", "textarea", "number", "date", "time", "select", "radio", "email", "phone"].includes(other.type)) problems.push({ path: at, message: `The signer can't fill in a ${other.type} question as they sign.` });
        else if (other.signOff) problems.push({ path: at, message: "That's a sign-off itself." });
        else if (doc.fields.some((x) => x !== f && x.signOff?.fields?.includes(id))) problems.push({ path: at, message: `“${other.label || id}” is filled in by another sign-off's signer already.` });
      });
      if (f.signOff.after !== undefined) {
        const first = doc.fields.find((x) => x.id === f.signOff!.after);
        if (f.signOff.after === f.id) problems.push({ path: `${p}.signOff.after`, message: "A sign-off can't wait for itself." });
        else if (!first || first.type !== "signature" || !first.signOff) problems.push({ path: `${p}.signOff.after`, message: `"${f.signOff.after}" isn't another sign-off on this form.` });
        else {
          // Following "after" from here must end, not come back round (A after B after A would never be signable).
          const seen = new Set([f.id]);
          for (let at: Field | undefined = first; at?.signOff?.after; at = doc.fields.find((x) => x.id === at!.signOff!.after)) {
            if (seen.has(at.signOff.after)) {
              problems.push({ path: `${p}.signOff.after`, message: "These sign-offs wait for each other in a circle, so none could be signed." });
              break;
            }
            seen.add(at.id);
          }
        }
      }
      if (f.signOff.backup && !f.signOff.backup.by?.length) problems.push({ path: `${p}.signOff.backup.by`, message: "Say who the backup is: at least one person, role, group or position." });
    }
  });
  (doc.settings.notifications ?? []).forEach((n, i) => {
    checkRules(n.conditional, `settings.notifications[${i}].conditional`);
    (n.fields ?? []).forEach((id, j) => {
      const f = doc.fields.find((x) => x.id === id);
      if (!f) problems.push({ path: `settings.notifications[${i}].fields[${j}]`, message: `There's no field "${id}" on this form.` });
      else if (!canEmailField(f)) problems.push({ path: `settings.notifications[${i}].fields[${j}]`, message: `“${f.label || id}” can't go in an email: ${f.type} answers stay behind sign-in.` });
      else if (doc.settings.clinical) problems.push({ path: `settings.notifications[${i}].fields[${j}]`, message: `This is a clinical record, so its answers can't go in an email. Take “${f.label || id}” out.` });
    });
    if (n.enabled && n.kind === "email" && !n.to) problems.push({ path: `settings.notifications[${i}].to`, message: "An email notification needs a To address." });
    if (n.enabled && n.kind === "notify" && !n.to?.trim() && !n.roles?.length && !n.groups?.length && !n.titles?.length) {
      problems.push({ path: `settings.notifications[${i}].to`, message: "A notification needs people: roles, groups, positions, or addresses in To." });
    }
    if (n.enabled && n.kind === "webhook" && !/^https:\/\//.test(n.url ?? "")) problems.push({ path: `settings.notifications[${i}].url`, message: "A webhook needs an https:// URL." });
  });
  if (doc.settings.access?.mode === "public" || doc.settings.access?.mode === "link") {
    const what = doc.settings.access.mode === "link" ? "A form shared by link" : "A public form";
    doc.fields.forEach((f, i) => {
      if (f.type === "resident" || f.type === "site") problems.push({ path: `fields[${i}].type`, message: `${what} can't use a ${f.type} field — it would show roster data to anyone.` });
    });
    if (doc.settings.requireSite) problems.push({ path: "settings.requireSite", message: `${what} can't require a site.` });
    if (doc.settings.editLater) problems.push({ path: "settings.editLater", message: `${what} can't be added to later: only staff who can see an entry can do that, and nobody signs in to fill this one in.` });
  }
  if (doc.tutorial) problems.push(...lintTutorial(doc.tutorial, { kind: "basic", fieldIds: known }));
  return problems;
}

/** A new, empty form document. */
export function emptyForm(title = "Untitled form"): FormDoc {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    title,
    description: "",
    fields: [],
    settings: {
      submitLabel: "Submit",
      access: { mode: "signed_in" },
      confirmation: { type: "message", message: "<p>Thanks — your response has been saved.</p>", showSummary: false },
      notifications: [],
      saveDrafts: true,
    },
  };
}

/** A starter field of a type, with sensible defaults, for the builder and the MCP add_field tool. */
export function newField(type: FieldType, taken: Iterable<string>, label?: string): Field {
  const info = typeInfo(type);
  const text = label ?? info?.label ?? "Field";
  const f: Field = { id: makeFieldId(text, taken), type, label: text };
  switch (type) {
    case "select":
    case "radio":
    case "checkbox":
    case "multiselect":
      f.choices = [{ label: "First choice", value: "first_choice" }, { label: "Second choice", value: "second_choice" }, { label: "Third choice", value: "third_choice" }];
      break;
    case "likert":
      f.choices = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"].map((l) => ({ label: l, value: l.toLowerCase().replace(/\s+/g, "_") }));
      f.statements = [{ label: "First statement", value: "row_1" }, { label: "Second statement", value: "row_2" }];
      break;
    case "rating":
      f.max = 5;
      break;
    case "slider":
      f.min = 0;
      f.max = 10;
      f.step = 1;
      break;
    case "textarea":
      f.rows = 4;
      break;
    case "consent":
      f.consentText = "I agree.";
      break;
    case "file":
      f.maxFiles = 1;
      f.maxSizeMb = 10;
      break;
    case "name":
      f.nameParts = [...DEFAULT_NAME_PARTS];
      break;
    case "address":
      f.addressParts = [...DEFAULT_ADDRESS_PARTS];
      break;
    case "repeater":
      f.fields = [{ id: "item", type: "text", label: "Item" }, { id: "quantity", type: "number", label: "Quantity", min: 0 }];
      f.addLabel = "Add row";
      break;
    case "calculation":
      f.expression = "0";
      f.decimals = 2;
      break;
    case "html":
      f.label = "Content";
      f.content = "<p>Write something here.</p>";
      break;
    case "section":
      f.label = label ?? "New section";
      break;
    case "page":
      f.label = label ?? "Next page";
      break;
    case "resident":
      f.logActivity = true;
      break;
    case "code":
      f.code = {
        html: `<label>Type something <input id="box"></label>`,
        css: "body { font-family: system-ui; margin: 0; }",
        js: "const box = document.getElementById('box');\nbox.value = lcs.value ?? '';\nbox.addEventListener('input', () => lcs.setValue(box.value));\nlcs.resize();",
        height: 80,
      };
      break;
  }
  return f;
}

// ───────────────────────── Languages ─────────────────────────
//
// A form is written in one language (doc.language, "en" when left out) and can carry its words in
// others (doc.translations). Which languages there are is the site's list (backend
// services/languages.ts: Admin, or the MCP's save_language), each with the words the form itself
// shows around the questions (FORM_UI_TEXT: Next, Submit, "This is required."…). Answers never
// change with the language: a choice is stored by its value, so an entry filled in Spanish reads
// the same as one filled in English, and staff see it in the form's own words.

/** The language a form's own words are in when it doesn't say. */
export const BASE_LANGUAGE = "en";

/** A language code: "es", "ht", "zh-hans" (lowercase, like the site's list). */
export const LANGUAGE_CODE_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;

/** One question's words in another language. Anything left out shows in the form's own words. */
export interface FieldTranslation {
  label?: string;
  description?: string;
  placeholder?: string;
  /** html / section / page: the words shown. */
  content?: string;
  consentText?: string;
  nextLabel?: string;
  addLabel?: string;
  patternMessage?: string;
  suffix?: string;
  /** Choice labels by the choice's value (radio, select, checkbox, multiselect; a likert's scale). */
  choices?: Record<string, string>;
  /** A likert's rows, by the row's value. */
  statements?: Record<string, string>;
}

/** The form in one other language. */
export interface FormTranslation {
  title?: string;
  description?: string;
  submitLabel?: string;
  /** The message shown after submitting (settings.confirmation.message). */
  confirmation?: string;
  /** Shown when the form isn't taking entries (settings.limits.closedMessage). */
  closedMessage?: string;
  /** By field id (questions inside a repeater too). */
  fields?: Record<string, FieldTranslation>;
  /** The form's tutorial ("tutorial"): its title, and each step's title and body by tutorialStepKey. */
  tutorial?: TutorialTranslation;
}

export interface TutorialTranslation {
  title?: string;
  steps?: Record<string, { title?: string; body?: string }>;
}

/** A tutorial step's key in a translation: its id, or its number from 1 when it has none. */
export const tutorialStepKey = (s: Pick<TutorialStep, "id">, i: number): string => s.id?.trim() || String(i + 1);

const FIELD_TEXT_KEYS = ["label", "description", "placeholder", "content", "consentText", "nextLabel", "addLabel", "patternMessage", "suffix"] as const;

/**
 * Every word the form shows around the questions, in English: the buttons, the steps, the
 * pickers and every answer check (fieldError). A language's "ui" list translates these (the
 * English is the key); a missing one shows in English. {n}, {date}, {parts}… are filled in.
 */
export const FORM_UI_TEXT = [
  // Buttons, steps and notes around the form
  "Next", "Back", "Submit", "Start", "Page {n}", "Step {n} of {total}", "Steps", "Sections", "(done)", "Progress through this form",
  "Some answers need a look.", "We kept your unfinished answers from last time.", "Start over", "Discard draft",
  "Language", "Show me how", "Fill in another", "Your answers were sent.", "Saved on this device. It will be sent when you're back online.",
  "This form isn't taking entries right now.",
  // Questions
  "Site", "Pick the site this is for.", "Choose…", "Other", "Please say…", "Pick up to {n}.", "Search…", "Search the choices", "Remove {name}",
  "Add row", "Remove this row", "Add a file", "Add files", "Uploading…", "You can add 1 file at most.", "You can add {n} files at most.",
  "Sign with your finger, a pen or the mouse.", "Clear", "Sign again", "Signed", "Yes", "No",
  "Search name or room…", "Loading the roster…", "Nobody matches.", "Pick a site above first.",
  "Prefix", "First", "Middle", "Last", "Suffix", "Street address", "Address line 2", "City", "State", "ZIP code", "Country",
  // The site picker, files, the tenant picker and the answers
  "Loading…", "Pick a site…", "Finding your location…", "Finding your location", "Picked from your location",
  "Location is off — tap to try again", "Location is off. Try again", "You seem to be at {site} — tap to switch", "You seem to be at {site}. Switch to it",
  "Start typing a job title", "Nothing matches.", "On this device", "Kept on this device; it uploads with the entry", "Change",
  "any size", "up to {mb} MB", "up to {mb} MB (photos any size)", "{n} files", "{name} is bigger than {mb} MB.", "{name} didn't upload.",
  "Signature", "Waiting for sign-off",
  // Whether the answers are saved (the line under the form)
  "Saving…", "Saved {when}", "Saved {when} (signatures and files stay on this device)",
  "Saved {when} as a separate draft, because it was also changed on another device", "Saved on this device",
  "These answers are too long to save to your account. They're kept on this device.",
  // Answer checks
  "This is required.", "Please tick to agree.", "Expected text.", "At least {n} characters.", "At most {n} characters.",
  "That isn't in the expected format.", "That's too long.", "Enter an email address, like name@example.org.",
  "Enter a phone number with area code.", "Enter a full link starting with https://.", "Enter a number.", "At least {n}.", "At most {n}.",
  "Enter a date.", "On or after {date}.", "On or before {date}.", "Enter a time.", "Pick one.", "Pick one of the options.",
  "Pick from the options.", "Pick at most {n}.", "Enter a name.", "Enter the first name.", "Enter the last name.",
  "Enter the first and last name.", "Enter an address.", "Enter the {parts}.", "Enter a 5-digit ZIP code.", "Upload a file.",
  "At most 1 file.", "At most {n} files.", "Please sign.", "Answer each row.", "Pick from the scale.", "Expected rows.",
  "Add at least 1 row.", "Add at least {n} rows.", "At most {n} rows.", "Pick a site.", "Pick a resident.", "That's too much data.",
] as const;

export type UiText = (typeof FORM_UI_TEXT)[number];
export type Tr = (english: UiText, vars?: Record<string, string | number>) => string;

/** "{n} rows" with { n: 3 } → "3 rows". Unknown names are left as they are. */
export function fillText(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] !== undefined ? String(vars[k]) : m));
}

export const plainText: Tr = (english, vars) => fillText(english, vars);

/** The form's words around the questions in one language: its "ui" list, English where it has none. */
export function translator(strings?: Record<string, string> | null): Tr {
  if (!strings) return plainText;
  return (english, vars) => fillText(strings[english]?.trim() || english, vars);
}

/** The language a form's own words are in. */
export const baseLanguage = (doc: Pick<FormDoc, "language">) => doc.language || BASE_LANGUAGE;

/** The languages a form can be filled in: its own first, then the ones it has words for. */
export function formLanguages(doc: Pick<FormDoc, "language" | "translations">): string[] {
  const base = baseLanguage(doc);
  return [base, ...Object.keys(doc.translations ?? {}).filter((code) => code !== base)];
}

function localizeField(f: Field, tx: FormTranslation): Field {
  const t = tx.fields?.[f.id];
  let out = f;
  if (t) {
    const next: Field = { ...f };
    for (const k of FIELD_TEXT_KEYS) if (t[k]?.trim()) next[k] = t[k] as string;
    if (t.choices && f.choices) next.choices = f.choices.map((c) => (t.choices![c.value]?.trim() ? { ...c, label: t.choices![c.value] } : c));
    if (t.statements && f.statements) next.statements = f.statements.map((c) => (t.statements![c.value]?.trim() ? { ...c, label: t.statements![c.value] } : c));
    out = next;
  }
  if (f.fields?.length) out = { ...out, fields: f.fields.map((sf) => localizeField(sf, tx)) };
  return out;
}

/**
 * The form as someone filling it in `lang` sees it: its words in that language wherever it has
 * them, its own everywhere else. Ids, values, rules and calculations are untouched, so answers
 * are the same whichever language they were given in. The form's own language (or one it has no
 * words for) gives back the document itself.
 */
export function localizeDoc(doc: FormDoc, lang: string | null | undefined): FormDoc {
  const tx = lang && lang !== baseLanguage(doc) ? doc.translations?.[lang] : undefined;
  if (!tx) return doc;
  const s = doc.settings;
  const settings: FormSettings = { ...s };
  if (tx.submitLabel?.trim()) settings.submitLabel = tx.submitLabel;
  if (tx.confirmation?.trim() && s.confirmation) settings.confirmation = { ...s.confirmation, message: tx.confirmation };
  if (tx.closedMessage?.trim() && s.limits) settings.limits = { ...s.limits, closedMessage: tx.closedMessage };
  return {
    ...doc,
    title: tx.title?.trim() || doc.title,
    description: tx.description?.trim() ? tx.description : doc.description,
    fields: doc.fields.map((f) => localizeField(f, tx)),
    settings,
    tutorial: doc.tutorial && tx.tutorial ? localizeTutorial(doc.tutorial, tx.tutorial) : doc.tutorial,
  };
}

function localizeTutorial(t: FormTutorial, tx: TutorialTranslation): FormTutorial {
  return {
    ...t,
    title: tx.title?.trim() || t.title,
    steps: t.steps.map((s, i) => {
      const w = tx.steps?.[tutorialStepKey(s, i)];
      return w ? { ...s, title: w.title?.trim() || s.title, body: w.body?.trim() ? w.body : s.body } : s;
    }),
  };
}

/** Field types with nothing on screen to translate. */
const UNSEEN_TYPES = new Set<FieldType>(["hidden", "code"]);

function fieldSource(f: Field, into: Record<string, FieldTranslation>) {
  if (!UNSEEN_TYPES.has(f.type)) {
    const t: FieldTranslation = {};
    for (const k of FIELD_TEXT_KEYS) {
      const v = f[k];
      if (typeof v === "string" && v.trim() && !(k === "suffix" && v.startsWith("@"))) t[k] = v;
    }
    if (f.choices?.length) t.choices = Object.fromEntries(f.choices.map((c) => [c.value, c.label]));
    if (f.statements?.length) t.statements = Object.fromEntries(f.statements.map((c) => [c.value, c.label]));
    if (Object.keys(t).length) into[f.id] = t;
  }
  f.fields?.forEach((sf) => fieldSource(sf, into));
}

/**
 * Every word of the form that can be translated, in its own language, shaped like a
 * translation: fill the same shape in another language and save it (set_form_translation).
 */
export function translationSource(doc: FormDoc): FormTranslation {
  const out: FormTranslation = { title: doc.title };
  if (doc.description?.trim()) out.description = doc.description;
  if (doc.settings.submitLabel?.trim()) out.submitLabel = doc.settings.submitLabel;
  if (doc.settings.confirmation?.type !== "redirect" && doc.settings.confirmation?.message?.trim()) out.confirmation = doc.settings.confirmation.message;
  if (doc.settings.limits?.closedMessage?.trim()) out.closedMessage = doc.settings.limits.closedMessage;
  const fields: Record<string, FieldTranslation> = {};
  doc.fields.forEach((f) => fieldSource(f, fields));
  out.fields = fields;
  if (doc.tutorial?.steps.length) {
    out.tutorial = {
      ...(doc.tutorial.title?.trim() ? { title: doc.tutorial.title } : {}),
      steps: Object.fromEntries(doc.tutorial.steps.map((s, i) => [tutorialStepKey(s, i), { title: s.title, ...(s.body?.trim() ? { body: s.body } : {}) }])),
    };
  }
  return out;
}

/** What the form has no words for yet in `lang`, as paths ("fields.reason.choices.late"); empty when it's all there. */
export function missingTranslations(doc: FormDoc, lang: string): string[] {
  const src = translationSource(doc);
  const tx = doc.translations?.[lang] ?? {};
  const missing: string[] = [];
  const has = (v: string | undefined) => Boolean(v?.trim());
  for (const k of ["title", "description", "submitLabel", "confirmation", "closedMessage"] as const) if (src[k] && !has(tx[k])) missing.push(k);
  for (const [id, f] of Object.entries(src.fields ?? {})) {
    const t = tx.fields?.[id] ?? {};
    for (const k of FIELD_TEXT_KEYS) if (f[k] && !has(t[k])) missing.push(`fields.${id}.${k}`);
    for (const [v] of Object.entries(f.choices ?? {})) if (!has(t.choices?.[v])) missing.push(`fields.${id}.choices.${v}`);
    for (const [v] of Object.entries(f.statements ?? {})) if (!has(t.statements?.[v])) missing.push(`fields.${id}.statements.${v}`);
  }
  if (src.tutorial) {
    if (src.tutorial.title && !has(tx.tutorial?.title)) missing.push("tutorial.title");
    for (const [k, s] of Object.entries(src.tutorial.steps ?? {})) {
      for (const part of ["title", "body"] as const) if (s[part] && !has(tx.tutorial?.steps?.[k]?.[part])) missing.push(`tutorial.steps.${k}.${part}`);
    }
  }
  return missing;
}

/** `patch` laid over `current`: its words replace, objects merge, null takes one out. */
export function mergeTranslation(current: FormTranslation | undefined, patch: unknown): FormTranslation {
  const merge = (a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...a };
    for (const [k, v] of Object.entries(b)) {
      if (v === null) delete out[k];
      else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = merge((out[k] && typeof out[k] === "object" ? out[k] : {}) as Record<string, unknown>, v as Record<string, unknown>);
      else out[k] = v;
    }
    return out;
  };
  return merge((current ?? {}) as Record<string, unknown>, (patch ?? {}) as Record<string, unknown>) as FormTranslation;
}

/**
 * Translations kept in step with the form: words for a question or a choice that's no longer
 * there are dropped (a question removed in the builder takes its translations with it), as are
 * empty ones and any for the form's own language.
 */
export function pruneTranslations(doc: FormDoc): FormDoc {
  if (!doc.translations) return doc;
  const byId = new Map<string, Field>();
  const walk = (fs: Field[]) => fs.forEach((f) => { if (!byId.has(f.id)) byId.set(f.id, f); if (f.fields) walk(f.fields); });
  walk(doc.fields);
  const base = baseLanguage(doc);
  const out: Record<string, FormTranslation> = {};
  for (const [code, tx] of Object.entries(doc.translations)) {
    if (code === base || !tx) continue;
    const t: FormTranslation = {};
    for (const k of ["title", "description", "submitLabel", "confirmation", "closedMessage"] as const) if (tx[k]?.trim()) t[k] = tx[k];
    const fields: Record<string, FieldTranslation> = {};
    for (const [id, ft] of Object.entries(tx.fields ?? {})) {
      const f = byId.get(id);
      if (!f || !ft) continue;
      const kept: FieldTranslation = {};
      for (const k of FIELD_TEXT_KEYS) if (ft[k]?.trim()) kept[k] = ft[k];
      const values = new Set((f.choices ?? []).map((c) => c.value));
      const rows = new Set((f.statements ?? []).map((c) => c.value));
      const choices = Object.fromEntries(Object.entries(ft.choices ?? {}).filter(([v, l]) => values.has(v) && l?.trim()));
      const statements = Object.fromEntries(Object.entries(ft.statements ?? {}).filter(([v, l]) => rows.has(v) && l?.trim()));
      if (Object.keys(choices).length) kept.choices = choices;
      if (Object.keys(statements).length) kept.statements = statements;
      if (Object.keys(kept).length) fields[id] = kept;
    }
    if (Object.keys(fields).length) t.fields = fields;
    // The tutorial's words, for the steps it still has.
    if (doc.tutorial && tx.tutorial) {
      const keys = new Set(doc.tutorial.steps.map((s, i) => tutorialStepKey(s, i)));
      const steps: Record<string, { title?: string; body?: string }> = {};
      for (const [k, w] of Object.entries(tx.tutorial.steps ?? {})) {
        if (!keys.has(k) || !w) continue;
        const kept: { title?: string; body?: string } = {};
        if (w.title?.trim()) kept.title = w.title;
        if (w.body?.trim()) kept.body = w.body;
        if (Object.keys(kept).length) steps[k] = kept;
      }
      const tt: TutorialTranslation = {};
      if (tx.tutorial.title?.trim()) tt.title = tx.tutorial.title;
      if (Object.keys(steps).length) tt.steps = steps;
      if (Object.keys(tt).length) t.tutorial = tt;
    }
    // A language with nothing in it yet is kept: adding it is how a form starts being offered in it.
    out[code] = t;
  }
  return { ...doc, translations: Object.keys(out).length ? out : undefined };
}
