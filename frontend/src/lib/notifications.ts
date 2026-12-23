import { useEffect, useRef } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { isReportsOnly, useAuth } from "./auth";
import { t } from "./i18n";
import { useToast } from "@/components/ui/toast";

/**
 * Notifications (backend services/notifications.ts): the bell's count, the
 * list on /notifications, and the person's preferences on Profile. The count
 * is polled once a minute while the app is in view, and when it comes back
 * into view.
 */

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  /** A path of this site. */
  link: string | null;
  source: string;
  sourceLabel: string | null;
  /** Needs attention now: red in the bell, pinned at the top of the list, and its toast stays up. */
  urgent: boolean;
  read: boolean;
  createdAt: string;
}

export type EmailMode = "instant" | "daily" | "off";
/** When one type's email comes: as it arrives, or in the daily summary. */
export type EmailWhen = "instant" | "daily";
/** How much someone may change a type: anything; how it's emailed (it's always in the app); nothing. */
export type TypeChoice = "optional" | "required" | "locked";

export interface TypePref { inApp: boolean; email: boolean; emailWhen: EmailWhen | null }

/** One notification type on Profile → Notifications (backend services/notificationTypes.ts TypeRow). */
export interface NotificationTypeRow {
  key: string;
  label: string;
  description: string | null;
  inApp: boolean;
  /** How it's emailed now; null: not at all. */
  email: EmailWhen | null;
  /** What they'd get without a choice of their own. */
  defaults: { inApp: boolean; email: EmailWhen | null };
  custom: boolean;
  /** Their own choice for it, and what they follow without one. emailWhen null: their default timing. */
  own: TypePref | null;
  base: TypePref;
  choice: TypeChoice;
  urgent: boolean;
  sent: number;
}

export interface NotificationPrefs {
  emailMode: EmailMode;
  mailConfigured: boolean;
  /** Their summary's hour (New York), and the site's. */
  digestHour: number;
  siteDigestHour: number;
  types: NotificationTypeRow[];
  /** Forms with a type that could reach them: its routes, follow-ups and own messages. */
  forms: {
    id: string;
    title: string;
    kind: string;
    category: string | null;
    sent: number;
    rows: NotificationTypeRow[];
  }[];
}

export const notificationKeys = {
  all: ["notifications"] as const,
  unread: ["notifications", "unread"] as const,
  list: (filter: NotificationFilter) => ["notifications", "list", filter] as const,
  one: (id: string) => ["notifications", "one", id] as const,
  prefs: ["notifications", "prefs"] as const,
};

export type NotificationFilter = "all" | "unread" | "urgent";

const POLL_MS = 60_000;

export function useUnreadNotifications() {
  const { user } = useAuth();
  return useQuery({
    queryKey: notificationKeys.unread,
    queryFn: () => api.get<{ unread: number; urgent: number; latest: AppNotification | null }>("/notifications/unread"),
    // A Board Viewer is never notified of anything.
    enabled: Boolean(user) && !isReportsOnly(user),
    refetchInterval: POLL_MS,
    staleTime: 20_000,
  });
}

/** The bell's number. */
export function useUnreadCount(): number {
  return useUnreadNotifications().data?.unread ?? 0;
}

/** How many of the unread are urgent: the bell turns red while any are. */
export function useUrgentCount(): number {
  return useUnreadNotifications().data?.urgent ?? 0;
}

export function useNotificationList(filter: NotificationFilter) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(filter),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.get<{ items: AppNotification[]; nextBefore: string | null; unread: number; urgent: number }>(
        `/notifications?${new URLSearchParams({ limit: "30", ...(filter === "unread" ? { unread: "1" } : {}), ...(filter === "urgent" ? { urgent: "1" } : {}), ...(pageParam ? { before: pageParam } : {}) })}`
      ),
    getNextPageParam: (last) => last.nextBefore,
  });
}

/** Someone else's notification, reached from a forwarded email: only where it points. */
export interface ForwardedNotification { forwarded: true; link: string }

export function useNotification(id: string | undefined) {
  return useQuery({ queryKey: notificationKeys.one(id ?? ""), queryFn: () => api.get<AppNotification | ForwardedNotification>(`/notifications/${id}`), enabled: Boolean(id), retry: false });
}

/** Mark read / unread, delete, mark all read, clear read: each refreshes the list and the bell. */
export function useNotificationActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: notificationKeys.all });
  const opts = { onSettled: done };
  return {
    setRead: useMutation({ mutationFn: ({ id, read }: { id: string; read: boolean }) => api.post(`/notifications/${id}/read`, { read }), ...opts }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/notifications/${id}`), ...opts }),
    readAll: useMutation({ mutationFn: () => api.post<{ count: number }>("/notifications/read-all", {}), ...opts }),
    clearRead: useMutation({ mutationFn: () => api.delete<{ count: number }>("/notifications/read"), ...opts }),
  };
}

export function useNotificationPrefs() {
  return useQuery({ queryKey: notificationKeys.prefs, queryFn: () => api.get<NotificationPrefs>("/notifications/prefs") });
}

/**
 * A toast when a new notification arrives while the app is open, with Open to
 * go to it. Not for what was already waiting when the app opened, and not on
 * /notifications, where it shows up in the list anyway. An urgent one is red
 * and stays up for half a minute rather than ten seconds.
 */
export function useNewNotificationToast(enabled = true) {
  const { data } = useUnreadNotifications();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const seen = useRef<string | null | undefined>(undefined);
  const latest = data?.latest ?? null;
  useEffect(() => {
    if (!data) return;
    const first = seen.current === undefined;
    const fresh = latest && latest.id !== seen.current;
    seen.current = latest?.id ?? null;
    if (first || !fresh || !enabled || pathname.startsWith("/notifications")) return;
    // Only one that arrived since the last look, not an older one surfacing after the newest was read.
    if (Date.now() - new Date(latest.createdAt).getTime() > POLL_MS * 3) return;
    const action = { label: t("Open"), onClick: () => navigate(`/notifications/${latest.id}`) };
    if (latest.urgent) toast(t("Urgent: {title}", { title: latest.title }), "error", { action, duration: 30_000 });
    else toast(latest.title, "info", { action });
  }, [data, latest, pathname, toast, navigate, enabled]);
}
