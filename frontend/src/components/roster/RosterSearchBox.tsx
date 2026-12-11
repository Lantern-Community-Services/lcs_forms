import { useEffect, useId, useRef, useState } from "react";
import { ListFilter } from "lucide-react";
import { SearchInput } from "@/components/ui/input";
import { useFitPopup } from "@/components/ui/use-fit-popup";
import { cn } from "@/lib/utils";
import type { Suggestion } from "@/lib/rosterSuggest";

/**
 * The roster's search box, with filters to pick from (lib/rosterSuggest.ts) in a
 * list under it while it has the focus: each one's words and how many it finds.
 * Picking one puts it in the box and keeps the focus there, so the next can be
 * picked straight after. Arrow keys and Enter work too; Escape closes the list.
 */
export function RosterSearchBox({
  value,
  onChange,
  placeholder,
  suggestions,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  suggestions: Suggestion[];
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
          aria-label="Filters"
          // Keeps the box focused while a row is tapped.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            "absolute left-0 z-40 max-h-72 w-full min-w-[260px] overflow-y-auto overscroll-contain rounded-card border border-hairline bg-surface p-1 shadow-lg",
            up ? "bottom-full mb-1" : "top-full mt-1"
          )}
        >
          {suggestions.map((s, i) => (
            <li
              key={s.query}
              id={`${listId}-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === active}
              onClick={() => pick(s)}
              onMouseMove={() => active !== i && setActive(i)}
              className={cn(
                "flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-input px-2.5 text-body text-ink md:min-h-9 touch:min-h-11",
                i === active ? "bg-navsel" : "hover:bg-navsel/60"
              )}
            >
              <ListFilter className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate py-1">{s.label}</span>
              <span className="shrink-0 text-micro tabular text-muted">{s.count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
