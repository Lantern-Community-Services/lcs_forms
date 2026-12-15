/**
 * Checks ctx.caseload.* (apps/caseload.ts): what a code form can read of case
 * management — residents with their open checklist and last contact, one
 * resident's whole checklist and their timeline (with the sign-offs open on
 * each entry), case leads, applicants, and the sign-offs waiting for the
 * person — and who may read it: the switch, permissions, the person's own
 * sites, share-link guests. Ends with a real code form's server actions
 * reading it in the sandbox.
 *
 *   DATABASE_URL=<a throwaway database> FORM_BACKUP_REPO=" " FORM_BACKUP_TOKEN=" " \
 *     npx tsx scripts/caseload-app-check.ts --throwaway=<that database's name>
 *
 * It makes its own sites, people, residents and forms (names are invented),
 * turns case management on while it runs and puts the setting back after.
 * Stops at the first failed check, exiting non-zero.
 */
const throwaway = process.argv.find((a) => a.startsWith("--throwaway="))?.slice("--throwaway=".length);
if (!throwaway) {
  console.error("This writes test sites, people and residents: run it against a throwaway database, naming it with --throwaway=<database>.");
  process.exit(1);
}

const { prisma } = await import("../src/prisma.js");
const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("SELECT DB_NAME() AS db");
if (db !== throwaway) {
  console.error(`DATABASE_URL reaches "${db}", not "${throwaway}". Nothing was written.`);
  process.exit(1);
}
const { currentUserById } = await import("../src/auth/middleware.js");
const { caseloadResidents, caseloadTenant, caseloadTimeline, caseloadLeads, caseloadApplicants, caseloadSignOffs, caseloadSettleTask, caseloadAssignLead, caseloadUnassigned, caseloadLeadChoices } = await import("../src/apps/caseload.js");
const { caseManagementHome, caseManagementLink, BOARD_SLUG } = await import("../src/services/caseManagementHome.js");
const { todayNY, addDays, day, completeForForm } = await import("../src/services/checklist.js");
const { createForm, publishForm } = await import("../src/forms/service.js");
const { openSignOffs, signEntry } = await import("../src/services/signOff.js");
const { createProject, publishProject } = await import("../src/apps/service.js");
const { loadApp, runAction, guestFor } = await import("../src/apps/runtime.js");
const { starterProject } = await import("../src/apps/project.js");

let passed = 0;
class Failed extends Error {}
function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Failed(what);
  passed++;
  console.log(`✓ ${what}`);
}
async function refuses(p: Promise<unknown>, pattern: RegExp, what: string) {
  try {
    await p;
  } catch (e) {
    check(pattern.test((e as Error).message) && (e as { userError?: boolean }).userError === true, `${what} (“${(e as Error).message}”)`);
    return;
  }
  throw new Failed(`${what}: it wasn't refused`);
}

const stamp = Date.now().toString(36);
const today = todayNY();
const SIG = `data:image/png;base64,${"A".repeat(200)}`;
const before = await prisma.setting.findUnique({ where: { key: "caseManagement" } });
// Through settings.ts, which keeps settings in memory: a write straight to the table isn't seen for a while.
const { setSetting } = await import("../src/services/settings.js");
const setSwitch = (on: boolean) => setSetting("caseManagement", String(on));
const actor = { id: null, name: "Caseload check" };

