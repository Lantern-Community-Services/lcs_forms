import type { Prisma } from "@prisma/client";
import { reloadAccess } from "./staffGroups.js";
import { leaveOutlook } from "./outlookSync.js";

/**
 * Someone becomes a Board Viewer: everything their earlier role was given is
 * taken off them. None of it would open anything while they have the role
 * (permissions.ts permissionsFor, staffGroups.ts canSeeFormKey, middleware.ts
 * currentUserById), but left behind it would come back with the next role
 * change, and an older version of the site doesn't know the role at all and
 * would read them as Site Staff at whatever sites they still had.
 *
 * Says what was taken off, for the audit log. Not undone by changing the role back.
 */
export async function takeEverythingOff(tx: Prisma.TransactionClient, userId: string): Promise<string[]> {
  const had = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { calendarEditor: true, rosterEditor: true, clientInfoAccess: true, sensitiveInfoAccess: true, viewAsEnabled: true },
  });
  await tx.user.update({
    where: { id: userId },
    data: { calendarEditor: false, rosterEditor: false, clientInfoAccess: false, sensitiveInfoAccess: false, viewAsEnabled: false },
  });
  const sites = await tx.userSite.deleteMany({ where: { userId } });
  const forms = await tx.personForm.deleteMany({ where: { userId } });
  const groups = await tx.staffGroupMember.deleteMany({ where: { userId } });
  await tx.oAuthCode.deleteMany({ where: { userId } });
  const claude = await tx.oAuthGrant.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  // Waiting to be emailed: only what's about their own account still goes.
  await tx.notification.updateMany({
    where: { userId, emailStatus: { in: ["pending", "digest"] }, type: { not: "account" } },
    data: { emailStatus: "skipped", emailError: "They only see the Reports page now." },
  });
  const n = (count: number, one: string, many = `${one}s`) => (count ? `${count} ${count === 1 ? one : many}` : null);
  return [
    n(sites.count, "site"),
    had.calendarEditor ? "calendar editing" : null,
    had.rosterEditor ? "roster management" : null,
    had.clientInfoAccess ? "client information" : null,
    had.sensitiveInfoAccess ? "sensitive client information" : null,
    had.viewAsEnabled ? "View as" : null,
    n(forms.count, "form of their own", "forms of their own"),
    n(groups.count, "staff group change"),
    n(claude.count, "Claude connection"),
  ].filter((x): x is string => x !== null);
}

/** After the change is saved: what's kept in memory, and the calendar in their Outlook. Then call markUpcomingDirty. */
export async function afterTakingOff(userId: string) {
  await reloadAccess();
  await leaveOutlook(userId);
}
