import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-input font-body font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy disabled:opacity-45 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        // The faint inset edge (a darker shade of the fill) keeps the button's
        // shape visible when a custom theme's colour is close to the page.
        primary: "ui-btn-primary bg-navy text-navy-fg ring-1 ring-inset ring-navy-700/30 hover:bg-navy-600 active:bg-navy-700",
        // A visible edge (strongline, not the hairline dividers) so it reads as a button on white.
        secondary: "ui-btn-secondary border border-strongline bg-surface text-ink hover:bg-rowhover",
        ghost: "ui-btn-ghost text-accent hover:bg-subtle2",
        // Solid fills that hold white text at 4.5:1 or better, light and dark (index.css --st-*-fill).
        danger: "ui-btn-danger bg-status-redFill text-white hover:opacity-90",
        outlineDanger: "ui-btn-outlineDanger border border-status-redDot text-status-redText hover:bg-status-redBg",
        success: "ui-btn-success bg-status-greenFill text-white hover:opacity-90",
      },
      // On a phone or tablet (`touch:`) every size reaches a finger-sized target.
      size: {
        sm: "h-8 px-3 text-label touch:min-h-11",
        md: "h-9 px-4 text-body touch:min-h-11",
        lg: "h-11 px-5 text-body-lg touch:min-h-12",
        icon: "h-9 w-9 p-0 touch:min-h-11 touch:min-w-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

// A height the caller set for phones and iPads too (`min-h-14`, `touch:min-h-[60px]`, `tablet:min-h-16`).
// The size's own `touch:min-h-*` is a stronger selector than a plain class, so it would win and shrink a
// taller button back to 44/48px; when the caller sets one, the caller's height is the one that counts.
const OWN_TOUCH_HEIGHT = /(?:^|\s)(?:(?:touch|tablet|phone):)?!?min-h-/;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => {
    let base = buttonVariants({ variant, size });
    if (className && OWN_TOUCH_HEIGHT.test(className)) base = base.replace(/(?:^|\s)touch:min-h-1[12](?=\s|$)/, "");
    return <button ref={ref} className={cn(base, className)} {...props} />;
  }
);
Button.displayName = "Button";

export { buttonVariants };