try {
  const siteA = await prisma.site.create({ data: { code: `cl-a-${stamp}`, name: `Ashgrove Hall ${stamp}`, siteType: "supportive" } });
  const siteB = await prisma.site.create({ data: { code: `cl-b-${stamp}`, name: `Brindle House ${stamp}`, siteType: "supportive" } });
  const shelter = await prisma.site.create({ data: { code: `cl-s-${stamp}`, name: `Corran Shelter ${stamp}`, siteType: "shelter" } });

  const person = (name: string, roleKey: string, sites: string[], extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${stamp}@example.org`, roleKey, status: "active", ...extra, sites: { create: sites.map((siteId) => ({ siteId, approved: true })) } },
    });
  const admin = await person("Ada Admin", "admin", []);
  const managerA = await person("Mona Manager", "site_manager", [siteA.id]);
  const cmA = await person("Casey Lead", "site_staff", [siteA.id], { clientInfoAccess: true });
  const staffA = await person("Sid Staff", "site_staff", [siteA.id]);
  const as = async (u: { id: string }) => (await currentUserById(u.id))!;

  // Residents: led by Casey (one has left and owes the exit assessment), by Mona, nobody, not moved in yet, at site B, at the shelter.
  const resident = (siteId: string, first: string, extra: Record<string, unknown> = {}) =>
    prisma.tenant.create({ data: { siteId, firstName: first, lastName: `Sample ${stamp}`, unit: "1A", moveInDate: day(addDays(today, -400)), ...extra } });
  const r1 = await resident(siteA.id, "Arden", { awaySince: day(addDays(today, -3)), awayReason: "Hospital" });
  const r2 = await resident(siteA.id, "Blair");
  const r3 = await resident(siteA.id, "Corin");
  const r4 = await resident(siteA.id, "Dell", { status: "archived", moveOutDate: day(addDays(today, -2)) });
  const r5 = await resident(siteA.id, "Emery", { movedIn: false });
  const r6 = await resident(siteB.id, "Fenn");
  const r7 = await resident(shelter.id, "Gale");
  const lead = (tenantId: string, caseLeadId: string) => prisma.tenantProfile.create({ data: { tenantId, caseLeadId } });
  await lead(r1.id, cmA.id);
  await lead(r4.id, cmA.id);
  await lead(r2.id, managerA.id);
  await lead(r6.id, cmA.id);
  const task = (t: { id: string; siteId: string }, key: string, label: string, due: string, status = "open") =>
    prisma.tenantTask.create({ data: { tenantId: t.id, siteId: t.siteId, key, label, dueOn: day(due), status } });
  await task(r1, "face_sheet_annual", "Annual Face Sheet", addDays(today, -5));
  await task(r1, "hmis_annual", "HMIS Annual Assessment", addDays(today, 20));
  await task(r1, "psychosocial_annual", "Annual Psychosocial", addDays(today, -40), "done");
  await task(r1, "initial_assessment", "Initial Assessment", addDays(today, -60), "cancelled"); // no longer owed: never shown
  // Done at site B, where Arden lived before (a move to another site leaves done items where they were done).
  const oldFaceSheet = await prisma.tenantTask.create({
    data: { tenantId: r1.id, siteId: siteB.id, key: "face_sheet", label: "Face Sheet", dueOn: day(addDays(today, -397)), status: "done", doneOn: day(addDays(today, -398)), doneByName: "Rowan Former" },
  });
  await task(r2, "face_sheet_annual", "Annual Face Sheet", addDays(today, 3));
  await task(r3, "face_sheet_annual", "Annual Face Sheet", addDays(today, 10));
  await task(r4, "hmis_project_exit", "HMIS Project Exit Assessment", addDays(today, 5));
  await task(r4, "face_sheet_annual", "Annual Face Sheet", addDays(today, -1)); // left: only the exit assessment counts
  await task(r6, "face_sheet_annual", "Annual Face Sheet", addDays(today, 1));

  // A Contact Form (the slug the caseload reads) with a note about Arden.
  const contactSlug = "contact-form";
  let contact = await prisma.builtForm.findUnique({ where: { slug: contactSlug } });
  if (!contact) {
    contact = await publishForm(
      (await createForm({ slug: contactSlug, doc: { format: "lcs-form", version: 1, title: "Contact Form", description: "", fields: [{ id: "who", type: "resident", label: "Tenant" }], settings: { requireSite: true } } }, actor)).id,
      actor
    );
  }
  await prisma.formEntry.create({
    data: { formId: contact.id, data: JSON.stringify({ who: { id: r1.id, name: "Arden" } }), siteId: siteA.id, tenantId: r1.id, occurredAt: new Date(Date.now() - 86_400_000), createdById: cmA.id, createdByName: cmA.name, formVersion: 1 },
  });

  // Applicants: one at each supportive site.
  await prisma.applicant.create({ data: { siteId: siteA.id, firstName: "Hollis", lastName: `Applicant ${stamp}`, stage: "eligible", stageDate: day(addDays(today, -4)) } });
  await prisma.applicant.create({ data: { siteId: siteB.id, firstName: "Ives", lastName: `Applicant ${stamp}`, stage: "referred", stageDate: day(today) } });

  // A form with a sign-off by the site's managers; Casey files one at site A.
  const signForm = await publishForm(
    (
      await createForm(
        {
          doc: {
            format: "lcs-form",
            version: 1,
            title: `Caseload check note ${stamp}`,
            description: "",
            fields: [
              { id: "who", type: "resident", label: "Tenant" },
              { id: "note", type: "textarea", label: "Note" },
              { id: "sup", type: "signature", label: "Supervisor signature", signOff: { by: [{ kind: "role", role: "site_manager" }] } },
            ],
            settings: { requireSite: true },
          },
        },
        actor
      )
    ).id,
    actor
  );
  const filed = await prisma.formEntry.create({
    data: { formId: signForm.id, data: JSON.stringify({ who: { id: r1.id, name: "Arden" }, note: "Visited." }), siteId: siteA.id, tenantId: r1.id, createdById: cmA.id, createdByName: cmA.name, formVersion: 1 },
  });
  await openSignOffs(signForm, JSON.parse(signForm.liveSchema!), filed);

  // ── The switch ──
  await setSwitch(false);
  await refuses(caseloadResidents(await as(cmA), {}), /turned off/, "with case management off, residents are refused");
  await refuses(caseloadSignOffs(await as(managerA)), /turned off/, "with case management off, the sign-off list is refused");
  await refuses(caseloadTenant(await as(cmA), { id: r1.id }), /turned off/, "with case management off, one resident is refused");
  await refuses(caseloadTimeline(await as(cmA), { id: r1.id }), /turned off/, "and so is their timeline");
  await setSwitch(true);
  await refuses(caseloadResidents(null, {}), /signed-in person/, "nobody signed in: refused");
  await refuses(caseloadTimeline(null, { id: r1.id }), /signed-in person/, "nobody signed in: no timeline");

  // ── Who ──
  await refuses(caseloadResidents(await as(staffA), {}), /client information or who manage/, "staff without client information can't read the caseload");
  await refuses(caseloadLeads(await as(staffA), {}), /client information or who manage/, "nor its case leads");

  const mine = await caseloadResidents(await as(cmA), { lead: "me" });
  const names = (r: { residents: { name: string }[] }) => r.residents.map((x) => x.name.split(" ")[0]).sort().join(",");
  check(names(mine) === "Arden,Dell", `Casey's own caseload is Arden and Dell (who left): ${names(mine)}`);
  check(mine.sites.length === 1 && mine.sites[0].id === siteA.id, "only Casey's own supportive site");
  const arden = mine.residents.find((x) => x.id === r1.id)!;
  check(arden.tasks.length === 2 && arden.tasks[0].key === "face_sheet_annual" && mine.taskForms.face_sheet_annual?.includes("face-sheet"), "Arden's open tasks, soonest first, with the form that does each (the done one left out)");
  check(
    Object.keys(arden.settled).sort().join(",") === "face_sheet,psychosocial_annual" &&
      arden.settled.face_sheet.status === "done" && arden.settled.face_sheet.on === addDays(today, -398) &&
      arden.settled.psychosocial_annual.on === addDays(today, -40),
    `Arden's settled items: the face sheet done at her old site (its day) and the psychosocial with no day (its due day), not the cancelled one: ${JSON.stringify(arden.settled)}`
  );
  check(arden.site === siteA.code, "a resident's site is its code");
  check(arden.away?.reason === "Hospital" && arden.living && arden.movedOutOn === null, "Arden is living there and away");
  check(arden.lastContact?.byName === cmA.name, "Arden's last contact is Casey's note");
  check(arden.caseLead?.id === cmA.id && arden.caseLead.name === cmA.name, "Arden's case lead is named");
  const dell = mine.residents.find((x) => x.id === r4.id)!;
  check(!dell.living && dell.movedOutOn === addDays(today, -2) && dell.tasks.length === 1 && dell.tasks[0].key === "hmis_project_exit", "Dell has left and owes only the exit assessment");

  const everyone = await caseloadResidents(await as(cmA), {});
  check(names(everyone) === "Arden,Blair,Corin,Dell", `everyone at Casey's site, without the one not moved in or other sites: ${names(everyone)}`);
  const blair = everyone.residents.find((x) => x.id === r2.id)!;
  check(blair.caseLead?.id === managerA.id && blair.lastContact === null, "Blair is Mona's, with no contact yet");
  check(everyone.residents.find((x) => x.id === r3.id)!.caseLead === null, "Corin has no case lead");
  const outside = await caseloadResidents(await as(cmA), { sites: [siteB.code] });
  check(outside.residents.length === 0 && outside.sites.length === 0, "asking for another site gives nothing");
  const byMona = await caseloadResidents(await as(managerA), { lead: managerA.id });
  check(names(byMona) === "Blair", "Mona's caseload, as Mona");
  const adminAll = await caseloadResidents(await as(admin), { sites: [siteA.code, siteB.code, shelter.code] });
  check(names(adminAll) === "Arden,Blair,Corin,Dell,Fenn" && adminAll.sites.length === 2, "an Admin sees both supportive sites, never the shelter");
  check(!adminAll.residents.some((x) => x.id === r5.id || x.id === r7.id), "nobody not moved in, nobody at the shelter");

  const leads = await caseloadLeads(await as(cmA), {});
  check(leads.length === 2 && leads.find((l) => l.id === cmA.id)?.me === true && leads.find((l) => l.id === cmA.id)?.residents === 1, "case leads at Casey's site: Casey (1 living there, marked me) and Mona");

  // ── Applicants ──
  const apps = await caseloadApplicants(await as(cmA), {});
  check(apps.items.length === 1 && apps.items[0].stage === "eligible" && apps.items[0].site.code === siteA.code && apps.items[0].daysInStage === 4, "Casey sees site A's applicant, 4 days eligible");
  const staffPerms = (await as(staffA)).permissions;
  if (!staffPerms.includes("roster.edit" as never)) await refuses(caseloadApplicants(await as(staffA), {}), /Applicants are for/, "staff who can't edit the roster can't read applicants");
  else check(true, "site staff can edit the roster, so they may read applicants (as on the Applicants page)");
  check((await caseloadApplicants(await as(admin), {})).items.length >= 2, "an Admin sees both sites' applicants");

  // ── Sign-offs ──
  const monaSigns = await caseloadSignOffs(await as(managerA));
  check(monaSigns.length === 1 && monaSigns[0].entryId === filed.id && monaSigns[0].resident?.id === r1.id && monaSigns[0].signOffs[0] === "Supervisor signature", "Mona is asked to sign Casey's note about Arden");
  check(monaSigns[0].link === `/f/${signForm.slug}/entries/${filed.id}`, "with the entry page to sign it on");
  check((await caseloadSignOffs(await as(cmA))).length === 0, "Casey filed it, so it isn't waiting on her");
  check((await caseloadSignOffs(await as(admin))).every((s) => s.entryId !== filed.id), "an Admin could sign it but isn't asked to, so it isn't on theirs");

  // ── Ticking items off by hand ──
  await refuses(caseloadSettleTask(await as(staffA), { tenantId: r1.id, key: "face_sheet_annual", dueOn: addDays(today, -5), status: "done" }), /edit the roster or client information/, "staff who edit neither the roster nor client information can't tick items off");
  await refuses(caseloadSettleTask(await as(cmA), { tenantId: r1.id, key: "face_sheet_annual", dueOn: addDays(today, -5), status: "skipped" }), /Say why/, "Not needed needs a reason");
  await refuses(caseloadSettleTask(await as(cmA), { tenantId: r1.id, key: "face_sheet_annual", dueOn: addDays(today, -5), status: "done", doneOn: addDays(today, 1) }), /future/, "done on can't be in the future");
  await refuses(caseloadSettleTask(await as(cmA), { tenantId: r6.id, key: "face_sheet_annual", dueOn: addDays(today, 1), status: "done" }), /isn't open any more/, "an item at another site can't be ticked off");
  const ticked = await caseloadSettleTask(await as(cmA), { tenantId: r1.id, key: "face_sheet_annual", dueOn: addDays(today, -5), status: "done", note: "Visited, all fine" });
  check(ticked.status === "done" && ticked.next?.key === "face_sheet_annual", `Casey ticks Arden's annual face sheet off and next year's is made (${ticked.next?.dueOn})`);
  const tickedRow = await prisma.tenantTask.findFirst({ where: { tenantId: r1.id, key: "face_sheet_annual", dueOn: day(addDays(today, -5)) } });
  check(tickedRow?.status === "done" && tickedRow.doneByName === cmA.name && tickedRow.note === "Visited, all fine", "the item is done, by Casey, with her note");
  check((await prisma.auditEvent.count({ where: { tenantId: r1.id, action: "tenant.task" } })) === 1, "and it's in the audit log");
  await refuses(caseloadSettleTask(await as(cmA), { tenantId: r1.id, key: "face_sheet_annual", dueOn: addDays(today, -5), status: "done" }), /isn't open any more/, "ticking the same item twice is refused");
  const skippedTask = await caseloadSettleTask(await as(managerA), { tenantId: r1.id, key: "hmis_annual", dueOn: addDays(today, 20), status: "skipped", note: "Done in PlanStreet" });
  check(skippedTask.status === "skipped", "Mona marks Arden's annual HMIS assessment not needed, with the reason");

  // ── Case leads ──
  await refuses(caseloadUnassigned(await as(cmA), {}), /Only site managers/, "a case manager doesn't get the list of residents without a case lead");
  const open = await caseloadUnassigned(await as(managerA), {});
  check(open.length === 1 && open[0].code === siteA.code && open[0].residents.some((r) => r.id === r3.id) && open[0].leads.some((l) => l.id === cmA.id), "Mona sees Corin without a case lead at her site, and who can lead there");
  const choices = await caseloadLeadChoices(await as(cmA), { site: siteA.code });
  check(choices.some((c) => c.id === cmA.id) && choices.some((c) => c.id === managerA.id), "who can lead at site A");
  await refuses(caseloadLeadChoices(await as(cmA), { site: siteB.code }), /your supportive sites/, "not at a site that isn't hers");
  await refuses(caseloadAssignLead(await as(staffA), { tenantIds: [r3.id], leadId: cmA.id }), /assigned by site managers/, "staff without client information can't assign case leads");
  const gave = await caseloadAssignLead(await as(managerA), { tenantIds: [r3.id, r6.id], leadId: cmA.id });
  check(gave.assigned.length === 1 && gave.assigned[0].tenantId === r3.id && gave.skipped.length === 1 && gave.skipped[0].tenantId === r6.id, "Mona makes Casey Corin's case lead; Fenn, at another site, is skipped");
  check((await prisma.tenantProfile.findUnique({ where: { tenantId: r3.id } }))?.caseLeadId === cmA.id, "Corin's client information names Casey");
  const again = await caseloadAssignLead(await as(managerA), { tenantIds: [r3.id], leadId: cmA.id });
  check(again.assigned.length === 0 && /already their case lead/.test(again.skipped[0]?.reason ?? ""), "the same lead again is skipped with the reason");
  const moved = await caseloadAssignLead(await as(cmA), { tenantIds: [r3.id], leadId: managerA.id });
  check(moved.assigned.length === 1, "Casey (client information) hands Corin to Mona");
  const cleared = await caseloadAssignLead(await as(managerA), { tenantIds: [r3.id], leadId: null });
  check(cleared.assigned.length === 1 && !(await prisma.tenantProfile.findUnique({ where: { tenantId: r3.id } }))?.caseLeadId, "and Mona clears it");
  check((await prisma.auditEvent.count({ where: { tenantId: r3.id, action: "tenant.profile_updated" } })) === 3, "each change is in the audit log");

  // ── Where case management starts ──
  const hadBoard = await prisma.builtForm.findUnique({ where: { slug: BOARD_SLUG }, select: { status: true } });
  check((await caseManagementHome()) === (hadBoard?.status === "published" ? "/apps/case-management" : "/caseload"), `the Case Management item goes to ${await caseManagementHome()}`);
  check((await caseManagementLink({ lead: "me" }, "/roster/checklist?mine=1")) === (hadBoard?.status === "published" ? "/apps/case-management?lead=me" : "/roster/checklist?mine=1"), "and the reminders link there too");

  // A form whose "Who sees entries" is everyone's at their own sites: one entry at each site, one with no site.
  const { setEntryAccess } = await import("../src/services/staffGroups.js");
  const plans = await publishForm(
    (await createForm({ doc: { format: "lcs-form", version: 1, title: `Caseload check plan ${stamp}`, description: "", fields: [{ id: "who", type: "resident", label: "Tenant" }], settings: { requireSite: false } } }, actor)).id,
    actor
  );
  await setEntryAccess(plans.id, { mode: "site", seeAll: { groupIds: [], titles: [], userIds: [], roles: [] }, notified: true }, "Caseload check");
  const planEntry = (siteId: string | null) =>
    prisma.formEntry.create({ data: { formId: plans.id, formVersion: 1, data: JSON.stringify({ who: { id: r1.id } }), siteId, tenantId: r1.id, createdById: managerA.id, createdByName: managerA.name } });
  await planEntry(siteA.id);
  await planEntry(siteB.id);
  const siteless = await planEntry(null);

  // ── One resident: their whole checklist ──
  const shape = (list: { key: string; status: string }[]) => list.map((k) => `${k.key}:${k.status}`).join(",");
  await refuses(caseloadTenant(await as(staffA), { id: r1.id }), /client information or who manage/, "staff without client information can't read one resident either");
  const ardenFull = await caseloadTenant(await as(cmA), { id: r1.id });
  check(ardenFull, "Casey reads Arden on her own");
  const { checklist: ardenList, ...ardenAlone } = ardenFull;
  const ardenNow = (await caseloadResidents(await as(cmA), {})).residents.find((x) => x.id === r1.id);
  check(JSON.stringify(ardenAlone) === JSON.stringify(ardenNow), "tenant() gives Arden exactly as residents() does");
  check(
    ardenNow?.settled.face_sheet_annual?.status === "done" && ardenNow.settled.face_sheet_annual.on === today && ardenNow.settled.hmis_annual?.status === "skipped",
    `residents() has what was just ticked off by hand, done and not needed: ${JSON.stringify(ardenNow?.settled)}`
  );
  // Ticking each off (done or not needed) made next year's.
  check(
    shape(ardenList) === "face_sheet:done,psychosocial_annual:done,face_sheet_annual:done,hmis_annual:skipped,face_sheet_annual:open,hmis_annual:open",
    `with every checklist item by due date, the one done at her old site too, never the cancelled one: ${shape(ardenList)}`
  );
  check(shape(ardenFull.tasks.map((k) => ({ ...k, status: "open" }))) === "face_sheet_annual:open,hmis_annual:open", "and her open ones are her tasks, as in residents()");
  const byHand = ardenList.find((k) => k.key === "face_sheet_annual" && k.status === "done")!;
  check(
    byHand.doneOn === today && byHand.doneByName === cmA.name && byHand.note === "Visited, all fine" && byHand.entryRef === null && byHand.forms.includes("face-sheet"),
    "the item Casey ticked off by hand: when, by whom, her note, no entry, and the form that does it"
  );
  const notNeeded = ardenList.find((k) => k.status === "skipped")!;
  check(notNeeded.doneByName === managerA.name && notNeeded.note === "Done in PlanStreet", "the one Mona marked not needed, with her reason");
  check((await caseloadTenant(await as(managerA), { id: r1.id }))?.id === r1.id, "Mona manages the roster, so she reads Arden too");
  const dellFull = await caseloadTenant(await as(cmA), { id: r4.id });
  check(dellFull && !dellFull.living && dellFull.movedOutOn === addDays(today, -2) && shape(dellFull.checklist) === "hmis_project_exit:open" && dellFull.tasks.length === 1, "Dell has left: he owes only the exit assessment, not the annual face sheet from before");
  const emeryFull = await caseloadTenant(await as(cmA), { id: r5.id });
  check(emeryFull && !emeryFull.living && emeryFull.movedInOn === null && emeryFull.checklist.length === 0, "Emery hasn't moved in: nothing on his checklist yet");
  const ref = `entry-${stamp}`;
  check((await completeForForm({ tenantId: r3.id, formSlug: "face-sheet", entryId: ref, at: new Date(), byName: cmA.name }))?.entryRef === ref, "filing a Face Sheet about Corin ticks his annual one off");
  const corinList = (await caseloadTenant(await as(cmA), { id: r3.id }))?.checklist ?? [];
  check(shape(corinList) === "face_sheet_annual:done,face_sheet_annual:open" && corinList[0].entryRef === ref, "tenant() names the entry that did it, and next year's is open");
  check((await caseloadTenant(await as(cmA), { id: r6.id })) === null, "a resident at a site that isn't Casey's: null");
  check((await caseloadTenant(await as(admin), { id: r6.id }))?.site === siteB.code, "an Admin reads Fenn at site B");
  check((await caseloadTenant(await as(admin), { id: r7.id })) === null, "nobody at the shelter: only supportive sites have a caseload");
  check((await caseloadTenant(await as(cmA), { id: `none-${stamp}` })) === null && (await caseloadTenant(await as(cmA), {})) === null, "no such resident: null");

  // ── One resident: their timeline ──
  // A form signed in order: the Program Director, then the Vice President. Casey files one about Arden.
  const chainForm = await publishForm(
    (
      await createForm(
        {
          doc: {
            format: "lcs-form",
            version: 1,
            title: `Caseload check plan review ${stamp}`,
            description: "",
            fields: [
              { id: "who", type: "resident", label: "Tenant" },
              { id: "pd", type: "signature", label: "Program Director signature", signOff: { by: [{ kind: "role", role: "site_manager" }] } },
              { id: "vp", type: "signature", label: "Vice President signature", signOff: { by: [{ kind: "role", role: "admin", siteOnly: false }], after: "pd" } },
            ],
            settings: { requireSite: true },
          },
        },
        actor
      )
    ).id,
    actor
  );
  const chainDoc = JSON.parse(chainForm.liveSchema!);
  const review = await prisma.formEntry.create({
    data: { formId: chainForm.id, data: JSON.stringify({ who: { id: r1.id, name: "Arden" } }), siteId: siteA.id, tenantId: r1.id, createdById: cmA.id, createdByName: cmA.name, formVersion: 1 },
  });
  await openSignOffs(chainForm, chainDoc, review);

  await refuses(caseloadTimeline(await as(staffA), { id: r1.id }), /client information/, "staff without client information can't read a timeline");
  await refuses(caseloadTimeline(await as(managerA), { id: r1.id }), /client information/, "nor can Mona: she manages the roster but has no client information, as on the roster page");
  type Page = NonNullable<Awaited<ReturnType<typeof caseloadTimeline>>>;
  const entryOn = (page: Page, id: string) => page.items.find((i) => i.entry?.id === id)?.entry;
  const tl = await caseloadTimeline(await as(cmA), { id: r1.id, limit: 100 });
  check(tl && tl.next === null && tl.items.length > 0, `Casey reads Arden's timeline, one page (${tl?.items.length} items)`);
  check(tl.items.every((i, n) => n === 0 || tl.items[n - 1].at >= i.at), "newest first");
  const note = entryOn(tl, filed.id);
  check(note?.signOff?.status === "waiting" && JSON.stringify(note.signOff.open) === '["Supervisor signature"]' && note.link === `/f/${signForm.slug}/entries/${filed.id}`, "her note waits for the supervisor's signature, and says so");
  check(JSON.stringify(entryOn(tl, review.id)?.signOff?.open) === '["Program Director signature"]', "the plan review waits for the Program Director; the Vice President's isn't open yet");
  check(tl.items.filter((i) => i.entry?.form.id === plans.id).length === 1, "only the plan at her own site (the form's Who sees entries)");
  check(tl.items.some((i) => i.key === `task:${oldFaceSheet.id}` && i.kind === "task_done") && tl.items.some((i) => i.kind === "task_skipped"), "checklist items done (at her old site too) and not needed");
  const signedPd = await signEntry(chainForm, chainDoc, await prisma.formEntry.findUniqueOrThrow({ where: { id: review.id } }), await as(managerA), { field: "pd", signature: SIG });
  const afterPd = entryOn((await caseloadTimeline(await as(cmA), { id: r1.id, limit: 100 }))!, review.id);
  check(afterPd?.signOff?.status === "waiting" && afterPd.signOff.signed.join() === managerA.name && JSON.stringify(afterPd.signOff.open) === '["Vice President signature"]', "once Mona signs, the Vice President's is the one open");
  await signEntry(chainForm, chainDoc, signedPd, await as(admin), { field: "vp", signature: SIG });
  const afterVp = entryOn((await caseloadTimeline(await as(cmA), { id: r1.id, limit: 100 }))!, review.id);
  check(afterVp?.signOff?.status === "done" && afterVp.signOff.open.length === 0 && afterVp.signOff.signed.length === 2, "signed off: nothing open");
  check((await caseloadTimeline(await as(admin), { id: r1.id, limit: 100 }))?.items.filter((i) => i.entry?.form.id === plans.id).length === 3, "an Admin sees all three plans");
  const keys: string[] = [];
  let before: string | null = null;
  for (let n = 0; n < 40; n++) {
    const page: Page | null = await caseloadTimeline(await as(cmA), { id: r1.id, limit: 2, before });
    check(page && page.items.length <= 2, `page ${n + 1}`);
    keys.push(...page.items.map((i) => i.key));
    before = page.next;
    if (!before) break;
  }
  const whole = (await caseloadTimeline(await as(cmA), { id: r1.id, limit: 100 }))!;
  check(keys.length === whole.items.length && new Set(keys).size === keys.length && whole.items.every((i) => keys.includes(i.key)), `two at a time, every item once (${keys.length})`);
  await refuses(caseloadTimeline(await as(cmA), { id: r1.id, before: "not-a-page" }), /page link/, "a page link that isn't one: a plain refusal");
  check((await caseloadTimeline(await as(cmA), { id: r6.id })) === null && (await caseloadTimeline(await as(cmA), { id: r7.id })) === null, "residents at sites that aren't Casey's: null");
  const shelterTl = await caseloadTimeline(await as(admin), { id: r7.id });
  check(shelterTl !== null && Array.isArray(shelterTl.items), "the timeline is for any kind of site, like the roster page (Gale at the shelter)");

  // ── Through a code form's server code ──
  const files = starterProject(`Caseload check ${stamp}`);
  const manifest = JSON.parse(files["form.json"]);
  manifest.reads = [plans.slug];
  // A share link may run dash, so a guest reaches ctx.caseload itself (and is refused there).
  manifest.shareLink = { page: "record", actions: ["dash"] };
  files["form.json"] = JSON.stringify(manifest, null, 2);
  files["server/index.ts"] = `import { defineServer } from "@lcs/server";
export default defineServer({
  actions: {
    board(args, ctx) {
      const r = ctx.caseload.residents({ lead: args && args.lead });
      return { n: r.residents.length, names: r.residents.map((x) => x.name), leads: ctx.caseload.leads().length, applicants: ctx.caseload.applicants().items.length, signOffs: ctx.caseload.signOffs().length };
    },
    tick(args, ctx) {
      return ctx.caseload.settleTask(args);
    },
    dash(args, ctx) {
      if (args.what === "timeline") {
        const page = ctx.caseload.timeline(args.id, { limit: args.limit });
        return page && { n: page.items.length, next: page.next, open: page.items.filter((i) => i.entry && i.entry.signOff && i.entry.signOff.status === "waiting").map((i) => i.entry.signOff.open) };
      }
      const t = ctx.caseload.tenant(args.id);
      return t && { name: t.name, checklist: t.checklist.map((k) => k.key + ":" + k.status).join(","), tasks: t.tasks.length };
    },
    plans(_args, ctx) {
      const f = ctx.db.form(${JSON.stringify(plans.slug)});
      return { n: f.entries.find({}).length, siteless: f.entries.get(${JSON.stringify(siteless.id)}) !== null };
    },
  },
});
`;
  const code = await publishProject((await createProject({ title: `Caseload check ${stamp}`, files }, actor)).id, actor);
  const app = await loadApp(code, false);
  const viaCode = await runAction(app, await as(cmA), "board", { lead: "me" });
  check(viaCode.ok && (viaCode.value as { n: number }).n === 2 && (viaCode.value as { leads: number }).leads === 2 && (viaCode.value as { applicants: number }).applicants === 1, `a code form reads Casey's caseload in the sandbox: ${JSON.stringify(viaCode.ok ? viaCode.value : viaCode.error)}`);
  const viaMona = await runAction(app, await as(managerA), "board", {});
  check(viaMona.ok && (viaMona.value as { signOffs: number }).signOffs === 1, "and Mona's sign-offs");
  const viaStaff = await runAction(app, await as(staffA), "board", {});
  check(!viaStaff.ok && viaStaff.userError === true && /client information/.test(viaStaff.error ?? ""), "staff without client information get a plain refusal, not a crash");
  const casePlans = await runAction(app, await as(cmA), "plans", {});
  check(casePlans.ok && (casePlans.value as { n: number }).n === 1 && (casePlans.value as { siteless: boolean }).siteless === false, `Casey reads another form's entries at her own site only, not the site-less one: ${JSON.stringify(casePlans.ok ? casePlans.value : casePlans.error)}`);
  const adminPlans = await runAction(app, await as(admin), "plans", {});
  check(adminPlans.ok && (adminPlans.value as { n: number }).n === 3 && (adminPlans.value as { siteless: boolean }).siteless === true, "an Admin reads all three");
  const staffPlans = await runAction(app, await as(staffA), "plans", {});
  check(staffPlans.ok && (staffPlans.value as { n: number }).n === 1, "site staff see their site's entries there too (the form's setting), so the form may read them for them");
  const viaTick = await runAction(app, await as(cmA), "tick", { tenantId: r2.id, key: "face_sheet_annual", dueOn: addDays(today, 3), status: "done" });
  check(viaTick.ok && (viaTick.value as { status: string }).status === "done", "a code form ticks an item off in the sandbox");
  const draftApp = await loadApp(code, true);
  const viaDraft = await runAction(draftApp, await as(cmA), "tick", { tenantId: r6.id, key: "face_sheet_annual", dueOn: addDays(today, 1), status: "done" });
  check(!viaDraft.ok && /draft/.test(viaDraft.error ?? ""), "but never from the draft");
  const guest = await runAction(app, guestFor((await as(cmA))!), "board", {}).catch((e: Error) => ({ ok: false, error: e.message }) as const);
  check(!guest.ok, `a share-link guest can't read it: ${"error" in guest ? guest.error : ""}`);
  const viaDash = await runAction(app, await as(cmA), "dash", { id: r1.id });
  check(viaDash.ok && (viaDash.value as { checklist: string }).checklist === shape(ardenList) && (viaDash.value as { tasks: number }).tasks === ardenFull.tasks.length, `a code form reads Arden's whole checklist in the sandbox: ${JSON.stringify(viaDash.ok ? viaDash.value : viaDash.error)}`);
  const viaPage = await runAction(app, await as(cmA), "dash", { id: r1.id, what: "timeline", limit: 3 });
  check(viaPage.ok && (viaPage.value as { n: number }).n === 3 && typeof (viaPage.value as { next: unknown }).next === "string", `and a page of her timeline: ${JSON.stringify(viaPage.ok ? viaPage.value : viaPage.error)}`);
  const viaWhole = await runAction(app, await as(cmA), "dash", { id: r1.id, what: "timeline", limit: 100 });
  check(
    viaWhole.ok && (viaWhole.value as { next: unknown }).next === null && JSON.stringify((viaWhole.value as { open: string[][] }).open) === '[["Supervisor signature"]]',
    `all of it, with what's open to sign on the one entry still waiting: ${JSON.stringify(viaWhole.ok ? (viaWhole.value as { open: unknown }).open : viaWhole.error)}`
  );
  const monaPage = await runAction(app, await as(managerA), "dash", { id: r1.id, what: "timeline" });
  check(!monaPage.ok && monaPage.userError === true && /client information/.test(monaPage.error ?? ""), "Mona gets a plain refusal for the timeline, not a crash");
  const nobody = await runAction(app, await as(cmA), "dash", { id: r6.id });
  check(nobody.ok && nobody.value === null, "a resident at another site comes back null");
  const guestTenant = await runAction(app, guestFor((await as(cmA))!), "dash", { id: r1.id });
  check(!guestTenant.ok && /caseload\.tenant isn't open to someone filling the form in through a share link/.test(guestTenant.error ?? ""), "a share-link guest can't read one resident, even from an action the link may run");
  const guestPage = await runAction(app, guestFor((await as(cmA))!), "dash", { id: r1.id, what: "timeline" });
  check(!guestPage.ok && /caseload\.timeline isn't open/.test(guestPage.error ?? ""), "nor a timeline");
  await setSwitch(false);
  const off = await runAction(app, await as(cmA), "board", {});
  check(!off.ok && /turned off/.test(off.error ?? ""), "and with case management off, the form is told so");

  console.log(`\nAll ${passed} checks passed.`);
} catch (e) {
  console.error(e instanceof Failed ? `\n✗ ${e.message}` : e);
  process.exitCode = 1;
} finally {
  if (before) await prisma.setting.update({ where: { key: "caseManagement" }, data: { value: before.value } });
  else await prisma.setting.deleteMany({ where: { key: "caseManagement" } });
  await prisma.$disconnect();
}
