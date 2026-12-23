import { useState } from "react";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { MicrosoftLogo } from "@/components/MicrosoftLogo";
import { reconnectOutlook } from "@/lib/auth";
import { t } from "@/lib/i18n";

/**
 * Why their Microsoft account is being confirmed:
 *   saved / removing  they just saved "Add to my Outlook" (removing: nothing's left coming, None for me)
 *   missing           the app can't reach their Outlook (they signed out on a device, or Microsoft stopped honouring it)
 *   failed            they came back from Microsoft without confirming it
 *   other-account     they came back signed in to Microsoft as someone else
 */
export type ConfirmReason = "saved" | "removing" | "missing" | "failed" | "other-account";

/** Called while rendering, so the words are in the person's language. */
const SAID: Record<ConfirmReason, (email: string) => string> = {
  saved: () => t("Your choices are saved. Confirm your Microsoft account so Lantern Forms can update your Outlook calendar."),
  removing: () => t("Your choice is saved. Confirm your Microsoft account so Lantern Forms can take out what it added to your Outlook calendar."),
  missing: () =>
    t(
      "Lantern Forms can't reach your Outlook calendar right now (you signed out on a device, or Microsoft wants you to sign in again). Confirm your Microsoft account so it can update it again."
    ),
  failed: () => t("Your Microsoft account wasn't confirmed, so your Outlook calendar can't be updated yet. Confirm it to finish."),
  "other-account": (email) =>
    email
      ? t("That was a different Microsoft account. Confirm with your own ({email}) so your Outlook calendar can be updated.", { email })
      : t("That was a different Microsoft account. Confirm with your own so your Outlook calendar can be updated."),
};

/**
 * Confirming someone's Microsoft account for their own Outlook: its own popup, after every save of
 * "Add to my Outlook" (None for me too), and from the calendar's banner while the app can't reach
 * their Outlook. Adding to and clearing out their Outlook use their Microsoft sign-in, which signing
 * out (on any device) takes away; this gets a fresh one with no sign-out. Not optional: no close
 * button, and Escape or a tap outside doesn't close it. Its one button goes to Microsoft
 * (reconnectOutlook), with no screen there at all when the browser is signed in to Microsoft, and
 * back to this page, where the calendar says how it went.
 */
export function ConfirmMicrosoftDialog({ reason, email }: { reason: ConfirmReason | null; email: string }) {
  const [going, setGoing] = useState(false);
  const keepOpen = (e: Event) => e.preventDefault();
  return (
    <Dialog open={reason !== null} onOpenChange={() => {}}>
      <DialogContent
        hideClose
        aria-describedby={undefined}
        className="w-[min(460px,calc(100vw-2rem))]"
        onEscapeKeyDown={keepOpen}
        onPointerDownOutside={keepOpen}
        onInteractOutside={keepOpen}
      >
        <DialogHeader title={t("Confirm your Microsoft account")} />
        <DialogBody className="space-y-3">
          {reason && <p className="text-body text-ink">{SAID[reason](email)}</p>}
          <p className="text-label text-muted">{t("If you're already signed in to Microsoft on this device, it only takes a moment. You stay signed in to Lantern Forms.")}</p>
        </DialogBody>
        <DialogFooter>
          <Button
            onClick={() => {
              setGoing(true);
              reconnectOutlook();
            }}
            disabled={going}
            className="min-h-[48px] flex-1 md:min-h-0 md:flex-none"
          >
            <MicrosoftLogo /> {going ? t("Going to Microsoft…") : t("Continue with Microsoft")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
