import type { Request, Response } from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { prisma } from "../prisma.js";
import { appBaseUrl } from "../env.js";
import { HttpError } from "../http.js";
import { fromRequest, type Actor } from "../services/audit.js";
import type { CallFrom } from "../ops/callRoute.js";
import type { ResolvedKey } from "../services/apiKeys.js";
import { currentUserById, type CurrentUser } from "../auth/middleware.js";
import { isSummaryOnly } from "../services/permissions.js";
import type { ResolvedGrant } from "../oauth/provider.js";
import { formJsonSchema } from "../routes/builder.js";
import {
  ADDRESS_PARTS, CODE_BLOCK_API, EXPRESSION_FUNCTIONS, FIELD_TYPES, NAME_PARTS, newField,
  type Field, type FieldType, type FormDoc,
} from "./engine.js";
import { parseFormDoc } from "./schema.js";
import {
  DocError, createForm, deleteForm, duplicateForm, exportForms, findAnyForm, findForm, importPayload, listVersions,
  publishForm, readDoc, restoreVersion, saveDraft, setCatalog, setFormStatus,
} from "./service.js";
import { backupStatus, keepSiteVersion, removeFromBackup, runFormBackup, syncFromBackup } from "../services/formBackup.js";
import { registerCodeTools } from "../apps/mcpTools.js";
import { registerCatalogTools } from "./catalogTools.js";
import { registerNotificationTools } from "./notifyTools.js";
import { registerRoutingTools } from "./routingTools.js";
import { registerLanguageTools } from "./languageTools.js";
import { registerTutorialTools } from "../tutorials/mcpTools.js";
import { registerOps } from "../ops/index.js";
import { summarize } from "../ops/forms.js";
import { keyMakerCan } from "../ops/principal.js";
import { PERSON_INSTRUCTIONS, registerPersonTools } from "../ops/person.js";
import { resourceMetadataUrl } from "../oauth/router.js";

/**
 * MCP server for building forms with an LLM — Claude Code, Claude Desktop,
 * anything that speaks MCP over Streamable HTTP.
 *
 *   URL:   <backend>/mcp
 *   Auth:  either a person who connected Claude (OAuth sign-in, oauth/): read
 *          only, as them — see buildPersonServer and ops/person.ts — or
 *          Authorization: Bearer lrk_…   (Admin → API keys, scope forms:build;
 *          add entries:read / entries:write to let it read or submit entries,
 *          notifications:send to let it notify people, and the delegated
 *          scopes — roster, sites, people, calendar, settings… — to let it act
 *          on the rest of the site as the admin who made the key: ops/)
 *
 * Stateless: every POST gets a fresh server, so it scales like the rest of the
 * API and needs no session store. Every tool goes through forms/service.ts,
 * so an LLM's form passes exactly the checks a builder-made form does, and
 * lands as a draft an admin can review before it's published.
 */

