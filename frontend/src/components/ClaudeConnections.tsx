import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { errorMessage, formatDate, relativeTime } from "@/lib/utils";
import { t, tKey, tx } from "@/lib/i18n";

/**
 * Claude connections: people who connected their Claude to the site, which
 * then reads it as them (backend oauth/). Profile shows your own with how to
 * connect; Admin → API keys shows everyone's, so an admin can cut one off.
 */

interface ClaudeConnection {
  id: string;
  client: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
  user: { id: string; name: string; email: string };
}

const connectionsKey = (all: boolean) => ["oauth", "grants", all ? "all" : "mine"];

function useClaudeConnections(all: boolean) {
  return useQuery({ queryKey: connectionsKey(all), queryFn: () => api.get<ClaudeConnection[]>(`/oauth/grants${all ? "?all=1" : ""}`) });
}

const EXAMPLES = [
  tKey("How many Hot Foods entries did my site log last week?"),
  tKey("Make a table of incident reports by site for this month."),
  tKey("Which residents at my site are due for a check?"),
];

function ConnectionList({ all }: { all: boolean }) {
  const { data, isLoading } = useClaudeConnections(all);
  const qc = useQueryClient();
  const toast = useToast();

  async function disconnect(c: ClaudeConnection) {
    const question = all
      ? t("Disconnect {name}'s {client}? It stops reading Lantern Forms right away, and has to be connected again to come back.", { name: c.user.name, client: c.client })
      : t("Disconnect {client}? It stops reading Lantern Forms right away, and has to be connected again to come back.", { client: c.client });
    if (!confirm(question)) return;
    try {
      await api.delete(`/oauth/grants/${c.id}`);
      toast(t("Disconnected."));
      await qc.invalidateQueries({ queryKey: ["oauth", "grants"] });
    } catch (e) {
      toast(errorMessage(e, t("Couldn't disconnect.")), "error");
    }
  }

  if (isLoading) return <LoadingState />;
  if (!data?.length) {
    return <p className="mt-3 text-label text-muted">{all ? t("Nobody has connected Claude yet.") : t("Not connected yet.")}</p>;
  }
  return (
    <ul className="mt-3">
      {data.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-3 border-b border-hairline py-3 last:border-0">
          <div className="min-w-0 flex-1">
            <p className="text-body font-semibold text-ink">{all ? `${c.user.name} · ${c.client}` : c.client}</p>
            <p className="text-micro text-muted">
              {[
                all ? c.user.email : null,
                t("read only"),
                t("connected {date}", { date: formatDate(c.createdAt) }),
                c.lastUsedAt ? t("used {when}", { when: relativeTime(c.lastUsedAt) }) : t("not used yet"),
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Button size="sm" variant="outlineDanger" onClick={() => void disconnect(c)}>{t("Disconnect")}</Button>
        </li>
      ))}
    </ul>
  );
}

/** Profile: how to connect, what to ask, and your connections. */
export function ClaudeProfileCard({ delay }: { delay?: string }) {
  return (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: delay }}>
      <p className="kicker flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5" /> Claude</p>
      <p className="mt-1 text-label text-muted">
        {t("Connect your Claude account and ask it about the site: counts, summaries and reports from the forms, entries, residents and calendar you can see here. Claude can only read, and only what you can see.")}
      </p>
      <p className="mt-3 text-label text-ink">
        {/* Settings → Connectors and Connect are Claude's own words, left as Claude shows them. */}
        {tx("In Claude (the website, desktop app or phone app), open {settings}, find {lantern} and choose {connect}. You'll come back here to sign in and allow it.", {
          settings: <strong>Settings → Connectors</strong>,
          lantern: <strong>Lantern Forms</strong>,
          connect: <strong>Connect</strong>,
        })}
      </p>
      <p className="mt-3 text-micro text-muted">{t("Try asking:")}</p>
      <ul className="mt-1 list-disc pl-5 text-label text-ink">
        {EXAMPLES.map((e) => <li key={e}>{t(e)}</li>)}
      </ul>
      <ConnectionList all={false} />
    </Card>
  );
}

/** Admin → API keys: everyone's connections. */
export function ClaudeConnectionsAdmin() {
  return (
    <Card className="mt-6 p-5">
      <p className="kicker">Claude connections</p>
      <p className="mt-1 text-label text-muted">
        People who connected their own Claude. Each reads the site as that person, read only, and stops when they lose
        access. No key is involved: they sign in with Microsoft and allow it.
      </p>
      <ConnectionList all />
    </Card>
  );
}
