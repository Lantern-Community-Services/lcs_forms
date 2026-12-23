import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Briefcase, Building2, ExternalLink, Flag, HandCoins, KeyRound, Landmark, Star } from "lucide-react";
import { app, local } from "@lcs/sdk";
import { Chip, EmptyState, SearchInput, cn } from "@lcs/ui";
import { MotionStyles, stagger } from "@lcs/components/Motion";
import { GROUPS, type GroupId, type Link } from "../lib/links";

/**
 * Staff resources: Lantern's own systems, property management, funder portals, and city,
 * state and federal services. Search, narrow to one group, star the ones you use (kept on
 * this device). Every link opens in a new tab.
 */

const ICON: Record<GroupId, ComponentType<{ className?: string }>> = {
  lcs: Briefcase,
  property: KeyRound,
  funders: HandCoins,
  nyc: Building2,
  nys: Landmark,
  us: Flag,
};

/** "www.nyc.gov" → "nyc.gov", for the grey line under a link. */
function hostOf(url: string): string {
  const m = /^https:\/\/([^/?#]+)/i.exec(url);
  return (m ? m[1] : url).replace(/^www\./, "");
}

type Item = Link & { group: GroupId };
const ALL: Item[] = GROUPS.flatMap((g) => g.links.map((l) => ({ ...l, group: g.id })));

export default function Links() {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<GroupId | "all">("all");
  const [starred, setStarred] = useState<string[]>([]);

  useEffect(() => {
    void local.get("starred").then((s) => {
      try {
        const v: unknown = s ? JSON.parse(s) : [];
        if (Array.isArray(v)) setStarred(v.filter((x): x is string => typeof x === "string"));
      } catch {
        /* a bad value: start with none */
      }
    });
  }, []);
  const toggleStar = (url: string) => {
    setStarred((cur) => {
      const next = cur.includes(url) ? cur.filter((u) => u !== url) : [...cur, url];
      void local.set("starred", JSON.stringify(next));
      return next;
    });
  };

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (l: Item) => {
    if (!words.length) return true;
    const hay = `${l.title} ${hostOf(l.url)} ${GROUPS.find((g) => g.id === l.group)?.label ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const found = useMemo(() => ALL.filter((l) => (group === "all" || l.group === group) && matches(l)), [q, group]);
  const stars = ALL.filter((l) => starred.includes(l.url) && (group === "all" || l.group === group) && matches(l));
  const shownGroups = GROUPS.filter((g) => found.some((l) => l.group === g.id));

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 py-5 md:px-6 md:py-7">
      <MotionStyles />
      <p className="text-[14.5px] text-muted">The systems staff sign in to, and city, state and federal services. Each one opens in a new tab.</p>

      <div className="flex flex-col gap-3">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search links, e.g. CityFHEPS, SNAP, court" wrapperClassName="w-full md:max-w-[460px]" className="min-h-[48px] md:text-[16px]" />
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scroll-thin md:mx-0 md:flex-wrap md:px-0">
          <Chip active={group === "all"} onClick={() => setGroup("all")} className="shrink-0">All · {ALL.length}</Chip>
          {GROUPS.map((g) => (
            <Chip key={g.id} active={group === g.id} onClick={() => setGroup(group === g.id ? "all" : g.id)} className="shrink-0">
              {g.label} · {g.links.length}
            </Chip>
          ))}
        </div>
      </div>

      {stars.length > 0 && (
        <section>
          <h2 className="mb-2.5 flex items-center gap-2 font-heading text-[17px] font-extrabold text-ink">
            <Star className="h-4 w-4 fill-current text-status-amberDot" /> Starred
          </h2>
          <Cards items={stars} starred={starred} onStar={toggleStar} showGroup />
        </section>
      )}

      {!found.length ? (
        <EmptyState title="No links match" hint={`Nothing for “${q.trim()}”${group === "all" ? "" : " in this group"}. Try another word.`} />
      ) : (
        shownGroups.map((g) => {
          const Icon = ICON[g.id];
          const items = found.filter((l) => l.group === g.id);
          return (
            <section key={g.id}>
              <div className="mb-2.5 flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <h2 className="flex items-center gap-2 font-heading text-[17px] font-extrabold text-ink">
                  <Icon className="h-4 w-4 text-muted" /> {g.label}
                </h2>
                <span className="text-[13px] text-muted">{words.length ? `${items.length} of ${g.links.length}` : g.blurb}</span>
              </div>
              <Cards items={items} starred={starred} onStar={toggleStar} />
            </section>
          );
        })
      )}
    </div>
  );
}

function Cards({ items, starred, onStar, showGroup }: { items: Item[]; starred: string[]; onStar: (url: string) => void; showGroup?: boolean }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((l, i) => {
        const on = starred.includes(l.url);
        const Icon = ICON[l.group];
        return (
          <li key={l.url + l.title} className="lcs-rise flex min-h-[60px] items-stretch overflow-hidden rounded-card border border-hairline bg-surface shadow-card" style={stagger(i, 15)}>
            <button
              type="button"
              onClick={() => app.openLink(l.url)}
              className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left hover:bg-rowhover"
              title={l.url}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-input bg-navsel text-ink">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-bold leading-snug text-ink">{l.title}</span>
                <span className="block truncate text-[12.5px] text-muted">
                  {hostOf(l.url)}
                  {showGroup ? ` · ${GROUPS.find((g) => g.id === l.group)?.label}` : ""}
                </span>
              </span>
              <ExternalLink className="h-4 w-4 shrink-0 text-muted" />
            </button>
            <button
              type="button"
              onClick={() => onStar(l.url)}
              aria-pressed={on}
              aria-label={on ? `Unstar ${l.title}` : `Star ${l.title}`}
              className={cn("flex w-11 shrink-0 items-center justify-center border-l border-hairline hover:bg-rowhover", on ? "text-status-amberDot" : "text-muted")}
            >
              <Star className={cn("h-4 w-4", on && "fill-current")} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