export const MCP_GUIDE = () => `# Lantern Forms — building forms

A form is ONE JSON document ("lcs-form"). Build it, validate it, save it as a draft, then publish.
Workflow: get_reference → create_form (or patch_form to edit) → validate_form if unsure → publish_form.
Forms open at ${appBaseUrl}/f/<slug> (public forms at /p/<slug>). New forms are drafts until published.

## Document shape
{
  "format": "lcs-form", "version": 1,
  "title": "Incident report",
  "description": "optional HTML shown above the form",
  "fields": [ Field, … ],              // in order; a "page" field starts a new page
  "settings": { … },                   // see below
  "tutorial": { … }                    // optional guided tutorial: see get_tutorial_reference (set_tutorial edits just this)
}

## Field (common keys)
id (required, unique, a-z 0-9 _ starting with a letter — entries, rules and calculations use it),
type (required), label (required), description, placeholder, required, defaultValue (merge tags OK),
width ("full" | "half" | "third"), adminOnly, readOnly, cssClass,
conditional: { "action": "show"|"hide", "match": "all"|"any", "rules": [{ "field": "<id>", "op": "<op>", "value": "…" }] }
Rule ops: is, is_not, gt, lt, gte, lte, contains, not_contains, starts_with, ends_with, empty, not_empty.
For choice fields compare against the choice VALUE. Name/address parts: "field": "applicant.first". A resident's parts: name, unit, program ("client.program" contains "HASA").
A section's or page's conditional hides everything under it.

## Field types
${FIELD_TYPES.map((t) => `- ${t.type} (${t.label}, ${t.group}) — ${t.description} Value: ${t.value}.`).join("\n")}

Choices: [{ "label": "Yes", "value": "yes" }] — values unique within the field.
Name parts: ${Object.keys(NAME_PARTS).join(", ")}. Address parts: ${Object.keys(ADDRESS_PARTS).join(", ")}.
Text validation: minLength, maxLength, pattern (regex, whole value), patternMessage.
Number: min, max, step, prefix, suffix. Date: minDate/maxDate as YYYY-MM-DD or "today", "today+7".
  "calendar": { "title": "Next appointment" } puts the date on the calendar of whoever files the entry: only they see it there and in their Outlook, and they're reminded the day before and that day. It moves when the entry is edited and goes when it's voided; a date already past isn't added. The title goes to Outlook and in emails, so keep residents out of it (no merge tags). It works inside a repeater too: each row's date is one of its own.
Fill in from the resident: "fillFrom": "client.program" (or .unit, .name) on a text, select or radio field answers it when that Resident field is picked. A choice is matched by its value, or by its label (punctuation and a number in brackets at the end don't count). People can change it, and a changed answer is left alone.
Repeater: "fields": [sub-fields] (no page/file/signature/code/resident/repeater inside), minRows, maxRows, addLabel.
Likert: "choices" = the scale, "statements" = the rows.
Resident: "siteField": "<id of a site field>" (else the form's site). Logs roster activity unless logActivity:false. "highAcuityOnly": true lists only residents flagged High Acuity on the roster.
  Its answer carries "program": the funded program the person lives under, from case management (their stay's program, else their unit's — Roster → Residents → Vacant → Edit units), e.g. "Amber Hall - HASA/CoC Single Adults"; missing when none is set. Rules read it as { "field": "client.program", "op": "contains", "value": "HASA" }, merge tags as {client.program}.
Sign-off (signature, signed after filing by someone else — a supervisor, a licensed reviewer): "signOff": { "by": [people], "fields": ["license_number"], "whatToDo": "…" }.
  The question is left out when the form is filled in; once the entry is filed, the people in "by" are asked to sign it on the entry (in the app and by email), and reminded every 3 days (3 times) until they do. Whoever filed it is told when every sign-off is in.
  "by" takes a notification route's kinds of people, at the entry's site: { "kind": "role", "role": "site_manager" } (siteOnly false: everyone with the role), { "kind": "title", "title": "Program Director", "siteOnly": true }, { "kind": "group", "group": "<staff group id>" }, { "kind": "person", "email": "…" }, { "kind": "field", "field": "<a question holding an email>" }.
  "fields": other top-level questions the signer fills in as they sign (text, number, date…: a license number, the date signed); they're left out of filling too. The question's own conditional still decides whether an entry needs it. Nobody signs off their own entry, unless "by" has { "kind": "submitter" }: then whoever filed it signs too, e.g. staff signing last with "after" their supervisor's sign-off. Admins can sign any other.
  "after": "<id of another sign-off on the form>": signed in order (a Program Director's, then a Vice President's). It can't be signed until that one is, and its people are asked only then, not at filing; the entry shows "After <that one>" meanwhile. When the entry doesn't need that one (its conditional hides it), this one is signed at once. No circles.
  "backup": { "by": [people], "afterDays": 1–30 }: once it has waited afterDays since it could first be signed, these people are asked (once) and may sign it too; the entry and its note say it was signed by a backup. Reminders to "by" go on as before.
  Example: { "id": "vp_signature", "type": "signature", "label": "Vice President", "signOff": { "by": [{ "kind": "title", "title": "Vice President", "siteOnly": true }], "after": "pd_signature", "backup": { "by": [{ "kind": "role", "role": "admin", "siteOnly": false }], "afterDays": 3 } } }

## Calculations ("calculation" field, "expression")
{qty} * {price}, + - * / % ^, comparisons == != > < >= <=, && || !, "text".
Functions: ${EXPRESSION_FUNCTIONS.join(", ")}. decimals (default 2), display: number|currency|percent.

## Merge tags (defaultValue, html content, confirmation, notifications)
{field_id}  {field_id.part}  {field_id:value}  {all_fields}  {form:title}  {entry:id}  {entry:url}
{user:name}  {user:email}  {site:name}  {date:today}  {date:now}  {time:now} (the time now as HH:MM: the default for a "time" field, as {date:today} is for a "date" field)
{date:month} (this month's name, e.g. November)  {date:last_month}  {date:pay_month} (last month during the first 10 days, else this month; a good default for a "month this is for" dropdown whose choice values are month names)

## Custom code ("code" field)
"code": { "html": "…", "css": "…", "js": "…", "height": 120 } runs in a sandboxed iframe with:
${CODE_BLOCK_API}

## settings
submitLabel; progressBar; saveDrafts (default true); customCss; icon (catalog icon key);
access: { mode: "signed_in" | "roles" | "public" | "link", roles: [role keys] }  ("link": anyone, but only through an employee's own share link at /s/<token>; public and link forms can't use site/resident fields);
entriesRoles: [role keys that can read entries; Admin always can];
requireSite: true to ask which site the entry is for (entries are then limited to that site's staff);
clinical: true for a clinical record (diagnoses, medications, substance use, suicide/homicide risk: a Psychosocial, a Face Sheet). On top of who sees entries, its entries, their files, exports and the entry tools (list_entries, get_entry, export_entries, count_entries) are only for Admins and people who can see client information (clients.view) — not even their own entries otherwise. Every opening and export is audited (entry.viewed, entries.exported); its answers never go in an email (routes, rules and reports can't pick its fields); exports carry the 42 CFR Part 2 notice; its sign-offs only go to people who can see it;
editLater: true when an entry is filled in over time (a plan with monthly check-ins, a case conference's later levels): anyone who can see an entry and may fill the form in can open it again (Edit on the entry) to fill in or change answers. Every change is kept in the entry's history (who, when, each answer before and after); signatures once given, the site and the resident stay as they are; a sign-off is asked for once its question's rule passes (e.g. a final review's supervisor sign-off, shown when the review date is filled in). Give later parts no defaultValue and open them with a question (a date) so an edit doesn't fill them in by itself. Not for public or link forms;
limits: { maxEntries, perUser: { count, period: day|week|month|ever }, opensAt, closesAt (ISO), closedMessage };
confirmation: { type: "message"|"redirect", message (HTML, merge tags), url, showSummary };

## languages (top-level, beside settings)
language: the form's own language ("en" when left out). translations: { "<code>": { title, description, submitLabel,
confirmation, closedMessage, fields: { "<field id>": { label, description, placeholder, content, consentText, nextLabel,
addLabel, patternMessage, suffix, choices: { "<choice value>": label }, statements: { "<row value>": label } } },
tutorial: { title, steps: { "<step id, or its number from 1>": { title, body } } } }.
A form is offered in a language once it has an entry here and the site has it on (list_languages); the fill page then
shows a language switch and opens in the person's Profile language (which also sets the language of the whole site). Answers stay keyed by field id and choice value,
so an entry reads the same to staff whatever language it was filled in (the entry records which). Anything left out
shows in the form's own words; the words around the questions (Next, Submit, "This is required."…) come from the
site's language list. Use get_form_translation / set_form_translation rather than editing this by hand.
notifications: [{ id, name, enabled, kind: "email"|"webhook"|"notify", to, subject, url, secret, roles, siteOnly, body, link, conditional }].
  Emails are link-only: a line and a link to the entry, never the answers. The subject may use {form:title},
  {site:name}, {user:name}, {date:today}…; answer tags ({field_id}, {all_fields}) are dropped from it. No body.
  kind "notify" is an in-app notification (the bell) for people with an account: roles: [role keys] and/or
  to: "addresses, {user:email}"; siteOnly: true keeps role recipients to the entry's site. subject is its title
  (answer tags dropped: it may be emailed); body is shown in the app only, so answer tags and {all_fields} work.
  link (a site path, merge tags allowed) defaults to the entry. Each person chooses on their Profile whether
  new-entry notifications also come by email. See the notification_reference tool.
Role keys: admin, main_office, site_manager, site_staff.

## Example
${JSON.stringify(EXAMPLE, null, 2)}
`;

