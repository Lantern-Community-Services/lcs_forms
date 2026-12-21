import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Sheet, SheetBody, SheetContent, SheetHeader } from "./sheet";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options?: SelectOption[];
  placeholder?: string;
}

/**
 * Sizing meant for the box (`w-40`, `max-w-[460px]`, `flex-1`, `shrink-0`) goes on the wrapper the
 * chevron is pinned to. On the box itself it narrowed the box but not the wrapper, and the chevron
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

// ── The choices, read from `placeholder`, `options` and <option>/<optgroup> children ──────────

interface Choice {
  value: string;
  text: string;
  disabled: boolean;
  placeholder?: boolean;
}
interface Group {
  label: string | null;
  choices: Choice[];
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

/** <option>s and <optgroup>s in order; options outside a group go in an unlabelled one, as a native select shows them. */
function readChildren(children: ReactNode, groups: Group[], inGroup: Group | null) {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const p = child.props as { value?: unknown; children?: ReactNode; disabled?: boolean; label?: string };
    if (child.type === Fragment) return readChildren(p.children, groups, inGroup);
    if (child.type === "optgroup") {
      const g: Group = { label: p.label ?? "", choices: [] };
      groups.push(g);
      return readChildren(p.children, groups, g);
    }
    if (child.type !== "option") return;
    const text = textOf(p.children);
    // An <option> with no value attribute is worth its text, as in HTML.
    const choice = { value: p.value === undefined ? text : String(p.value), text, disabled: Boolean(p.disabled) };
    let target = inGroup;
    if (!target) {
      const last = groups[groups.length - 1];
      target = last && last.label === null ? last : { label: null, choices: [] };
      if (target !== last) groups.push(target);
    }
    target.choices.push(choice);
  });
}

function readChoices(placeholder: string | undefined, options: SelectOption[] | undefined, children: ReactNode): Group[] {
  const top: Group = { label: null, choices: [] };
  if (placeholder !== undefined) top.choices.push({ value: "", text: placeholder, disabled: false, placeholder: true });
  for (const o of options ?? []) top.choices.push({ value: o.value, text: o.label, disabled: Boolean(o.disabled) });
  const groups = [top];
  readChildren(children, groups, null);
  return groups.filter((g) => g.choices.length > 0);
}

/** A choice made outside React's own handlers, so its change event is a fresh one. */
const later = (fn: () => void) => (typeof queueMicrotask === "function" ? queueMicrotask(fn) : setTimeout(fn, 0));

const setNativeValue = (el: HTMLSelectElement, v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (set) set.call(el, v);
  else el.value = v;
};

/** The box's name in words, for the phone sheet's title. */
function nameOf(btn: HTMLButtonElement | null, ariaLabel?: string, labelledBy?: string): string {
  if (ariaLabel) return ariaLabel;
  if (labelledBy && typeof document !== "undefined") {
    const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    if (t) return t;
  }
  const label = btn?.labels?.[0]?.textContent?.replace(/\s*\*\s*$/, "").trim();
  return label || "Choose one";
}

