import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CloudOff, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetClose, SheetContent, SheetFooter, SheetHeader } from "@/components/ui/sheet";
import { offlineEnabled, useConnectivity } from "@/lib/offline";
import { useSnapshotStatus } from "@/lib/snapshot";
import { discardFill, retryFills, syncFills, useFillQueue } from "@/lib/fillQueue";
import { allQueued, discard as discardAppEntry, onQueueChange, retryFailed, syncNow, type QueuedEntry as AppQueued } from "@/apps/queue";
import { cn } from "@/lib/utils";
import { dateFormat, t } from "@/lib/i18n";

/**
 * The shell's word on the connection, shown on the status pill (StatusPill.tsx).
 *
 * Nothing while online with nothing waiting. Offline it says so and that forms
 * still work, how many entries are kept on the device, and how old the data on
 * screen is. Online it shows entries uploading, then "everything uploaded" for
 * a moment; and in red, anything the server refused. The pill's panel opens
 * the sheet here, which lists every entry on the device, from both queues
 * (built forms and code forms), with retry and discard.
 */

interface Row {
  key: string;
  form: string;
  label: string;
  at: number;
  error?: string;
  discard?: () => void;
}

function useAppQueue() {
  const [rows, setRows] = useState<AppQueued[]>([]);
  useEffect(() => {
    const load = () => void allQueued().then(setRows);
    load();
    const off = onQueueChange(load);
    return () => {
      off();
    };
  }, []);
  return rows;
}

function useOutbox() {
  const fill = useFillQueue();
  const apps = useAppQueue();
  const rows: Row[] = [
    ...fill.pending.concat(fill.failed).map((r) => ({ key: `f-${r.clientId}`, form: r.title, label: t("Entry"), at: r.queuedAt, error: r.error, discard: () => void discardFill(r.clientId) })),
    ...apps.map((r) => ({ key: `a-${r.clientId}`, form: r.title ?? r.slug, label: t("Entry"), at: r.queuedAt, error: r.error, discard: () => void discardAppEntry(r.clientId) })),
  ].sort((a, b) => a.at - b.at);
  return {
    pending: rows.filter((r) => !r.error),
    failed: rows.filter((r) => r.error),
    others: fill.others.length,
    syncing: fill.syncing,
    retry: () => {
      void retryFills();
      new Set(apps.filter((r) => r.error).map((r) => r.slug)).forEach((slug) => void retryFailed(slug));
    },
    upload: () => {
      void syncFills();
      void syncNow();
    },
  };
}

const clock = (ms: number) => {
  const d = new Date(ms);
  const time = dateFormat({ hour: "numeric", minute: "2-digit" }).format(d);
  return d.toDateString() === new Date().toDateString() ? time : `${dateFormat({ month: "short", day: "numeric" }).format(d)}, ${time}`;
};

export function useOfflineBarVisible() {
  const conn = useConnectivity();
  const box = useOutbox();
  const [celebrate, setCelebrate] = useState(false);
  const waiting = box.pending.length;
  // A backlog: entries kept while offline. Online, an entry uploads within a
  // second, and a bar for that would only flicker.
  const backlog = useRef(false);
  if (!conn.online && waiting) backlog.current = true;
  // Online but still waiting after a minute: the server is failing, say so.
  const stuck = box.pending.some((r) => Date.now() - r.at > 60_000);
  // "Everything uploaded", briefly, when a backlog clears.
  useEffect(() => {
    if (waiting || !backlog.current || !conn.online || box.failed.length) return;
    backlog.current = false;
    setCelebrate(true);
    const timer = setTimeout(() => setCelebrate(false), 4000);
    return () => clearTimeout(timer);
  }, [waiting, conn.online, box.failed.length]);

  // Saving the site for offline use (lib/snapshot.ts). Shown while the first
  // full download of this session runs; the refreshes that follow (today's
  // counts every few minutes) aren't news. "Ready to work offline" only after
  // a real download (a launch with almost everything already saved just goes quiet).
  const snap = useSnapshotStatus();
  const downloading = conn.online && conn.ready && !snap.completeAt && snap.total > 0 && snap.fresh < snap.total;
  const missingAtStart = useRef<number | null>(null);
  if (snap.total > 0 && missingAtStart.current === null) missingAtStart.current = snap.total - snap.fresh;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!snap.completeAt || (missingAtStart.current ?? 0) < 10) return;
    setReady(true);
    const timer = setTimeout(() => setReady(false), 4000);
    return () => clearTimeout(timer);
  }, [snap.completeAt]);

  return {
    conn,
    box,
    snap,
    celebrate,
    downloading,
    ready,
    visible: !conn.online || box.failed.length > 0 || (waiting > 0 && (backlog.current || stuck)) || celebrate || downloading || ready,
  };
}