const EXAMPLE: FormDoc = {
  format: "lcs-form",
  version: 1,
  title: "Maintenance request",
  description: "<p>Tell us what needs fixing.</p>",
  fields: [
    { id: "site", type: "site", label: "Site", required: true, width: "half" },
    { id: "resident", type: "resident", label: "Resident", siteField: "site", width: "half" },
    { id: "area", type: "select", label: "Where is the problem?", required: true, choices: [{ label: "Kitchen", value: "kitchen" }, { label: "Bathroom", value: "bathroom" }, { label: "Other", value: "other" }] },
    { id: "area_other", type: "text", label: "Describe where", required: true, conditional: { action: "show", match: "all", rules: [{ field: "area", op: "is", value: "other" }] } },
    { id: "urgent", type: "radio", label: "Is it urgent?", choices: [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }], defaultValue: "no" },
    { id: "details", type: "textarea", label: "Details", rows: 4 },
    { id: "photos", type: "file", label: "Photos", accept: "image/*", maxFiles: 3 },
  ],
  settings: {
    submitLabel: "Send request",
    access: { mode: "signed_in" },
    confirmation: { type: "message", message: "<p>Thanks, {user:name}. We've logged it.</p>" },
    notifications: [{ id: "urgent", name: "Urgent to facilities", enabled: true, kind: "email", to: "facilities@lanterncommunity.org", subject: "Urgent maintenance request: {site:name}", conditional: { action: "show", match: "all", rules: [{ field: "urgent", op: "is", value: "yes" }] } }],
  },
};

