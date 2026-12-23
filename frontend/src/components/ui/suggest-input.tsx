import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFitPopup } from "./use-fit-popup";
import { t } from "@/lib/i18n";

/**
 * Free text with suggestions: a language, say. The list opens under the box,
 * narrows as they type (names that start with it first, then names with a
 * word that does, then any that contain it), and is picked with a tap or the arrow keys and Enter. Anything not in
 * the list is kept as typed.
 */
export function SuggestInput({
  value,
  onChange,
  onBlur,
  suggestions,
  id,
  placeholder,
  invalid,
  className,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  suggestions: readonly string[];
  id?: string;
  placeholder?: string;
  invalid?: boolean;
  className?: string;
  /** Names the list for screen readers. */
  label?: string;
}) {
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const up = useFitPopup(open, box, list);
  const [active, setActive] = useState(-1);
  // Until they type, the whole list shows even with an answer in the box.
  const [typed, setTyped] = useState(false);

  const query = typed ? value.trim().toLowerCase() : "";
  const shown = useMemo(() => {
    if (!query) return [...suggestions];
    const starts = suggestions.filter((s) => s.toLowerCase().startsWith(query));
    const words = suggestions.filter((s) => !starts.includes(s) && s.toLowerCase().split(/[\s()/-]+/).some((w) => w.startsWith(query)));
    // One letter matching mid-word is noise ("s" → English); from two on it helps ("ant" → Cantonese).
    const inside = query.length < 2 ? [] : suggestions.filter((s) => !starts.includes(s) && !words.includes(s) && s.toLowerCase().includes(query));
    return [...starts, ...words, ...inside];
  }, [query, suggestions]);

  useEffect(() => setActive(-1), [query]);
  useEffect(() => {
    if (active < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Escape closes the list before a dialog around it hears it.
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [open]);

  const pick = (s: string) => {
    onChange(s);
    setTyped(false);
    setOpen(false);
  };

  const exact = suggestions.some((s) => s.toLowerCase() === value.trim().toLowerCase());

  return (
    <div className="relative">
      <input
        ref={box}
        id={id}
        data-ui="field"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        value={value}
        placeholder={placeholder ?? t("Start typing…")}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setTyped(true);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setTyped(false);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && open && active >= 0 && shown[active]) {
            e.preventDefault();
            pick(shown[active]);
          } else if (e.key === "Tab") {
            setOpen(false);
          }
        }}
        className={cn(
          "w-full min-h-[44px] rounded-input border border-fieldline bg-surface py-1.5 pl-3 pr-10 text-body text-ink placeholder:text-muted md:min-h-9",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
          className
        )}
      />
      <ChevronDown aria-hidden className={cn("pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted transition-transform", open && "rotate-180")} />

      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          // Keeps the box focused while a row is tapped.
          onMouseDown={(e) => e.preventDefault()}
          className={cn("absolute left-0 z-50", up ? "bottom-full mb-1" : "top-full mt-1", "max-h-64 w-max min-w-full max-w-[16rem] overflow-y-auto overscroll-contain rounded-card border border-hairline bg-surface p-1 shadow-lg")}
        >
          {shown.map((s, i) => {
            const on = s.toLowerCase() === value.trim().toLowerCase();
            return (
              <li
                key={s}
                id={`${listId}-${i}`}
                data-i={i}
                role="option"
                aria-selected={on}
                onClick={() => pick(s)}
                onMouseMove={() => active !== i && setActive(i)}
                className={cn(
                  "flex min-h-[40px] cursor-pointer items-center gap-2 rounded-input px-2.5 text-body text-ink md:min-h-9 touch:min-h-11",
                  i === active ? "bg-navsel" : "hover:bg-navsel/60"
                )}
              >
                <span className="min-w-0 flex-1 py-1 leading-snug">
                  <Highlight text={s} query={query} />
                </span>
                {on && <Check className="h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
              </li>
            );
          })}
          {shown.length === 0 && (
            <li className="px-2.5 py-2 text-label text-muted">{t("Not in the list: “{value}” is kept as typed.", { value: value.trim() })}</li>
          )}
          {shown.length > 0 && query && !exact && (
            <li className="border-t border-hairline px-2.5 pb-1 pt-2 text-caption text-muted">{t("Or keep “{value}” as typed.", { value: value.trim() })}</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** The matched part in bold. */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <b className="font-bold">{text.slice(at, at + query.length)}</b>
      {text.slice(at + query.length)}
    </>
  );
}
