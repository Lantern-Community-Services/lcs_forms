import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { DateField, DateTimeField, TimeField } from "./date-field";

/**
 * A text box. `type="date"`, `"time"` and `"datetime-local"` get the site's own calendar and list of
 * times (date-field.tsx) instead of the browser's, with the same value and onChange.
 */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => {
  if (props.type === "date") return <DateField ref={ref} className={className} {...props} />;
  if (props.type === "time") return <TimeField ref={ref} className={className} {...props} />;
  if (props.type === "datetime-local") return <DateTimeField ref={ref} className={className} {...props} />;
  return (
    <input
      ref={ref}
      data-ui="field"
      className={cn(
        "w-full min-h-9 rounded-input border border-fieldline bg-surface px-3 py-1.5 text-body text-ink placeholder:text-muted touch:min-h-11",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
        "disabled:opacity-60 disabled:bg-subtle",
        className
      )}
      {...props}
    />
  );
});
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      data-ui="field"
      className={cn(
        "w-full min-h-[90px] rounded-input border border-fieldline bg-surface px-3 py-2 text-body text-ink placeholder:text-muted resize-y",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

/**
 * A list's search box: magnifier inside, the phone keyboard's key reading
 * "Search", and thumb height on a phone. `wrapperClassName` sizes the box in
 * its row; `className` reaches the input itself.
 */
export const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { wrapperClassName?: string }>(
  ({ className, wrapperClassName, ...props }, ref) => (
    <div className={cn("relative", wrapperClassName)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <Input ref={ref} type="search" enterKeyHint="search" className={cn("min-h-[44px] pl-9 md:min-h-9 touch:min-h-11", className)} {...props} />
    </div>
  )
);
SearchInput.displayName = "SearchInput";
