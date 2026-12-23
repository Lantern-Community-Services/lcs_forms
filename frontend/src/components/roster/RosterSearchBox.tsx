import { useEffect, useId, useRef, useState } from "react";
import { ListFilter } from "lucide-react";
import { SearchInput } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import { useFitPopup } from "@/components/ui/use-fit-popup";
import { cn, tintFor } from "@/lib/utils";
import type { Suggestion } from "@/lib/rosterSuggest";
import { numberFormat, t } from "@/lib/i18n";

/**
 * The roster's search box, with suggestions in a list under it while it has the
 * focus: the people what's typed finds (picking one opens them), and filters
 * (lib/rosterSuggest.ts), each with how many it finds. Picking a filter puts it in
 * the box and keeps the focus there, so the next can be picked straight after.
 * Arrow keys and Enter pick; Enter with nothing picked, or Escape, closes the list.
 */
export function RosterSearchBox({
  value,
  onChange,
  placeholder,
  suggestions,
  onOpenPerson,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  suggestions: Suggestion[];
  onOpenPerson: (p: NonNullable<Suggestion["person"]>) => void;
  /** Sizes the box in its row. */
  className?: string;
}) {
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [focused, setFocused] = useState(false);
  // Escape closes it until they type again.
  const [closed, setClosed] = useState(false);
  const open = focused && !closed && suggestions.length > 0;
  const up = useFitPopup(open, box, list);
  const [active, setActive] = useState(-1);

  useEffect(() => setActive(-1), [suggestions]);
  useEffect(() => {
    if (active >= 0) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (s: Suggestion) => {
    if (s.person) {
      setClosed(true);
      box.current?.blur();
      onOpenPerson(s.person);
      return;
    }
    onChange(s.query);
    setActive(-1);
    box.current?.focus();
  };

  return (
    <div className={cn("relative", className)}>
      <SearchInput
        ref={box}
        wrapperClassName="w-full"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setClosed(false);
        }}
        onFocus={() => {
          setFocused(true);
          setClosed(false);
        }}
        onClick={() => setClosed(false)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setClosed(false);
            setActive((a) => Math.min(a + 1, suggestions.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && open && active >= 0 && suggestions[active]) {
            e.preventDefault();
            pick(suggestions[active]);
          } else if (e.key === "Enter") {
            // The phone keyboard's Search key: done typing, so show the list behind.
            setClosed(true);
          } else if (e.key === "Escape" && open) {
            // Closes the list instead of clearing the box (a search field's own Escape).
            e.preventDefault();
            setClosed(true);
          } else if (e.key === "Tab") {
            setClosed(true);
          }
        }}
      />
      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={t("Filters")}
          // Keeps the box focused while a row is tapped.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            "absolute left-0 z-40 max-h-72 w-full min-w-[260px] overflow-y-auto overscroll-contain rounded-card border border-hairline bg-surface p-1 shadow-lg",
            up ? "bottom-full mb-1" : "top-full mt-1"
          )}
        >
          {suggestions.map((s, i) => (
            <li
              key={s.person ? `person:${s.person.id}` : s.query}
              id={`${listId}-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === active}
              onClick={() => pick(s)}
              onMouseMove={() => active !== i && setActive(i)}
              className={cn(
                "flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-input px-2.5 text-body text-ink md:min-h-9 touch:min-h-11",
                i === active ? "bg-navsel" : "hover:bg-navsel/60",
                // A line between the people and the filters.
                i > 0 && !s.person && suggestions[i - 1].person && "relative mt-2 before:absolute before:-top-1 before:inset-x-1 before:border-t before:border-hairline"
              )}
            >
              {s.person ? (
                <>
                  <Avatar name={s.label} color={tintFor(s.person.id)} size={22} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate py-1 font-semibold">{s.label}</span>
                  <span className="min-w-0 max-w-[45%] shrink truncate text-caption text-muted">{s.person.detail}</span>
                </>
              ) : (
                <>
                  <ListFilter className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate py-1">{s.label}</span>
                  <span className="shrink-0 text-micro tabular text-muted">{s.count === undefined ? null : numberFormat().format(s.count)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