export type ToolRegistrar = <S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean }
) => unknown;

type ToolResult = { content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[]; isError?: boolean };

/** A tool's answer as MCP content blocks (an image, say) rather than JSON text. */
export class McpContent {
  constructor(public content: ToolResult["content"]) {}
}

const ok = (data: unknown): ToolResult =>
  data instanceof McpContent ? { content: data.content } : { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };

function fail(err: unknown): ToolResult {
  if (err instanceof DocError) {
    return { isError: true, content: [{ type: "text", text: `${err.message}\n${err.problems.map((p) => `- ${p.path || "(document)"}: ${p.message}`).join("\n")}` }] };
  }
  if (err instanceof HttpError) {
    const probs = (err.details as { problems?: { file?: string; path?: string; line?: number; column?: number; message: string }[] } | undefined)?.problems;
    if (Array.isArray(probs)) {
      const lines = probs.map((p) => `- ${p.file ?? p.path ?? "(project)"}${p.line ? `:${p.line}${p.column !== undefined ? `:${p.column + 1}` : ""}` : ""}: ${p.message}`);
      return { isError: true, content: [{ type: "text", text: `${err.message}\n${lines.join("\n")}` }] };
    }
    return { isError: true, content: [{ type: "text", text: `${err.message}${err.details ? `\n${JSON.stringify(err.details, null, 2)}` : ""}` }] };
  }
  if (err instanceof z.ZodError) return { isError: true, content: [{ type: "text", text: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n") }] };
  console.error("[mcp] tool failed:", err);
  return { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] };
}

const formRef = z.string().describe("The form's id or its slug (URL name).");

/** One patch operation on a draft. */
const patchOp = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add_field"),
    field: z.record(z.unknown()).describe("At least { type, label }. id is made from the label when missing; other keys override the type's defaults."),
    after: z.string().optional().describe("Insert after this field id. Default: at the end."),
    index: z.number().int().optional().describe("Or insert at this position (0 = first)."),
  }),
  z.object({
    op: z.literal("update_field"),
    id: z.string(),
    changes: z.record(z.unknown()).describe("Keys to set. A key set to null is removed."),
  }),
  z.object({ op: z.literal("remove_field"), id: z.string() }),
  z.object({ op: z.literal("move_field"), id: z.string(), after: z.string().optional(), index: z.number().int().optional() }),
  z.object({ op: z.literal("set_title"), value: z.string() }),
  z.object({ op: z.literal("set_description"), value: z.string() }),
  z.object({
    op: z.literal("update_settings"),
    changes: z.record(z.unknown()).describe("Merged into settings (objects like access/limits/confirmation merge one level deep; notifications replaces the list)."),
  }),
]);

