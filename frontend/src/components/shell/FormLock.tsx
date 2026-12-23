import { EyeOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useDeviceKind } from "@/lib/device";
import { lockForm, useFormLock, type FormLock } from "@/lib/formLock";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

/** Whether this person's device is locked to a form right now (lib/formLock.ts). */
export function useLocked(): FormLock | null {
  const { user } = useAuth();
  return useFormLock(user?.id);
}

/** What the lock hides on this device: the sidebar on a computer, the dock on an iPad or phone. */
export function useChromeName() {
  return useDeviceKind() === "desktop" ? "nav bar" : "dock";
}

/** "Hide nav bar" / "Hide dock", on a form's own screen: the device shows only this form until it's shown again. */
export function LockFormButton({ base, title, className }: { base: string; title: string; className?: string }) {
  const { user } = useAuth();
  // The sentences name what's hidden: the nav bar on a computer, the dock on an iPad or phone.
  const desktop = useChromeName() === "nav bar";
  if (!user) return null;
  return (
    <button
      type="button"
      data-tour="form-lock"
      onClick={() => lockForm({ base, title, userId: user.id })}
      className={cn(
        "inline-flex min-h-[32px] items-center gap-1 text-label font-semibold text-accent dark:text-white md:text-label touch:min-h-11 touch:min-w-11 touch:justify-center",
        className
      )}
      title={desktop ? t("Hand this device to a resident: hides the nav bar so only this form stays open") : t("Hand this device to a resident: hides the dock so only this form stays open")}
      aria-label={desktop ? t("Hide nav bar: hand this device to a resident with only this form open") : t("Hide dock: hand this device to a resident with only this form open")}
    >
      <EyeOff className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{desktop ? t("Hide nav bar") : t("Hide dock")}</span>
    </button>
  );
}
