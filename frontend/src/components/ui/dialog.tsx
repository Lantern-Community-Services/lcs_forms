import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { forwardRef } from "react";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export const DialogContent = forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { hideClose?: boolean }
>(({ className, children, hideClose, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="glass-scrim sheet-overlay fixed inset-0 z-50" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "sheet-panel fixed left-1/2 top-1/2 z-50 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2",
        // Never taller than the screen: the body scrolls, the header and footer stay put.
        "flex max-h-[calc(100dvh-2rem)] flex-col",
        "glass-sheet rounded-sheet p-0 focus:outline-none",
        className
      )}
      {...props}
    >
      {children}
      {!hideClose && (
        <DialogPrimitive.Close aria-label={t("Close")} className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-input bg-ink/[0.05] text-muted hover:bg-ink/10 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy touch:h-11 touch:w-11">
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = "DialogContent";

export function DialogHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="shrink-0 border-b border-hairline px-5 py-4 pr-12 md:px-6 md:pr-12">
      <DialogPrimitive.Title className="text-title-sm font-heading font-extrabold text-ink">{title}</DialogPrimitive.Title>
      {subtitle && <DialogPrimitive.Description className="mt-0.5 text-label text-muted">{subtitle}</DialogPrimitive.Description>}
    </div>
  );
}

export function DialogBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-5 md:px-6", className)}>{children}</div>;
}

export function DialogFooter({ children }: { children: React.ReactNode }) {
  return <div className="flex shrink-0 items-center justify-end gap-2 border-t border-hairline px-5 py-3.5 md:px-6">{children}</div>;
}