/**
 * The site's dropdown: a box that looks like the other fields and opens a styled list of the
 * choices (a popover on a tablet or computer, the centred sheet on a phone) instead of the
 * browser's own list.
 *
 * Same props as a native <select> — `value`, `onChange(e)` with `e.target.value`, `options`,
 * `placeholder`, <option> and <optgroup> children, `disabled`, `id` for a <label htmlFor> — so
 * every screen and code form (through @lcs/ui) gets it without changes. A hidden native select
 * stays underneath: it holds the value for the ref, form data and the tours' "filled in?" check,
 * and a pick sets it and fires a real change event, so `onChange` gets what it always got.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    className,
    options,
    placeholder,
    children,
    value,
    defaultValue,
    onChange,
    name,
    required,
    form,
    disabled,
    autoComplete,
    multiple: _multiple,
    size: _size,
    ...rest
  },
  ref
) {
  const [box, look] = splitBoxClasses(className);
  const native = useRef<HTMLSelectElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [title, setTitle] = useState("");
  const [inner, setInner] = useState<string | undefined>(defaultValue != null ? String(defaultValue) : undefined);
  // A mouse opens it on press, like a native select; a finger on the tap (so a scroll that starts on it
  // doesn't). The click that ends a mouse press is skipped by its time: while the list is open the page
  // takes no pointer events, so that click may never reach the box, and a flag could go stale.
  const pressedAt = useRef(-Infinity);

  const groups = readChoices(placeholder, options, children);
  const all = groups.flatMap((g) => g.choices);
  const current = value != null ? String(value) : inner ?? all[0]?.value ?? "";
  // Like a native select, a value that isn't one of the choices shows the first choice.
  const chosen = all.find((c) => c.value === current) ?? all[0];

  const ariaLabel = rest["aria-label"];
  const labelledBy = rest["aria-labelledby"];
  const show = (next: boolean) => {
    if (next) {
      if (disabled) return;
      setSheet(typeof document !== "undefined" && document.documentElement.dataset.device === "phone");
      setTitle(nameOf(trigger.current, ariaLabel, labelledBy));
    }
    setOpen(next);
  };

  const pick = (v: string) => {
    setOpen(false);
    later(() => {
      const el = native.current;
      if (!el || el.value === v) return;
      setNativeValue(el, v);
      el.dispatchEvent(new Event("change", { bubbles: true }));
      if (value == null) setInner(v);
    });
  };

  /** Open on the current choice, scrolled to the middle of the list, so arrows and typing go on from it. */
  const focusChosen = (el: HTMLElement, scroller: HTMLElement) => {
    const item =
      el.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([data-disabled]):not(:disabled)') ??
      el.querySelector<HTMLElement>('[role="option"]:not([data-disabled]):not(:disabled)');
    if (!item) return;
    const sr = scroller.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    scroller.scrollTop += ir.top - sr.top - (sr.height - ir.height) / 2;
    item.focus({ preventScroll: true });
  };
  // The popover: Radix focuses the list itself as it opens; move on to the choice the frame after.
  const menuRef = useCallback((el: HTMLDivElement | null) => {
    list.current = el;
    if (el) requestAnimationFrame(() => el.isConnected && focusChosen(el, el));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sheetOpened = (e: Event) => {
    e.preventDefault();
    const el = list.current;
    if (el) focusChosen(el, el.closest<HTMLElement>(".overflow-y-auto") ?? el);
  };
  const backToBox = (e: Event) => {
    e.preventDefault();
    trigger.current?.focus({ preventScroll: true });
  };

  const { onPointerDown, onClick, ...buttonRest } = rest as ButtonHTMLAttributes<HTMLButtonElement>;

  const triggerEl = (
    <Menu.Trigger
      {...buttonRest}
      ref={trigger}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      data-ui="field"
      data-select-trigger=""
      disabled={disabled}
      onPointerDown={(e) => {
        onPointerDown?.(e);
        // Radix opens on any press; take that over (preventDefault skips its handler).
        e.preventDefault();
        if (disabled || e.button !== 0 || e.ctrlKey) return;
        if (e.pointerType === "mouse") {
          pressedAt.current = e.timeStamp;
          show(!open);
        }
      }}
      onClick={(e) => {
        onClick?.(e);
        // A mouse press already opened it; a tap, a <label> click or .click() opens it here.
        if (e.timeStamp - pressedAt.current < 1000) return;
        show(!open);
      }}
      className={cn(
        "flex w-full min-h-9 items-center rounded-input border border-fieldline bg-surface pl-3 pr-8 py-1.5 text-left text-body text-ink touch:min-h-11",
        "enabled:hover:bg-rowhover focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
        "aria-expanded:border-navy",
        "disabled:cursor-not-allowed disabled:opacity-60 disabled:bg-subtle",
        look
      )}
    >
      {/* Every choice sits, invisible, in the same cell as the shown one, so a box sized to its
          content (w-auto) is as wide as its longest choice, like a native select, and doesn't jump
          when the choice changes. A box given a width just truncates. */}
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]">
        <span className={cn("truncate [grid-area:1/1]", (!chosen || chosen.placeholder) && "text-muted")}>{chosen?.text || " "}</span>
        {all.length <= 100 &&
          all.map((c, i) => (
            <span key={i} aria-hidden className="invisible h-0 overflow-hidden whitespace-nowrap [grid-area:1/1]">
              {c.text}
            </span>
          ))}
      </span>
    </Menu.Trigger>
  );

  const groupLabel = (label: string) => (
    <div aria-hidden className="px-2.5 pb-1 pt-2.5 text-micro font-semibold uppercase tracking-wide text-muted first:pt-1">
      {label}
    </div>
  );

  return (
    <div className={cn("relative", box)}>
      <select
        ref={(el) => {
          native.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        aria-hidden
        tabIndex={-1}
        className="sr-only"
        value={value}
        defaultValue={defaultValue}
        onChange={(e) => {
          if (value == null) setInner(e.target.value);
          onChange?.(e);
        }}
        name={name}
        required={required}
        form={form}
        disabled={disabled}
        autoComplete={autoComplete}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>

      <Menu.Root open={open && !sheet} onOpenChange={show} modal>
        {triggerEl}
        <Menu.Portal>
          <Menu.Content
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-label={title || undefined}
            align="start"
            sideOffset={4}
            collisionPadding={8}
            loop
            onCloseAutoFocus={backToBox}
            className={cn(
              "z-50 min-w-[var(--radix-dropdown-menu-trigger-width)] max-w-[min(28rem,calc(100vw-1.5rem))]",
              "max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto overscroll-contain scroll-thin",
              "rounded-panel border border-hairline bg-surface p-1.5 shadow-panel outline-none"
            )}
          >
            {groups.map((g, gi) => (
              <Menu.Group key={gi} aria-label={g.label || undefined}>
                {g.label !== null && groupLabel(g.label)}
                {g.choices.map((c, ci) => {
                  const on = c === chosen;
                  return (
                    <Menu.Item
                      key={`${c.value}\u0000${ci}`}
                      role="option"
                      aria-selected={on}
                      disabled={c.disabled}
                      textValue={c.text}
                      onSelect={() => pick(c.value)}
                      className={cn(
                        // The row under the pointer or keyboard is shaded, as in a native list, rather than ringed.
                        "flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-input px-2.5 py-1.5 text-body text-ink outline-none focus-visible:outline-none touch:min-h-11",
                        "data-[highlighted]:bg-rowhover data-[disabled]:cursor-default data-[disabled]:opacity-50",
                        on && "bg-navsel data-[highlighted]:bg-navsel"
                      )}
                    >
                      <span className={cn("min-w-0 flex-1 break-words", c.placeholder ? "text-muted" : "font-semibold")}>{c.text || " "}</span>
                      {on && <Check className="h-4 w-4 shrink-0 text-ink" strokeWidth={3} />}
                    </Menu.Item>
                  );
                })}
              </Menu.Group>
            ))}
            {all.length === 0 && <div className="px-2.5 py-2 text-label text-muted">Nothing to choose from.</div>}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>

      <ChevronDown
        aria-hidden
        className={cn(
          "pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted transition-transform duration-150 motion-reduce:transition-none",
          open && "rotate-180"
        )}
      />

      <Sheet open={open && sheet} onOpenChange={(o) => !o && setOpen(false)}>
        <SheetContent aria-describedby={undefined} onOpenAutoFocus={sheetOpened} onCloseAutoFocus={backToBox}>
          <SheetHeader title={title} />
          <SheetBody className="px-2 py-2">
            <div ref={list} id={listId} role="listbox" aria-label={title} className="outline-none" tabIndex={-1}>
              {groups.map((g, gi) => (
                <div key={gi} role="group" aria-label={g.label || undefined}>
                  {g.label !== null && groupLabel(g.label)}
                  {g.choices.map((c, ci) => {
                    const on = c === chosen;
                    return (
                      <button
                        key={`${c.value}\u0000${ci}`}
                        type="button"
                        role="option"
                        aria-selected={on}
                        disabled={c.disabled}
                        onClick={() => pick(c.value)}
                        className={cn(
                          "flex min-h-[48px] w-full items-center gap-2.5 rounded-input px-3 py-2 text-left text-[16px] text-ink",
                          "hover:bg-rowhover focus-visible:bg-rowhover focus-visible:outline-none disabled:opacity-50",
                          on && "bg-navsel hover:bg-navsel"
                        )}
                      >
                        <span className={cn("min-w-0 flex-1 break-words", c.placeholder ? "text-muted" : "font-semibold")}>{c.text || " "}</span>
                        {on && <Check className="h-5 w-5 shrink-0 text-ink" strokeWidth={3} />}
                      </button>
                    );
                  })}
                </div>
              ))}
              {all.length === 0 && <p className="px-3 py-3 text-label text-muted">Nothing to choose from.</p>}
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  );
});
Select.displayName = "Select";
