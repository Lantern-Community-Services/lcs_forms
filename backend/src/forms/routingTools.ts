import { z } from "zod";
import { prisma } from "../prisma.js";
import { HttpError } from "../http.js";
import type { Actor } from "../services/audit.js";
import type { ResolvedKey } from "../services/apiKeys.js";
import { ROLES } from "../services/permissions.js";
import {
  eventsOf, loadRouting, newRouteId, planRoutes, rerouteEntry, resetRouting, routingForm, routingLog, saveRouting, emailableFields, routeEmailPreview,
} from "../services/routing.js";
import { loadReports, saveReports, sendReport } from "../services/emailReports.js";
import { sentEmails } from "../services/mailer.js";
import { checkItemSchema, checklistFor, doneFieldSchema, followUpView, loadFollowUp, parseDoneValues, saveFollowUp, setFollowUp, setFollowUpItem } from "../services/followUp.js";
import { convertRules } from "../services/ruleConversion.js";
import { DEFAULT_MESSAGE_TEMPLATE, DEFAULT_REPORT_TEMPLATE, listTemplates } from "../services/emailTemplates.js";
import { ENTRY_CREATED } from "./routingSchema.js";
import type { ToolRegistrar } from "./mcp.js";

/**
 * MCP tools for notification routing (services/routing.ts): read a form's
 * routes, change them (the whole list, or one route), see who a route would
 * reach, read what was sent, and send an entry's routes again. The same rules
 * as Admin → Notification routing. Needs forms:build.
 */

const formRef = z.string().describe("The form's id or slug — either kind.");

const recipient = z
  .record(z.unknown())
  .describe('One of: { kind: "person", email, name?, sites?: [site codes], details?: true } (anyone: an account holder is told in the app and by email, anyone else gets a link-only email; sites = only for events at those sites; details = an outside address trusted with the chosen answers of the route, e.g. a partner helpdesk) · { kind: "role", role, siteOnly?: true } (everyone with the role at the event\'s site; siteOnly false = everywhere) · { kind: "field", field } (a person the event names, e.g. "supervisor") · { kind: "submitter" } (whoever filed the entry) · { kind: "sharer" } (the employee whose share link the entry came through, on a form shared by link) · { kind: "group", group: <staff group id from list_staff_groups>, siteOnly?: true } (everyone in that team; default wherever they work, siteOnly = only at the event\'s site) · { kind: "title", title, siteOnly?: true } (everyone with that exact job title, a position)');

const routeShape = {
  id: z.string().optional().describe("Keep a route's id to change it; omit to add a new one (made from the name)."),
  name: z.string().describe('What it\'s for, e.g. "Main Office copy"'),
  event: z.string().describe(`An event from get_routing (every form has "${ENTRY_CREATED}")`),
  enabled: z.boolean().optional(),
  when: z
    .object({ match: z.enum(["all", "any"]).optional(), rules: z.array(z.object({ field: z.string(), op: z.string(), value: z.union([z.string(), z.number(), z.boolean()]).optional() })) })
    .optional()
    .describe('Only when the event\'s values match, e.g. { match: "any", rules: [{ field: "status", op: "is", value: "Immediate intervention" }] }. Ops: is, is_not, contains, not_contains, gt, lt, gte, lte, starts_with, ends_with, empty, not_empty. "site" holds the site code.'),
  sites: z.array(z.string()).optional().describe("Only events at these sites (codes, see list_sites). Omit for every site."),
  to: z.array(recipient).describe("Who's told"),
  email: z
    .enum(["always", "required", "prefs"])
    .optional()
    .describe('Each route is a notification type in people\'s Profile → Notifications. "always" (default, "Locked"): everyone on it sees it in the app and is emailed (link-only) at once; they can\'t change it. "required": always in the app; each person chooses whether it\'s emailed and when (as it comes, or in their daily summary). "prefs" ("Optional"): each person chooses everything, turning it off included.'),
  emailDefault: z
    .enum(["daily", "off"])
    .optional()
    .describe('For "required" and "prefs": what people who haven\'t chosen get by email. Omit: as their own default says. "daily": in their daily summary. "off": no email until they turn it on.'),
  label: z.string().optional().describe('What people see for this route in their notification settings, e.g. "Urgent incidents at your site". Default: the route\'s name.'),
  description: z.string().optional().describe("A line under it in their settings: what it's for."),
  template: z
    .string()
    .optional()
    .describe(`An organization email template's key (get_email_settings lists them; "${DEFAULT_MESSAGE_TEMPLATE}" is the everyday one): its subject, heading, line, What to do, details and button are the email's wording, instead of subject and whatToDo. The route still says who, when, which answers and whether it's urgent. Omit to use the route's own subject and whatToDo.`),
  subject: z
    .string()
    .optional()
    .describe("Title and email subject when the route has no template; tags {form} {site} {event} {title} {date}, and {field_id} for an answer from get_email_settings' emailFields (e.g. a staff name marked inEmails, such as a new hire's {employee_name}). Default: the event's own title. Never resident details."),
  replyToSubmitter: z.boolean().optional().describe("Replies to this route's emails go to whoever filed the entry, e.g. so a partner helpdesk's ticket is answered to the requester. Default false."),
  whatToDo: z.string().optional().describe("What the people on this route have to do, shown in the email, e.g. \"Review and sign within 24 hours.\" Plain text; no resident details."),
  fields: z
    .array(z.string())
    .optional()
    .describe("Answers shown in the email, to Lantern addresses only: ids from get_email_settings' emailFields (never residents, names, contact details, signatures, files or paragraphs). Anyone else gets the link-only email."),
  urgent: z
    .boolean()
    .optional()
    .describe("Needs attention now (an incident, a request that can't wait): red in the bell, pinned at the top of their notifications until read, and emailed at once even to people on a daily summary. Default false."),
};

