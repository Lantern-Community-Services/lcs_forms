import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { rosterApi } from "@/lib/queries";
import { cn, errorMessage } from "@/lib/utils";
import { numberFormat, t } from "@/lib/i18n";

/**
 * "Send everyone to review" for one site — a manager wants the whole roster
 * checked again. Everyone active goes into Review and stays there until
 * someone keeps or removes them. Shown on the Roster's Review tab, with one site picked:
 * above the deck on a phone, in the page header beside the site picker on anything wider.
 */
export function SendSiteToReview({
  site, onRoster, className,
}: {
  site: { code: string; name: string };
  onRoster: number;
  /** Classes for the wrapper, which says where the button sits. */
  className?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      const r = await rosterApi.sendSiteToReview(site.code);
      toast(
        r.sent === 0
          ? t("Everyone at {site} was already in Review.", { site: r.site.name })
          : r.sent === 1
            ? t("Sent 1 person at {site} to Review.", { site: r.site.name })
            : t("Sent {n} people at {site} to Review.", { n: numberFormat().format(r.sent), site: r.site.name }),
        "success"
      );
      setOpen(false);
    } catch (e) {
      toast(errorMessage(e, t("Could not send to review.")), "error");
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: ["roster"] });
    }
  }

  return (
    <>
      <div className={cn("mb-3 flex justify-end px-4 md:px-0", className)}>
        {/* 44px on an iPad as well, level with the site picker beside it. */}
        <Button variant="secondary" onClick={() => setOpen(true)} disabled={onRoster === 0} className="min-h-[44px] md:h-9 md:min-h-0 touch:min-h-11">
          <ListChecks className="h-4 w-4" /> {t("Send everyone to review")}
        </Button>
      </div>
      <ResponsiveDialog
        open={open}
        onOpenChange={(o) => !busy && setOpen(o)}
        title={t("Review everyone at {site}?", { site: site.name })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
              {t("Cancel")}
            </Button>
            <Button onClick={() => void confirm()} disabled={busy} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
              {busy ? t("Sending…") : t("Send {n} to review", { n: numberFormat().format(onRoster) })}
            </Button>
          </>
        }
      >
        <p className="text-label text-muted">
          {t("All {n} people on the {site} roster will show as Needs review. Each one stays there, even if they come up on a form, until someone confirms they're still here (Keep) or removes them.", { n: numberFormat().format(onRoster), site: site.name })}
        </p>
      </ResponsiveDialog>
    </>
  );
}
