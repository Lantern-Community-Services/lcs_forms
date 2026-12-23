import { Loader2, Sparkles, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { t } from "@/lib/i18n";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-5 w-5 animate-spin text-muted", className)} />;
}

export function LoadingState({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-muted">
      <Spinner /> <span className="text-body">{label ?? t("Loading…")}</span>
    </div>
  );
}

export function EmptyState({ title, hint, icon, action }: { title: string; hint?: string; icon?: React.ReactNode; /** What to do next: a button or link under the hint. */ action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <div className="mb-1 text-muted">{icon ?? <Inbox className="h-8 w-8" />}</div>
      <p className="text-body-lg font-semibold text-ink">{title}</p>
      {hint && <p className="max-w-sm text-balance text-label text-muted">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** The button under a paged list that fetches the next page. */
export function LoadMore({ loading, onClick, children }: { loading: boolean; onClick: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex justify-center py-5">
      <Button variant="secondary" disabled={loading} onClick={onClick}>
        {loading ? t("Loading…") : children ?? t("Load more")}
      </Button>
    </div>
  );
}

/**
 * The teal "AI-suggested" indicator. Renders ONLY when a field carries an AI
 * flag that hasn't been verified — dormant under manual extraction.
 */
export function AiSparkle({ meta }: { meta?: { aiSuggested?: boolean; verified?: boolean } }) {
  if (!meta?.aiSuggested || meta.verified) return null;
  return <Sparkles className="inline h-3.5 w-3.5 text-teal" aria-label={t("Auto-filled by AI")} />;
}

/** Returns the `ln-ai` tint class only for unverified AI fields (dormant otherwise). */
export function aiTintClass(meta?: { aiSuggested?: boolean; verified?: boolean }): string {
  return meta?.aiSuggested && !meta.verified ? "ln-ai" : "";
}