/**
 * `key`: a key limited to one site (key.siteId) reads and changes only that site's entries here,
 * as list_entries and get_entry do, and can't list sent emails (they aren't kept by site).
 */
export function registerRoutingTools(tool: ToolRegistrar, need: (scope: string) => void, actor: Actor, key: Pick<ResolvedKey, "siteId">) {
  const pin = key.siteId ? { siteId: key.siteId } : {};
  tool(
    "get_routing",
    "A form's notification routing: the events it can route (with the values a route can test and the people it names), its routes (who's told about what, at which sites), whether they're still the form's defaults, its revision, and the last sends. Works for basic and code forms. Change it with set_routing or save_route.",
    { form: formRef },
    async ({ form }) => {
      need("forms:build");
      const f = await routingForm(form);
      return {
        form: { id: f.id, slug: f.slug, title: f.title, kind: f.kind },
        events: eventsOf(f),
        roles: ROLES.filter((r) => !r.summaryOnly).map((r) => ({ key: r.key, name: r.name, everySite: r.allSites })),
        ...(await loadRouting(f)),
        recent: await routingLog(f.id, { limit: 10 }),
        howItWorks: [
          `Every form has "${ENTRY_CREATED}" (routed when an entry is saved). Code forms add their own events in form.json "routing" and fire them with ctx.notify.route.`,
          "A route matches its event, then its sites (if any), then its `when` rules. Every matching route is sent; nobody is told twice for one event.",
          "Account holders get a notification in the app plus an email; addresses without an account get the email only. The email is the branded layout with the route's whatToDo and, for Lantern addresses only, the answers chosen in `fields` (get_email_settings lists which may be chosen). Resident details never go in an email.",
          "Until routing is saved the form's defaults (form.json routing.defaults) apply; reset_routing returns to them.",
        ],
      };
    },
    { readOnlyHint: true }
  );

  tool(
    "set_routing",
    "Replace a form's whole routing with this list of routes (an empty list stops all routed notifications). Pass the revision from get_routing so you don't overwrite someone else's change. Answers the saved routing.",
    { form: formRef, routes: z.array(z.object(routeShape)).max(100), revision: z.number().int().optional() },
    async ({ form, routes, revision }) => {
      need("forms:build");
      const f = await routingForm(form);
      const taken: string[] = routes.flatMap((r) => (r.id ? [r.id] : []));
      const withIds = routes.map((r) => {
        if (r.id) return r;
        const id = newRouteId(taken, r.name);
        taken.push(id);
        return { ...r, id };
      });
      return saveRouting(f, withIds, actor, revision);
    }
  );

  tool(
    "save_route",
    "Add one route to a form's routing, or change one (pass its id). Other routes are kept. Starting from the form's defaults, the defaults are kept too.",
    { form: formRef, ...routeShape },
    async ({ form, ...route }) => {
      need("forms:build");
      const f = await routingForm(form);
      const now = await loadRouting(f);
      const exists = route.id ? now.routes.some((r) => r.id === route.id) : false;
      const id = route.id ?? newRouteId(now.routes.map((r) => r.id), route.name);
      const next = exists ? now.routes.map((r) => (r.id === id ? { ...route, id } : r)) : [...now.routes, { ...route, id }];
      const saved = await saveRouting(f, next, actor, now.revision);
      return { saved: saved.routes.find((r) => r.id === id), added: !exists, routes: saved.routes.length, revision: saved.revision };
    }
  );

  tool(
    "remove_route",
    "Remove one route from a form's routing. Destructive: pass confirm: true after checking with the person.",
    { form: formRef, id: z.string(), confirm: z.boolean().optional() },
    async ({ form, id, confirm }) => {
      need("forms:build");
      if (!confirm) throw new HttpError(400, "Removing a route stops those people being told. Pass confirm: true once the person has agreed.");
      const f = await routingForm(form);
      const now = await loadRouting(f);
      if (!now.routes.some((r) => r.id === id)) throw new HttpError(404, `No route "${id}". Routes: ${now.routes.map((r) => r.id).join(", ") || "(none)"}.`);
      const saved = await saveRouting(f, now.routes.filter((r) => r.id !== id), actor, now.revision);
      return { removed: id, routes: saved.routes.length, revision: saved.revision };
    },
    { destructiveHint: true }
  );

  tool(
    "reset_routing",
    "Throw away a form's saved routing and go back to the routes the form ships with (form.json routing.defaults; none for a basic form). Destructive: pass confirm: true.",
    { form: formRef, confirm: z.boolean().optional() },
    async ({ form, confirm }) => {
      need("forms:build");
      if (!confirm) throw new HttpError(400, "This discards the form's saved routing. Pass confirm: true once the person has agreed.");
      return resetRouting(await routingForm(form), actor);
    },
    { destructiveHint: true }
  );

  tool(
    "preview_routing",
    "Who an event would reach, without sending anything: give the event, a site code and the values routes test (and the people it names, by field). Uses the saved routes, or `routes` to try a change first.",
    {
      form: formRef,
      event: z.string().optional().describe(`Default "${ENTRY_CREATED}"`),
      site: z.string().optional().describe("Site code"),
      data: z.record(z.unknown()).optional().describe('Values routes test, e.g. { "status": "Follow-up needed" }'),
      people: z.record(z.unknown()).optional().describe('People the event names, e.g. { "supervisor": "someone@lanterncommunity.org" }'),
      submitter: z.string().optional().describe("Email or user id of whoever filed it"),
      routes: z.array(z.object(routeShape)).optional().describe("Try these instead of the saved routes"),
    },
    async ({ form, event, site, data, people, submitter, routes }) => {
      need("forms:build");
      const f = await routingForm(form);
      const s = site ? await prisma.site.findFirst({ where: { OR: [{ id: site }, { code: site }] }, select: { id: true, code: true, name: true } }) : null;
      if (site && !s) throw new HttpError(400, `No site "${site}".`);
      let submitterId: string | null = null;
      if (submitter) {
        const u = await prisma.user.findFirst({ where: { OR: [{ id: submitter }, { email: submitter.toLowerCase() }] }, select: { id: true } });
        submitterId = u?.id ?? null;
      }
      const list = routes ? routes.map((r, i) => ({ enabled: true, email: "always" as const, ...r, id: r.id ?? `try-${i + 1}` })) : (await loadRouting(f)).routes;
      const plans = await planRoutes(f, list as never, { event: event ?? ENTRY_CREATED, title: "Preview", site: s, data: data ?? {}, people: people ?? {}, submitterId });
      return { event: event ?? ENTRY_CREATED, site: s?.code ?? null, routes: plans, nobody: !plans.some((p) => p.people.length || p.emails.length) };
    },
    { readOnlyHint: true }
  );

  tool(
    "routing_log",
    "What a form's routing has sent, newest first: the event, each route that matched and whom it told, and any problems. Pass entry to see one entry's.",
    { form: formRef, entry: z.string().optional(), limit: z.number().int().min(1).max(200).optional() },
    async ({ form, entry, limit }) => {
      need("forms:build");
      const f = await routingForm(form);
      return { items: await routingLog(f.id, { limit, entryId: entry }) };
    },
    { readOnlyHint: true }
  );

  tool(
    "reroute_entry",
    `Send one saved entry's "${ENTRY_CREATED}" routes again (all of them, or one route), e.g. after fixing a list. dryRun: true says who'd be told without sending. Events a code form fires itself (ctx.notify.route) can't be resent from here.`,
    { form: formRef, entry: z.string(), route: z.string().optional(), dryRun: z.boolean().optional() },
    async ({ form, entry, route, dryRun }) => {
      need("forms:build");
      need("notifications:send");
      const f = await routingForm(form);
      if (key.siteId && !(await prisma.formEntry.findFirst({ where: { id: entry, formId: f.id, ...pin }, select: { id: true } }))) {
        throw new HttpError(404, "That entry isn't at this key's site.");
      }
      return rerouteEntry(f, entry, actor, { route, dryRun });
    }
  );

  // ── Emails: what they say, weekly summary reports, what was sent ──

  tool(
    "get_email_settings",
    "A form's emails: the answers that may be put in an email (emailFields; never residents, names, contact details, signatures, files or paragraphs), each route's whatToDo and chosen fields, and its summary reports (weekly or monthly). Change a route's email with save_route (whatToDo, fields); reports with save_email_report.",
    { form: formRef },
    async ({ form }) => {
      need("forms:build");
      const f = await routingForm(form);
      const routing = await loadRouting(f);
      return {
        form: { id: f.id, slug: f.slug, title: f.title, kind: f.kind },
        emailFields: emailableFields(f),
        routes: routing.routes.map((r) => ({ id: r.id, name: r.name, event: r.event, template: r.template ?? null, subject: r.subject ?? null, whatToDo: r.whatToDo ?? null, fields: r.fields ?? [], urgent: Boolean(r.urgent) })),
        reports: (await loadReports(f)).reports,
        // The organization's templates a route or report can use (Super Admins change them: list_email_templates).
        templates: (await listTemplates())
          .filter((t) => !t.hidden)
          .map((t) => ({ key: t.key, name: t.name, kind: t.kind, description: t.description, urgent: t.urgent })),
        defaults: { route: DEFAULT_MESSAGE_TEMPLATE, report: DEFAULT_REPORT_TEMPLATE },
        rules: [
          "Every email uses the Lantern layout: band, heading, What to do, the chosen answers, a button into the site.",
          "Chosen answers go to Lantern addresses only. Anyone else gets the same email without them.",
          "Subjects never carry answers: use {form} {site} {title} {date}.",
          "A route or report with a template uses the template's wording: change it for every form in Admin → Notifications → Templates (Super Admins), or give that one route its own subject and whatToDo instead.",
        ],
      };
    }
  );

  tool(
    "preview_email",
    "The email a route sends, rendered (HTML), for the form's latest entry or a given one: as a Lantern address gets it (inside) and as anyone else does (outside). Pass a saved route's id, or a whole route to try before saving. Nothing is sent.",
    {
      form: formRef,
      routeId: z.string().optional().describe("A saved route's id (get_routing)"),
      route: z.object(routeShape).optional().describe("A route to try instead of a saved one"),
      entryId: z.string().optional().describe("Default: the latest entry"),
    },
    async ({ form, routeId, route, entryId }) => {
      need("forms:build");
      const f = await routingForm(form);
      const saved = routeId ? (await loadRouting(f)).routes.find((r) => r.id === routeId) : undefined;
      if (routeId && !saved) throw new HttpError(404, `No route "${routeId}". Use get_routing.`);
      const r = saved ?? (route ? { enabled: true, email: "always" as const, urgent: false, ...route, id: route.id ?? "preview", to: route.to as never } : null);
      if (!r) throw new HttpError(400, "Pass routeId or route.");
      return routeEmailPreview(f, r as never, entryId);
    }
  );

  tool(
    "save_email_report",
    "Add a summary report to a form, or change one (pass its id). Weekly (every \"week\", the default): the past 7 days' entries, emailed on a day (0 Sunday … 6 Saturday) and hour (0-23, New York time). Monthly (every \"month\"): last calendar month's, on monthDay (1-28) at that hour. Either goes to the same kinds of recipients as a route. split \"all\" sends one report for every site; \"site\" one per site, each to that site's people. fields are the table's columns (get_email_settings emailFields), shown to Lantern addresses only; anyone else gets the count and a button. includeEmpty sends a \"nothing this week/month\" email too. stillOpen also lists older entries whose follow-up is still pending, until they're marked done (with the _followup column: Done or Pending). A code form's report can open one of its pages (page: a form.json page id such as \"reports\") with the period in the link (?from=&to=, and ?site=<code> when split by site); linkOnly leaves out the count and table so the email is just that link.",
    {
      form: formRef,
      id: z.string().optional().describe("Keep a report's id to change it; omit to add one"),
      name: z.string().describe('e.g. "Unit Inspection Weekly Report"'),
      enabled: z.boolean().optional(),
      every: z.enum(["week", "month"]).optional().describe('"week" (default) or "month" (last calendar month)'),
      day: z.number().int().min(0).max(6).optional().describe("Weekly: 0 Sunday … 6 Saturday"),
      monthDay: z.number().int().min(1).max(28).optional().describe("Monthly: the day of the month it goes (default 1)"),
      hour: z.number().int().min(0).max(23),
      page: z.string().optional().describe('Code forms: the page the button opens, e.g. "reports"; it gets ?from=&to= for the period'),
      linkOnly: z.boolean().optional().describe("Just the link: no count, no table"),
      split: z.enum(["all", "site"]).optional(),
      includeEmpty: z.boolean().optional(),
      stillOpen: z.boolean().optional().describe("Also list older entries still pending follow-up, until they're done"),
      fields: z.array(z.string()).optional(),
      to: z.array(recipient).describe("Who gets it: the same recipient kinds as a route"),
      template: z.string().optional().describe(`A report template's key (get_email_settings templates, kind "report"; "${DEFAULT_REPORT_TEMPLATE}" is the standard one): its subject, heading and What to do. Omit for the report's own whatToDo.`),
      whatToDo: z.string().optional().describe("What to do, when the report has no template"),
    },
    async ({ form, ...report }) => {
      need("forms:build");
      const f = await routingForm(form);
      const now = await loadReports(f);
      const id = report.id ?? (report.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "report");
      const list = now.reports.map(({ nextRun: _n, ...r }) => r);
      const next = list.some((r) => r.id === id) ? list.map((r) => (r.id === id ? { ...r, ...report, id } : r)) : [...list, { ...report, id }];
      const saved = await saveReports(f, next, actor, now.revision);
      return { saved: saved.reports.find((r) => r.id === id), reports: saved.reports.length };
    },
    { destructiveHint: true }
  );

  tool(
    "remove_email_report",
    "Remove a summary report from a form. Destructive: pass confirm: true after checking with the person.",
    { form: formRef, id: z.string(), confirm: z.boolean().optional() },
    async ({ form, id, confirm }) => {
      need("forms:build");
      if (!confirm) throw new HttpError(400, "Removing a report stops it being sent. Pass confirm: true once the person has agreed.");
      const f = await routingForm(form);
      const now = await loadReports(f);
      if (!now.reports.some((r) => r.id === id)) throw new HttpError(404, `No report "${id}".`);
      const saved = await saveReports(f, now.reports.filter((r) => r.id !== id).map(({ nextRun: _n, ...r }) => r), actor, now.revision);
      return { removed: id, reports: saved.reports.length };
    },
    { destructiveHint: true }
  );

  tool(
    "send_email_report",
    "Send a saved summary report now, on top of its scheduled run, or with dryRun: true see who it would go to per site and the rendered email without sending anything.",
    { form: formRef, id: z.string(), dryRun: z.boolean().optional() },
    async ({ form, id, dryRun }) => {
      need("forms:build");
      const f = await routingForm(form);
      const r = (await loadReports(f)).reports.find((x) => x.id === id);
      if (!r) throw new HttpError(404, `No report "${id}". Use get_email_settings.`);
      const { nextRun: _n, ...report } = r;
      return sendReport(f, report, { actor, dryRun });
    },
    { destructiveHint: true }
  );

  tool(
    "list_sent_emails",
    "Emails the site has sent, newest first: to whom, the subject, the kind (notification, digest, route, rule, report, code), whether it went (sent, failed, skipped, with the error) and whether it carried answers. For one form, or every form. Never the email's body.",
    { form: formRef.optional(), limit: z.number().int().min(1).max(200).optional(), before: z.string().optional().describe("An ISO time: page back past the last one seen") },
    async ({ form, limit, before }) => {
      need("forms:build");
      if (key.siteId) throw new HttpError(403, "Sent emails aren't kept by site, so a key limited to one site can't list them.");
      const f = form ? await routingForm(form) : null;
      return { items: await sentEmails({ formId: f?.id, limit, before }) };
    }
  );


  // ── Follow-ups ──

  tool(
    "get_follow_up",
    "A basic form's follow-up: whether its entries are tracked (open until someone it's for marks them done), who they're for (doers, the same recipient kinds as a route), the reminders (remindAfterDays, maxReminders), whether whoever filed it is told when it's done, and how many are open now.",
    { form: formRef },
    async ({ form }) => {
      need("forms:build");
      return followUpView(await routingForm(form));
    }
  );

  tool(
    "set_follow_up",
    "Turn a basic form's follow-up on or off and set it: doers (who marks entries done and is reminded; route recipient kinds), remindAfterDays (remind them this many days after it was filed and again every as many days; null for never), maxReminders, tellSubmitter (tell whoever filed it when it's done), whatToDo (shown in reminders). doneFields: what the doers fill in when they mark it done (id, label, type text|email|textarea|date|password, required, help, defaultValue: what the box starts with, {tags} from the entry incl. a name's parts like {employee_name.first}); kept on the entry and in its exports, except a password, which is emailed once to whoever filed it and never kept (needs tellSubmitter). reply: { subject, message }, the email whoever filed it gets, in the doers' words, with {tags}: a done field's id, any entry answer by field id, {done_by}, {filed_by}, {form}, {site}, {note}; a password tag only fills the message, never the subject. checklist: things the doers tick off one by one (id, label with optional {field_id} tags filled from the entry, help, when: { field, values } to show it only when that answer is one of those choice values); each tick is kept with who and when, and ticking the last one marks the entry done unless there are required or password done fields. alsoTell: more people (route recipient kinds) told when it's done and, with tellEachItem (default true), as each item is ticked, along with whoever filed it. Applies to entries saved after it's turned on. Send every setting each time: the ones left out go back to their defaults.",
    {
      form: formRef,
      enabled: z.boolean(),
      doers: z.array(recipient),
      remindAfterDays: z.number().int().min(1).max(60).nullable().optional(),
      maxReminders: z.number().int().min(1).max(10).optional(),
      tellSubmitter: z.boolean().optional(),
      whatToDo: z.string().optional(),
      doneFields: z.array(doneFieldSchema).max(15).optional(),
      checklist: z.array(checkItemSchema).max(25).optional(),
      alsoTell: z.array(recipient).max(50).optional(),
      tellEachItem: z.boolean().optional(),
      reply: z.object({ subject: z.string().max(200).optional(), message: z.string().max(4000).optional() }).optional(),
    },
    async ({ form, ...settings }) => {
      need("forms:build");
      return saveFollowUp(await routingForm(form), settings, actor);
    },
    { destructiveHint: true }
  );

  tool(
    "update_follow_up",
    "Change part of a basic form's follow-up and keep the rest (set_follow_up replaces all of it). Any setting set_follow_up takes, given here, replaces that one setting. Or edit lists in place: addChecklist / removeChecklist (item ids) and updateChecklist ({ id, ...changes }) for the checklist; addAlsoTell / removeAlsoTell and addDoers / removeDoers (match a person by email, a group by group id, a role by role, a title by title); updateDoneFields ({ id, ...changes }, e.g. { id: \"username\", defaultValue: \"{employee_name.first}.{employee_name.last}@lanterncommunity.org\" }; null removes a key). Returns the follow-up as saved.",
    {
      form: formRef,
      enabled: z.boolean().optional(),
      doers: z.array(recipient).optional(),
      remindAfterDays: z.number().int().min(1).max(60).nullable().optional(),
      maxReminders: z.number().int().min(1).max(10).optional(),
      tellSubmitter: z.boolean().optional(),
      whatToDo: z.string().optional(),
      doneFields: z.array(doneFieldSchema).max(15).optional(),
      checklist: z.array(checkItemSchema).max(25).optional(),
      alsoTell: z.array(recipient).max(50).optional(),
      tellEachItem: z.boolean().optional(),
      reply: z.object({ subject: z.string().max(200).optional(), message: z.string().max(4000).optional() }).nullable().optional(),
      addChecklist: z.array(checkItemSchema).max(25).optional(),
      updateChecklist: z.array(z.record(z.unknown())).max(25).optional(),
      removeChecklist: z.array(z.string()).max(25).optional(),
      updateDoneFields: z.array(z.record(z.unknown())).max(15).optional(),
      addAlsoTell: z.array(recipient).max(50).optional(),
      removeAlsoTell: z.array(z.string()).max(50).optional(),
      addDoers: z.array(recipient).max(50).optional(),
      removeDoers: z.array(z.string()).max(50).optional(),
    },
    async ({ form, addChecklist, updateChecklist, removeChecklist, updateDoneFields, addAlsoTell, removeAlsoTell, addDoers, removeDoers, ...replace }) => {
      need("forms:build");
      const f = await routingForm(form);
      const { updatedAt: _a, updatedByName: _b, ...current } = await loadFollowUp(f);
      const next: Record<string, unknown> = { ...current };
      for (const [k, v] of Object.entries(replace)) if (v !== undefined) next[k] = v === null ? undefined : v;

      // A recipient's key, for removing it: a person's email, a group's id, a role, a title, or the kind itself.
      const keyOf = (r: Record<string, unknown>) => String(r.email ?? r.group ?? r.role ?? r.title ?? r.field ?? r.kind ?? "").toLowerCase();
      const editList = (list: Record<string, unknown>[], add?: Record<string, unknown>[], remove?: string[]) => {
        const gone = new Set((remove ?? []).map((x) => x.toLowerCase()));
        const kept = list.filter((r) => !gone.has(keyOf(r)));
        for (const r of add ?? []) if (!kept.some((x) => keyOf(x) === keyOf(r) && x.kind === r.kind)) kept.push(r);
        return kept;
      };
      if (addAlsoTell || removeAlsoTell) next.alsoTell = editList((next.alsoTell as Record<string, unknown>[]) ?? [], addAlsoTell, removeAlsoTell);
      if (addDoers || removeDoers) next.doers = editList((next.doers as Record<string, unknown>[]) ?? [], addDoers, removeDoers);

      // Merge changes into list items by id; a key set to null is removed.
      const patchById = (list: Record<string, unknown>[], changes: Record<string, unknown>[] | undefined, what: string) => {
        for (const c of changes ?? []) {
          const i = list.findIndex((x) => x.id === c.id);
          if (i < 0) throw new HttpError(400, `This follow-up has no ${what} "${String(c.id)}".`);
          const merged: Record<string, unknown> = { ...list[i] };
          for (const [k, v] of Object.entries(c)) if (k !== "id") (v === null ? delete merged[k] : (merged[k] = v));
          list[i] = merged;
        }
        return list;
      };
      let checklist = [...((next.checklist as Record<string, unknown>[]) ?? [])];
      if (removeChecklist?.length) checklist = checklist.filter((c) => !removeChecklist.includes(String(c.id)));
      checklist = patchById(checklist, updateChecklist, "checklist item");
      for (const c of addChecklist ?? []) {
        if (checklist.some((x) => x.id === c.id)) throw new HttpError(400, `The checklist already has an item "${c.id}": use updateChecklist to change it.`);
        checklist.push(c);
      }
      next.checklist = checklist;
      next.doneFields = patchById([...((next.doneFields as Record<string, unknown>[]) ?? [])], updateDoneFields, "done field");

      return saveFollowUp(f, next, actor);
    },
    { destructiveHint: true }
  );

  tool(
    "list_follow_ups",
    "A form's entries by follow-up: still open (default) or done, oldest first, with who filed them, when, and (when done) who did it and their note. Entry answers aren't included: use get_entry.",
    { form: formRef, status: z.enum(["open", "done"]).optional(), limit: z.number().int().min(1).max(200).optional() },
    async ({ form, status = "open", limit = 50 }) => {
      need("entries:read");
      const f = await routingForm(form);
      const rows = await prisma.formEntry.findMany({
        where: { formId: f.id, status: "active", followUp: status, ...pin },
        orderBy: { createdAt: status === "open" ? "asc" : "desc" },
        take: limit,
        select: { id: true, createdAt: true, createdByName: true, siteId: true, data: true, followUpDoneAt: true, followUpDoneByName: true, followUpNote: true, followUpValues: true, followUpChecks: true, followUpReminders: true },
      });
      const s = await loadFollowUp(f);
      return {
        status,
        count: rows.length,
        items: rows.map(({ followUpValues, followUpChecks, data, ...r }) => ({ ...r, doneValues: parseDoneValues(followUpValues), checklist: checklistFor(s, { data, followUpChecks }) })),
      };
    }
  );

  tool(
    "mark_follow_up",
    "Mark an entry's follow-up done, with a note of what was done and its done fields (values: { fieldId: answer }; see get_follow_up), or open it again with done: false. An entry filed before follow-up was turned on starts being tracked: done: false opens it (it then shows on the entry and is reminded about), done: true marks it done. Whoever filed it is told when it's done. A password done field is emailed to them once and never kept; if that email can't go, nothing is saved. Marked done again after being opened again, nobody is emailed a second time (and no password is sent) unless tellAgain: true, e.g. for a corrected username or a new password. Acts as this key (the admin who made it).",
    { form: formRef, entryId: z.string(), done: z.boolean(), note: z.string().max(2000).optional(), values: z.record(z.string().max(4000)).optional(), tellAgain: z.boolean().optional() },
    async ({ form, entryId, done, note, values, tellAgain }) => {
      need("entries:manage");
      const f = await routingForm(form);
      const entry = await prisma.formEntry.findFirst({ where: { id: entryId, formId: f.id, ...pin } });
      if (!entry) throw new HttpError(404, "That form has no such entry.");
      const out = await setFollowUp(f, entry, { userId: null, name: actor.name }, { done, note, values, tellAgain });
      return { id: out.id, followUp: out.followUp, doneAt: out.followUpDoneAt, doneByName: out.followUpDoneByName, note: out.followUpNote, doneValues: parseDoneValues(out.followUpValues) };
    },
    { destructiveHint: true }
  );

  tool(
    "tick_follow_up_item",
    "Tick one of an entry's follow-up checklist items off (done: true) or untick it (done: false); see list_follow_ups for each entry's checklist and item ids. Kept with who did it and when. Whoever filed it and the follow-up's alsoTell people are told as each is ticked (tellEachItem); ticking the last one marks the entry done and tells them so. Or, instead of done, removed: true takes an item that doesn't apply to this person (no laptop to collect) off this entry's list, so it isn't waited on or reminded about; removed: false puts it back. Acts as this key (the admin who made it).",
    {
      form: formRef,
      entryId: z.string(),
      item: z.string().max(40),
      done: z.boolean().optional().describe("Tick it off (true) or untick it (false)"),
      removed: z.boolean().optional().describe("Instead of done: take it off this entry's list (true) or put it back (false)"),
    },
    async ({ form, entryId, item, done, removed }) => {
      need("entries:manage");
      const f = await routingForm(form);
      const entry = await prisma.formEntry.findFirst({ where: { id: entryId, formId: f.id, ...pin } });
      if (!entry) throw new HttpError(404, "That form has no such entry.");
      const out = await setFollowUpItem(f, entry, { userId: null, name: actor.name }, { item, done, removed });
      return { id: out.id, followUp: out.followUp, doneAt: out.followUpDoneAt, doneByName: out.followUpDoneByName, checklist: checklistFor(await loadFollowUp(f), out) };
    },
    { destructiveHint: true }
  );


  tool(
    "convert_notification_rules",
    "Move a builder form's own email and in-app notification rules (its settings.notifications, not webhooks) into its notification routing, so who's told is in one place. Keeps the people, the only-when rules, the subject, whatToDo, the chosen answers and urgent; says what couldn't come across. The moved rules stop running at once and leave the draft. dryRun: true shows the routes without saving.",
    { form: formRef, dryRun: z.boolean().optional() },
    async ({ form, dryRun }) => {
      need("forms:build");
      return convertRules(await routingForm(form), actor, { dryRun });
    },
    { destructiveHint: true }
  );

}
