import { useQueryClient } from "@tanstack/react-query";
import { rosterApi } from "@/lib/queries";
import { useToast } from "@/components/ui/toast";
import type { Tenant } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { t } from "@/lib/i18n";

/**
 * Remove / keep / restore with the toasts that go with them, shared by the
 * review queue, the roster and a resident's page so all three behave the same.
 * Every removal toast carries Undo.
 */
export function useRosterActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ["roster"] });

  async function restore(tenant: Tenant, quiet = false) {
    try {
      const back = await rosterApi.restore(tenant.id);
      // Case management: their unit wasn't theirs to go back to (taken, or an older
      // removal), so they're back without one.
      const noUnit = back?.movedIn === false && Boolean(tenant.unit || tenant.unitId);
      if (!quiet)
        toast(
          noUnit
            ? t("{name} is back on the roster, not moved in. Move them in to give them a unit.", { name: tenant.displayName })
            : t("{name} is back on the roster.", { name: tenant.displayName })
        );
    } catch (e) {
      toast(errorMessage(e, t("Could not restore.")), "error");
    } finally {
      await refresh();
    }
  }

  /** `onUndo` replaces the toast's default Undo (a plain restore) — the Review screen uses its own. */
  async function remove(tenant: Tenant, reason: string, note?: string, opts: { onUndo?: () => void } = {}): Promise<boolean> {
    try {
      await rosterApi.archive(tenant.id, { reason, note: note || undefined });
      toast(t("Removed {name}.", { name: tenant.displayName }), "success", {
        action: { label: t("Undo"), onClick: opts.onUndo ?? (() => void restore(tenant, false)) },
      });
      return true;
    } catch (e) {
      toast(errorMessage(e, t("Could not remove.")), "error");
      return false;
    } finally {
      await refresh();
    }
  }

  async function keep(tenant: Tenant, opts: { onUndo?: () => void } = {}): Promise<boolean> {
    try {
      await rosterApi.keep(tenant.id);
      toast(t("Kept {name}.", { name: tenant.displayName }), "info", opts.onUndo ? { action: { label: t("Undo"), onClick: opts.onUndo }, duration: 5000 } : {});
      return true;
    } catch (e) {
      toast(errorMessage(e, t("Could not update.")), "error");
      return false;
    } finally {
      await refresh();
    }
  }

  async function sendToReview(tenant: Tenant): Promise<boolean> {
    try {
      await rosterApi.sendToReview(tenant.id);
      toast(t("{name} is waiting in Review.", { name: tenant.displayName }), "info");
      return true;
    } catch (e) {
      toast(errorMessage(e, t("Could not send to review.")), "error");
      return false;
    } finally {
      await refresh();
    }
  }

  return { remove, keep, restore, sendToReview };
}
