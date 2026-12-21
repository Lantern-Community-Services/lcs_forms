import { useEffect, useMemo } from "react";
import { useAuth } from "./auth";
import { useHomeApps } from "./queries";
import { readStoredJson, writeStorage } from "./storage";
import { useTourSample } from "./tour/store";
import type { HomeAppForm, HomeAppTile, HomeAttentionItem } from "./types";

/**
 * Code forms' cards for the home screen, as they come in. Each form's join when
 * they're ready (lib/queries useHomeApps), so nothing waits for the slowest one.
 *
 * So the page doesn't jump when they do, this device remembers how many counts
 * and attention items each form had last time and holds that much room. Only the
 * form and how many: never what a card said (it can name a resident).
 */
export interface HomeCards {
  /** Every form whose cards the person gets; before the first answer, the ones from last time. */
  forms: HomeAppForm[];
  tiles: HomeAppTile[];
  attention: HomeAttentionItem[];
  /** Some forms haven't been heard from yet, so the list of forms may not be complete. */
  loading: boolean;
  /** Some forms' cards are still on the way, with nothing to show for them yet. */
  waiting: boolean;
  /** Asking failed, so for some forms it isn't known whether anything needs the person. Asked again by itself. */
  unchecked: boolean;
  /** Room to hold: counts for each form still on the way (by slug; a form that had none isn't in it). */
  tilesToCome: Record<string, number>;
  /** Room to hold: attention items the forms still on the way had last time. */
  attentionToCome: number;
}

interface Seen extends HomeAppForm {
  tiles: number;
  attention: number;
}

const key = (userId: string) => `ln.home.forms.${userId}`;

function loadSeen(userId: string): Seen[] {
  const raw = readStoredJson(key(userId));
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: Partial<Seen> | null) =>
    x && typeof x.slug === "string" && typeof x.title === "string"
      ? [{ slug: x.slug, title: x.title, icon: typeof x.icon === "string" ? x.icon : null, tiles: Math.min(3, Number(x.tiles) || 0), attention: Math.min(5, Number(x.attention) || 0) }]
      : []
  );
}

const NO_FORMS: HomeAppForm[] = [];
const NO_TILES: HomeAppTile[] = [];
const NO_ITEMS: HomeAttentionItem[] = [];

export function useHomeCards(): HomeCards {
  const { user } = useAuth();
  const userId = user?.id ?? "anon";
  const sample = useTourSample();
  const { data, isLoading, isError } = useHomeApps();
  // Read once: what's written below is for the next visit.
  const seen = useMemo(() => loadSeen(userId), [userId]);
  const complete = Boolean(data) && !isError && data?.again == null;

  useEffect(() => {
    if (!data || !complete || sample || userId === "anon") return;
    const next: Seen[] = data.forms.map((f) => ({
      slug: f.slug,
      title: f.title,
      icon: f.icon,
      tiles: data.tiles.filter((t) => t.form === f.slug).length,
      // An item's id names its form (backend apps/home.ts).
      attention: data.attention.filter((a) => a.id.startsWith(`app:${f.slug}:`)).length,
    }));
    writeStorage(key(userId), JSON.stringify(next));
  }, [data, complete, sample, userId]);

  return useMemo(() => {
    const first = isLoading && !sample;
    const forms = data?.forms ?? (first && seen.length ? seen.map(({ slug, title, icon }) => ({ slug, title, icon })) : NO_FORMS);
    // Asking failed (offline, a restart): nothing more is on its way, so no room is held for it.
    const slugs = new Set(isError ? [] : data ? (data.waiting ?? []) : first ? seen.map((f) => f.slug) : []);
    const late = seen.filter((f) => slugs.has(f.slug));
    return {
      forms,
      tiles: data?.tiles ?? NO_TILES,
      attention: data?.attention ?? NO_ITEMS,
      loading: isLoading || (!isError && data?.again != null),
      waiting: slugs.size > 0 || first,
      unchecked: isError && (!data || Boolean(data.waiting?.length)),
      tilesToCome: Object.fromEntries(late.filter((f) => f.tiles > 0).map((f) => [f.slug, f.tiles])),
      attentionToCome: late.reduce((n, f) => n + f.attention, 0),
    };
  }, [data, isLoading, isError, sample, seen]);
}