type PatchOp = z.infer<typeof patchOp>;

function applyOps(doc: FormDoc, ops: PatchOp[]): FormDoc {
  const next: FormDoc = JSON.parse(JSON.stringify(doc));
  const indexOf = (id: string) => {
    const i = next.fields.findIndex((f) => f.id === id);
    if (i < 0) throw new HttpError(400, `No field with id "${id}". Ids: ${next.fields.map((f) => f.id).join(", ") || "(none)"}`);
    return i;
  };
  const place = (field: Field, after?: string, index?: number) => {
    if (after) next.fields.splice(indexOf(after) + 1, 0, field);
    else if (index !== undefined) next.fields.splice(Math.max(0, Math.min(index, next.fields.length)), 0, field);
    else next.fields.push(field);
  };
  for (const op of ops) {
    switch (op.op) {
      case "add_field": {
        const type = String(op.field.type ?? "") as FieldType;
        if (!FIELD_TYPES.some((t) => t.type === type)) throw new HttpError(400, `Unknown field type "${type}". Types: ${FIELD_TYPES.map((t) => t.type).join(", ")}`);
        const base = newField(type, next.fields.map((f) => f.id), typeof op.field.label === "string" ? op.field.label : undefined);
        const field = { ...base, ...op.field } as Field;
        if (next.fields.some((f) => f.id === field.id)) throw new HttpError(400, `A field with id "${field.id}" already exists.`);
        place(field, op.after, op.index);
        break;
      }
      case "update_field": {
        const i = indexOf(op.id);
        const f = { ...next.fields[i] } as Record<string, unknown>;
        for (const [k, v] of Object.entries(op.changes)) {
          if (v === null) delete f[k];
          else f[k] = v;
        }
        next.fields[i] = f as unknown as Field;
        break;
      }
      case "remove_field":
        next.fields.splice(indexOf(op.id), 1);
        break;
      case "move_field": {
        const [f] = next.fields.splice(indexOf(op.id), 1);
        place(f, op.after, op.index);
        break;
      }
      case "set_title":
        next.title = op.value;
        break;
      case "set_description":
        next.description = op.value;
        break;
      case "update_settings": {
        const s = next.settings as Record<string, unknown>;
        for (const [k, v] of Object.entries(op.changes)) {
          if (v === null) delete s[k];
          else if (v && typeof v === "object" && !Array.isArray(v) && s[k] && typeof s[k] === "object" && !Array.isArray(s[k])) s[k] = { ...(s[k] as object), ...(v as object) };
          else s[k] = v;
        }
        break;
      }
    }
  }
  return next;
}

/** Registers a tool whose answer (or error) becomes MCP content. */
function registrarFor(server: McpServer): ToolRegistrar {
  return <S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean } = {}
  ) =>
    server.registerTool(name, { description, inputSchema: shape, annotations }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        return ok(await run(args));
      } catch (err) {
        return fail(err);
      }
    }) as never);
}

/** A person's Claude connection: read only, as them (ops/person.ts). */
function buildPersonServer(user: CurrentUser, grant: ResolvedGrant): McpServer {
  const server = new McpServer({ name: "lantern-forms", version: "1.0.0" }, { instructions: PERSON_INSTRUCTIONS(user) });
  registerPersonTools(registrarFor(server), user, grant);
  return server;
}

/**
 * Who an API key's MCP session acts as: the admin who made the key, as they are
 * now, held to the key's site when it has one. Claude gets nothing through a
 * key that its maker couldn't see on the site, and a key whose maker left or
 * is no longer an admin (integrations.manage) opens nothing here. Delegated
 * scopes narrow it further (ops/principal.ts).
 */
async function keyPrincipal(key: ResolvedKey): Promise<CurrentUser | null> {
  if (!key.createdById) return null;
  const creator = await currentUserById(key.createdById);
  if (!creator || !creator.permissions.includes("integrations.manage")) return null;
  const siteIds = key.siteId ? (creator.siteIds === null || creator.siteIds.includes(key.siteId) ? [key.siteId] : []) : creator.siteIds;
  return { ...creator, name: `${creator.name} (API key: ${key.name})`, siteIds };
}

