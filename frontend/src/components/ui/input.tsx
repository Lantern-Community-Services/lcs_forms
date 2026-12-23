import { forwardRef, useRef, useState, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { DateField, DateTimeField, TimeField } from "./date-field";
import { FIELD_CLASS as FIELD, later, splitBoxClasses } from "./field-parts";
import { NumberField } from "./number-field";
import { SuggestField } from "./suggest-field";

// Text-like boxes a <datalist> can suggest for.
const SUGGESTS = new Set([undefined, "text", "search", "email", "tel", "url"]);

/**
 * A text box. The browser's own pop-ups are swapped for the site's, with the same value and
 * onChange: `type="date"`, `"time"` and `"datetime-local"` get its calendar and list of times
 * (date-field.tsx); `type="number"` its up/down arrows and keypad (number-field.tsx); and a box with
 * `list` (a <datalist> on the page) its list of suggestions (suggest-field.tsx). `type="search"`
 * shows no clear button (index.css hides the browser's); a search box is SearchInput below. Hot
 * Foods' resident search used to be an `Input type="search"` that drew its own ×, so this adds none.
 */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => {
  if (props.type === "date") return <DateField ref={ref} className={className} {...props} />;
  if (props.type === "time") return <TimeField ref={ref} className={className} {...props} />;
  if (props.type === "datetime-local") return <DateTimeField ref={ref} className={className} {...props} />;
  if (props.type === "number") return <NumberField ref={ref} className={className} {...props} />;
  if (props.list && SUGGESTS.has(props.type)) return <SuggestField ref={ref} className={className} {...props} />;
  return <input ref={ref} data-ui="field" className={cn(FIELD, className)} {...props} />;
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
 * A list's search box: magnifier inside, the site's clear button once there's text, the phone
 * keyboard's key reading "Search", and thumb height on a phone. `wrapperClassName` places the box
 * in its row; sizing in `className` (w-, flex-, margins) goes there too, the rest to the input.
 *
 * The clear button replaces the browser's, which index.css hides (Chrome's is a small blue ×,
 * Safari's a grey disc, Firefox has none). It and Escape empty the box through its own onChange
 * (e.target.value is ""), so a controlled box needs nothing extra. Escape is left alone when the
 * page's own onKeyDown already used it (preventDefault), as the roster's suggestion list does to
 * close itself first.
 */
export const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { wrapperClassName?: string }>(
  ({ className, wrapperClassName, onChange, onKeyDown, ...props }, ref) => {
    const box = useRef<HTMLInputElement | null>(null);
    const controlled = props.value != null;
    const [typed, setTyped] = useState(() => String(props.defaultValue ?? "") !== "");
    const filled = controlled ? String(props.value) !== "" : typed;
    const canClear = filled && !props.disabled && !props.readOnly;
    // Back to the box after clearing when it had the focus, or with a mouse; a tap on a phone
    // with the keyboard down just clears, rather than bringing the keyboard up.
    const refocus = useRef(false);
    // Sizing meant for the box goes on the wrapper the icons are pinned to (field-parts.ts).
    const [outer, inner] = splitBoxClasses(className);

    const clear = () => {
      const el = box.current;
      if (!el) return;
      if (!controlled) setTyped(false);
      // A fresh input event, so the page's onChange sees "" as if it were typed.
      later(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        if (refocus.current) el.focus();
      });
    };

    return (
      <div className={cn("relative", outer, wrapperClassName)}>
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          ref={(el) => {
            box.current = el;
            if (typeof ref === "function") ref(el);
            else if (ref) ref.current = el;
          }}
          data-ui="field"
          enterKeyHint="search"
          {...props}
          type="search"
          className={cn(FIELD, "min-h-[44px] pl-9 pr-9 md:min-h-9 touch:min-h-11 touch:pr-11", inner)}
          onChange={(e) => {
            if (!controlled) setTyped(e.target.value !== "");
            onChange?.(e);
          }}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            if (e.key !== "Escape" || e.defaultPrevented || !canClear) return;
            // Also stops the browser's own Escape-to-clear, so the box empties once.
            e.preventDefault();
            refocus.current = true;
            clear();
          }}
        />
        {canClear && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("Clear search")}
            aria-controls={props.id}
            // Keeps the focus (and a phone's keyboard) where it is.
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              refocus.current = e.pointerType === "mouse" || document.activeElement === box.current;
            }}
            onClick={(e) => {
              // A click with no pointer (a screen reader's) goes back to the box too.
              if (e.detail === 0) refocus.current = true;
              clear();
            }}
            className="group absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-input touch:w-11"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted/15 text-muted transition-colors group-hover:bg-muted/30 group-hover:text-ink">
              <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
            </span>
          </button>
        )}
      </div>
    );
  }
);
SearchInput.displayName = "SearchInput";
