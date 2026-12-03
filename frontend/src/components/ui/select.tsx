import { forwardRef, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options?: SelectOption[];
  placeholder?: string;
}

/**
 * Sizing meant for the box (`w-40`, `max-w-[460px]`, `flex-1`, `shrink-0`) goes on the wrapper the
 * chevron is pinned to. On the select itself it narrowed the box but not the wrapper, and the chevron
 * was left behind at the wrapper's far edge, outside the box. `w-auto` (as wide as its choices)
 * becomes `w-fit` on the wrapper.
 */
const BOX_CLASS = /^(?:[\w-]+:)*!?(?:w|min-w|max-w|flex|basis|grow|shrink|self|col-span|order)(?:-|$)/;
function splitBoxClasses(className?: string): [string, string] {
  const box: string[] = [];
  const rest: string[] = [];
  for (const t of (className ?? "").split(/\s+/)) {
    if (!t) continue;
    if (BOX_CLASS.test(t)) box.push(t.replace(/(^|:)(!?)w-auto$/, "$1$2w-fit"));
    else rest.push(t);
  }
  return [box.join(" "), rest.join(" ")];
}

/** Styled native select — accessible, good for GL/property/dept pickers. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, options, placeholder, children, ...props }, ref) => {
    const [box, rest] = splitBoxClasses(className);
    return (
    <div className={cn("relative", box)}>
      <select
        ref={ref}
        data-ui="field"
        className={cn(
          "w-full min-h-9 appearance-none rounded-input border border-fieldline bg-surface pl-3 pr-8 py-1.5 text-body text-ink touch:min-h-11",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
          "disabled:opacity-60 disabled:bg-subtle",
          rest
        )}
        {...props}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
    </div>
    );
  }
);
Select.displayName = "Select";