function buildServer(key: ResolvedKey, principal: CurrentUser, from?: CallFrom): McpServer {
  // `from`: the MCP caller's address and client, so the audit log says where a change came from.
  const actor: Actor = { id: null, name: `API key: ${key.name} (MCP)`, ...from };
  const can = (scope: string) => key.scopes.includes(scope as never);
  const need = (scope: string) => {
    if (!can(scope)) throw new HttpError(403, `This API key lacks the ${scope} scope. An admin can add it in Admin → API keys.`);
  };
  const server = new McpServer(
    { name: "lantern-forms", version: "1.0.0" },
    { instructions: "Build and manage forms on the Lantern Forms site. Two kinds: basic forms (one JSON document — call get_reference) and code forms (a project of React pages + server code + form.json, for custom screens, rules, offline use and dashboards — call get_code_reference). Before writing a code form's UI, call list_components: the shared component library (@lcs/components/<name>) has pickers, cards, rows and helpers other forms already use; reuse them, and save anything reusable you build with save_component instead of keeping it in one form. The Forms catalog (the home screen and sidebar) is list_catalog / save_catalog_card: add_to_catalog for a form built here, save_catalog_card for a link to a form on another site. Either kind of form can have a guided tutorial that runs the first time someone opens it (get_tutorial_reference, get_tutorial, set_tutorial, tutorial_progress); offer one when you build a form for site staff. Who is told about a form's entries and events (emails and in-app notifications) is its notification routing: get_routing, save_route / set_routing, preview_routing, routing_log — change it there rather than in the form. Everything you make is a draft until published. With delegated scopes the key can also run the rest of the site — residents and attendance, sites, People & roles, the calendar, settings, the audit and dev logs, entry voiding — acting as the admin who made the key and never with more than they have; call whoami to see what this key can do. Tools marked destructive need confirm: true: check with the person first." }
  );

  const tool = registrarFor(server);

  server.registerResource("guide", "lcs-forms://guide", { title: "How to build a Lantern form", mimeType: "text/markdown" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: MCP_GUIDE() }],
  }));
  server.registerResource("json-schema", "lcs-forms://json-schema", { title: "lcs-form JSON Schema", mimeType: "application/json" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(formJsonSchema(), null, 2) }],
  }));

  tool("get_reference", "The full guide to the lcs-form format: document shape, every field type and its options, conditional logic, calculations, merge tags, custom code blocks, settings, and a complete example. Read this before building.", {}, async () => MCP_GUIDE(), { readOnlyHint: true });

  tool("get_json_schema", "The JSON Schema of an lcs-form document, for exact key names and types.", {}, async () => formJsonSchema(), { readOnlyHint: true });

  tool("validate_form", "Check a document without saving it. Returns every problem with its JSON path.", { doc: z.record(z.unknown()).describe("An lcs-form document") }, async ({ doc }) => {
    const res = parseFormDoc(doc);
    return res.doc ? { ok: true, fields: res.doc.fields.length } : { ok: false, problems: res.problems };
  }, { readOnlyHint: true });

  tool(
    "create_form",
    "Create a new form from a full lcs-form document (or just a title for an empty one). It's saved as a draft unless publish is true.",
    {
      doc: z.record(z.unknown()).optional().describe("A full lcs-form document"),
      title: z.string().optional().describe("Title for an empty form, when no doc is given"),
      slug: z.string().optional().describe("URL name (lowercase-with-dashes). Made from the title when omitted."),
      publish: z.boolean().optional(),
    },
    async ({ doc, title, slug, publish }) => {
      need("forms:build");
      let row = await createForm({ doc, title, slug }, actor);
      if (publish) row = await publishForm(row.id, actor, "Published by MCP");
      return summarize(row);
    }
  );

  tool(
    "update_form",
    "Replace a form's whole draft with a new document. Pass the revision you read (from get_form) to avoid overwriting someone else's edit.",
    { form: formRef, doc: z.record(z.unknown()), revision: z.number().int().optional(), slug: z.string().optional() },
    async ({ form, doc, revision, slug }) => {
      need("forms:build");
      const row = await findForm(form);
      return summarize(await saveDraft(row.id, { doc, revision, slug }, actor));
    },
    { idempotentHint: true }
  );

  tool(
    "patch_form",
    "Edit a draft with small operations instead of resending the whole document: add_field, update_field, remove_field, move_field, set_title, set_description, update_settings. All operations apply together, or none do.",
    { form: formRef, operations: z.array(patchOp).min(1), revision: z.number().int().optional() },
    async ({ form, operations, revision }) => {
      need("forms:build");
      const row = await findForm(form);
      const doc = applyOps(readDoc(row.draftSchema), operations);
      const saved = await saveDraft(row.id, { doc, revision }, actor);
      return { ...summarize(saved), fieldIds: readDoc(saved.draftSchema).fields.map((f) => `${f.id} (${f.type})`) };
    }
  );

  tool("publish_form", "Make the current draft live as a new version. People fill in the live version.", { form: formRef, note: z.string().optional().describe("What changed, for the version history") }, async ({ form, note }) => {
    need("forms:build");
    return summarize(await publishForm((await findForm(form)).id, actor, note));
  });

  tool("set_form_status", "published (taking entries), closed (live but not taking entries), archived (hidden, entries kept), or draft (unarchive).", { form: formRef, status: z.enum(["published", "closed", "archived", "draft"]) }, async ({ form, status }) => {
    need("forms:build");
    return summarize(await setFormStatus((await findAnyForm(form)).id, status, actor));
  });

  tool("duplicate_form", "Copy a form's draft into a new form.", { form: formRef }, async ({ form }) => {
    need("forms:build");
    return summarize(await duplicateForm((await findForm(form)).id, actor));
  });

  tool("delete_form", "Delete a form that has no entries. A form with entries must be archived instead.", { form: formRef }, async ({ form }) => {
    need("forms:build");
    await deleteForm((await findAnyForm(form)).id, actor);
    return { deleted: true };
  }, { destructiveHint: true });

  tool("list_versions", "A form's published versions.", { form: formRef }, async ({ form }) => {
    need("forms:build");
    return listVersions((await findAnyForm(form)).id);
  }, { readOnlyHint: true });

  tool("restore_version", "Copy an old published version back into the draft (publish to make it live).", { form: formRef, version: z.number().int() }, async ({ form, version }) => {
    need("forms:build");
    return summarize(await restoreVersion((await findForm(form)).id, version, actor));
  });

  tool("export_forms", "Export forms as an lcs-form bundle (JSON), optionally with their entries.", { forms: z.array(formRef).min(1), entries: z.boolean().optional() }, async ({ forms, entries }) => {
    need("forms:build");
    if (entries) need("entries:read");
    // Entries for every site come with the bundle: not for a key limited to one site (like export_code_form).
    if (entries && key.siteId) throw new HttpError(403, "A key limited to one site can't export entries with forms: use list_entries, which keeps to its site.");
    const ids = await Promise.all(forms.map(async (f) => (await findForm(f)).id));
    // A clinical record's entries only when the admin who made the key can see client information (forms/clinical.ts).
    return exportForms(ids, { entries, clinical: { sees: await keyMakerCan(key, "clients.view"), actor } });
  }, { readOnlyHint: true });

  tool(
    "import_forms",
    "Import forms: an lcs-form document, an lcs-form bundle, or a Gravity Forms export / form object (conditional logic, merge tags and calculations are converted). Each becomes a new draft.",
    { payload: z.union([z.record(z.unknown()), z.array(z.unknown()), z.string()]).describe("The JSON (object, array or JSON text)"), publish: z.boolean().optional() },
    async ({ payload, publish }) => {
      need("forms:build");
      const data = typeof payload === "string" ? JSON.parse(payload) : payload;
      return importPayload(data, actor, { publish });
    }
  );

  tool(
    "form_backup",
    "The form backup on GitHub, shared by every copy of the site (prod, dev, local). Each form there holds the newest version any site saved; a site only saves a form it changed since it last matched, so it never overwrites a newer one. Returns the status and every form that isn't in sync: behind (the backup is newer: sync brings it in), differs (changed both here and there: sync takes the backup's, keep takes this site's), only_backup (not on this site: sync adds it, remove deletes it from the backup). run: true backs up now. sync: keys (\"basic/<slug>\", \"code/<slug>\", \"components/<name>\") or \"all\" (everything behind or differing: the backup's newest wins) — sync replaces this site's draft and publishes the backup's live version if it differs, bringing in the library components a code form imports first; a version that doesn't build here changes nothing.",
    {
      run: z.boolean().optional(),
      sync: z.union([z.literal("all"), z.array(z.string())]).optional(),
      keep: z.string().optional().describe("A form key that differs: this site's version wins"),
      remove: z.string().optional().describe("A form key that's only in the backup: delete it there"),
    },
    async ({ run, sync, keep, remove }) => {
      need("forms:build");
      const writes = Boolean(sync || keep || remove);
      if (!run && !writes) return backupStatus();
      if (!backupStatus().configured) throw new HttpError(400, "The form backup isn't set up on this server (FORM_BACKUP_TOKEN).");
      const scopeOf = (k: string) => (k.startsWith("basic/") ? "forms:build" : "apps:build");
      if (sync) {
        if (sync !== "all") sync.forEach((k) => need(scopeOf(k)));
        return syncFromBackup(sync, actor, (k) => can(scopeOf(k)));
      }
      if (keep) return keepSiteVersion(keep, actor);
      if (remove) return removeFromBackup(remove, actor);
      return runFormBackup({ by: actor.name });
    }
  );

  tool("list_catalog_categories", "Categories on the Forms screen, for add_to_catalog (list_catalog shows the cards too).", {}, async () => {
    need("forms:build");
    return prisma.formCategory.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } });
  }, { readOnlyHint: true });

  tool("add_to_catalog", "Show a form built here (a basic form or a code form) on the Forms screen and sidebar under a category; null category removes it. The card then follows the form (its title, URL and roles). For a link to a form on another site use save_catalog_card.", { form: formRef, categoryId: z.string().nullable() }, async ({ form, categoryId }) => {
    need("forms:build");
    const row = await findAnyForm(form);
    await setCatalog(row.id, categoryId, actor);
    return summarize(await findAnyForm(row.id));
  });

  registerCodeTools(tool, need, actor, key, principal);
  registerCatalogTools(tool, need, actor);
  registerTutorialTools(tool, need, actor);
  registerNotificationTools(tool, need, key, actor);
  registerRoutingTools(tool, need, actor, key);
  registerLanguageTools(tool, need, actor);
  registerOps(tool, key, from);
  return server;
}