export interface OfflineStatus {
  kind: "failed" | "offline" | "uploading" | "downloading" | "done";
  tone: "red" | "amber" | "blue" | "green";
  /** A word or two, for the pill. */
  short: string;
  /** The least it can say where the pill is squeezed (the count on its own). */
  tiny?: string;
  title: string;
  detail: string | null;
  progress: number | null;
}

/** What the status pill says about the connection, most urgent first. */
export function offlineStatus({ conn, box, snap, celebrate, downloading, ready }: ReturnType<typeof useOfflineBarVisible>): OfflineStatus {
  const waiting = box.pending.length;
  const failed = box.failed.length;
  if (failed) return { kind: "failed", tone: "red", short: t("{n} not uploaded", { n: failed }), title: failed === 1 ? t("1 entry couldn't upload") : t("{n} entries couldn't upload", { n: failed }), detail: t("Open the list to see why, then retry or discard each one."), progress: null };
  if (!conn.online) {
    let detail = !conn.ready
      ? t("Keep the app open until the connection is back.")
      : conn.showingSavedFrom
        ? t("Forms still work. Screens show data from {when}.", { when: clock(conn.showingSavedFrom) })
        : t("Forms still work and are saved on this device.");
    // The download didn't finish before the connection went: say how far it got.
    if (conn.ready && snap.total && snap.fresh < snap.total && !snap.completeAt) detail += ` ${t("{n} of {total} saved for offline.", { n: snap.fresh, total: snap.total })}`;
    return {
      kind: "offline",
      tone: "amber",
      short: waiting ? t("Offline · {n} saved", { n: waiting }) : t("Offline"),
      title: !waiting ? t("Offline") : waiting === 1 ? t("Offline · 1 entry saved on this device") : t("Offline · {n} entries saved on this device", { n: waiting }),
      detail,
      progress: null,
    };
  }
  if (waiting) return { kind: "uploading", tone: "blue", short: t("Uploading {n}", { n: waiting }), title: waiting === 1 ? t("Uploading 1 saved entry…") : t("Uploading {n} saved entries…", { n: waiting }), detail: null, progress: null };
  if (celebrate) return { kind: "done", tone: "green", short: t("All uploaded"), title: t("Back online · everything uploaded"), detail: null, progress: null };
  if (downloading)
    return {
      kind: "downloading",
      tone: "blue",
      short: t("Saving {n}/{total}", { n: snap.fresh, total: snap.total }),
      tiny: `${snap.fresh}/${snap.total}`,
      title: t("Saving for offline use · {n} of {total}", { n: snap.fresh, total: snap.total }),
      detail: snap.current ? t("Now: {current}. Forms work without a connection once this is done.", { current: t(snap.current) }) : t("Forms work without a connection once this is done."),
      progress: snap.total ? Math.round((snap.fresh / snap.total) * 100) : null,
    };
  return { kind: "done", tone: "green", short: ready ? t("Ready offline") : t("All uploaded"), title: ready ? t("Ready to work offline") : t("Everything uploaded"), detail: ready ? t("The whole site is saved on this device.") : null, progress: null };
}

/** "Saved on this device": every entry waiting on the device, with retry and discard. Opened from the status pill. */
export function OfflineSheet({ state, open, onOpenChange }: { state: ReturnType<typeof useOfflineBarVisible>; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { conn, box } = state;
  const waiting = box.pending.length;
  const failed = box.failed.length;

  return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent aria-describedby={undefined}>
          <SheetHeader
            title={t("Saved on this device")}
            action={
              <SheetClose className="flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-subtle2" aria-label={t("Close")}>
                <X className="h-5 w-5" />
              </SheetClose>
            }
          />
          <SheetBody>
            <p className="text-body text-muted">
              {conn.online
                ? t("Entries filled in without a connection upload on their own.")
                : t("There's no connection. Keep filling in forms: each entry is kept on this device and uploads on its own when the internet is back.")}
              {!conn.online && conn.showingSavedFrom && <> {t("Screens show what this device last loaded, as of {when}.", { when: clock(conn.showingSavedFrom) })}</>}
            </p>
            <SnapshotSummary className="mt-3" />
            {!conn.online && !conn.ready && (
              <p className="mt-2 text-body font-semibold text-status-redText">
                {t("This device can't open the app without a connection. Don't close or reload it until the connection is back.")}
              </p>
            )}

            {failed > 0 && (
              <Group title={t("The server refused these")} hint={t("Usually something changed while the entry waited, like a resident moved off the roster or a form was closed. Fix it and retry, or discard it.")}>
                {box.failed.map((r) => <OutboxRow key={r.key} row={r} />)}
              </Group>
            )}
            {waiting > 0 && (
              <Group title={conn.online ? t("Uploading") : t("Waiting for the internet")}>
                {box.pending.map((r) => <OutboxRow key={r.key} row={r} />)}
              </Group>
            )}
            {box.others > 0 && (
              <p className="mt-4 text-label text-muted">
                {box.others === 1
                  ? t("1 entry by someone else is also on this device. It uploads when that person signs in here.")
                  : t("{n} entries by someone else are also on this device. They upload when that person signs in here.", { n: box.others })}
              </p>
            )}
            {!failed && !waiting && (
              <p className="mt-6 flex items-center justify-center gap-2 text-body font-semibold text-status-greenText">
                <CheckCircle2 className="h-5 w-5" /> {t("Nothing waiting. Everything is uploaded.")}
              </p>
            )}
          </SheetBody>
          {(failed > 0 || waiting > 0) && (
            <SheetFooter className="pb-3">
              <Button className="min-h-[52px] flex-1 text-body-lg" onClick={() => (failed ? box.retry() : box.upload())} disabled={box.syncing || (!failed && !conn.online)}>
                <RefreshCw className={cn("h-4 w-4", box.syncing && "animate-spin")} /> {failed ? t("Retry all") : t("Upload now")}
              </Button>
            </SheetFooter>
          )}
        </SheetContent>
      </Sheet>
  );
}

/**
 * How much of the site this device holds for offline use (lib/snapshot.ts), in
 * one line: on the "Saved on this device" sheet and on Profile.
 */
export function SnapshotSummary({ className }: { className?: string }) {
  const conn = useConnectivity();
  const snap = useSnapshotStatus();
  let text: string;
  if (!offlineEnabled()) text = t("Offline mode is for iPads and phones. On a computer, the app needs a connection (entries that lose theirs mid-save still upload once it's back).");
  else if (!conn.ready) text = t("This device can't keep the app for offline use (it needs a secure https connection). Forms still queue entries while it stays open.");
  else if (!snap.total) text = t("Getting ready to save the site on this device…");
  else if (snap.fresh >= snap.total && snap.completeAt) text = t("The whole site is saved on this device for offline use, up to date as of {when}.", { when: clock(snap.completeAt) });
  else text = t("Saving the site on this device for offline use, a little at a time while you work: {n} of {total} screens ready.", { n: snap.fresh, total: snap.total });
  return (
    <p className={cn("flex items-start gap-2 text-label text-muted", className)}>
      {conn.ready && snap.total > 0 && snap.fresh >= snap.total ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-greenText" /> : <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />}
      <span>{text}</span>
    </p>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="text-label font-bold uppercase tracking-wide text-muted">{title}</h3>
      {hint && <p className="mt-0.5 text-label text-muted">{hint}</p>}
      <ul className="mt-2 divide-y divide-hairline rounded-card border border-hairline">{children}</ul>
    </section>
  );
}

function OutboxRow({ row }: { row: Row }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-semibold text-ink">{row.form}</span>
        <span className="block text-label text-muted">
          {row.label} · {clock(row.at)}
        </span>
        {row.error && <span className="mt-0.5 block text-label font-semibold text-status-redText">{row.error}</span>}
      </span>
      {row.error && row.discard && (
        <button
          type="button"
          onClick={() => {
            if (confirm(t("Discard this {form} entry? It won't be recorded anywhere.", { form: row.form }))) row.discard!();
          }}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-status-redText hover:bg-status-redBg"
          aria-label={t("Discard this {form} entry", { form: row.form })}
        >
          <Trash2 className="h-[18px] w-[18px]" />
        </button>
      )}
    </li>
  );
}