/** POST /mcp — one JSON-RPC exchange. GET/DELETE aren't used in stateless mode. */
export async function handleMcp(req: Request, res: Response) {
  // A connection's person is loaded here, not in loadUser, so its token opens nothing but this.
  const person = req.oauthGrant ? await currentUserById(req.oauthGrant.userId) : null;
  if (!req.apiKey && !person) {
    // The header tells Claude where to find the sign-in (RFC 9728), which starts the connect flow.
    res
      .status(401)
      .set("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl()}"`)
      .json({ jsonrpc: "2.0", error: { code: -32001, message: "Sign in to connect Lantern Forms, or send an API key: Authorization: Bearer lrk_… (Admin → API keys, scope forms:build)." }, id: null });
    return;
  }
  // A Board Viewer sees totals on the Reports page only. Checked on every call, so a connection
  // made under an earlier role stops too. 403, not 401: signing in again wouldn't change it.
  if (person && isSummaryOnly(person.roleKey)) {
    res.status(403).json({ jsonrpc: "2.0", error: { code: -32001, message: "This account only opens the Reports page on Lantern Forms, so it can't be connected to Claude." }, id: null });
    return;
  }
  const principal = req.apiKey ? await keyPrincipal(req.apiKey) : null;
  if (req.apiKey && !principal) {
    res.status(403).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "This API key acts as the admin who made it, and that person no longer has an active admin account. An admin can make a new key in Admin → API keys." },
      id: null,
    });
    return;
  }
  if (req.method !== "POST") {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "This MCP server is stateless; use POST." }, id: null });
    return;
  }
  const server = req.apiKey ? buildServer(req.apiKey, principal!, fromRequest(req)) : buildPersonServer(person!, req.oauthGrant!);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
