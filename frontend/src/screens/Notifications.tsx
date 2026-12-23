import { useEffect } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Bell, CalendarDays, CheckCheck, FileText, Megaphone, MessageSquare, MoreHorizontal, Settings2, Trash2, UserPlus, UserRound, House } from "lucide-react";
import { Page, PageHeader, DesktopBackLink } from "@/components/shell/AppShell";
import { PhoneHeader } from "@/components/shell/PhoneHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Tag } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, LoadMore, LoadingState } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { useSearchParam } from "@/lib/useSearchParam";
import {
  useNotification, useNotificationActions, useNotificationList, useUnreadCount, useUrgentCount, type AppNotification, type NotificationFilter,
} from "@/lib/notifications";
import { cn, errorMessage, relativeTime } from "@/lib/utils";
import { dateFormat, t } from "@/lib/i18n";

const TYPE_ICONS: Record<string, React.ElementType> = {
  "forms.message": MessageSquare,
  "forms.entry": FileText,
  "forms.problem": AlertTriangle,
  "people.request": UserPlus,
  account: UserRound,
  announcement: Megaphone,
  "residents.moves": House,
  "calendar.reminder": CalendarDays,
};

/** "Today", "Yesterday", or the day, for grouping the list. */
function dayLabel(iso: string) {
  const d = new Date(iso);
  const day = (x: Date) => x.toDateString();
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(now)) return t("Today");
  if (day(d) === day(yesterday)) return t("Yesterday");
  return dateFormat({ weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) }).format(d);
}

/**
 * Everything the site has told this person, newest first. Opening one marks it
 * read and goes to its page; each can be marked unread again or deleted.
 * Unread urgent ones sit above the rest under "Needs attention now" until read.
 * What arrives, and whether it's emailed too, is set on Profile → Notifications.
 */
export function NotificationsPage() {
  const [filterParam, setFilterParam] = useSearchParam("show");
  const filter: NotificationFilter = filterParam === "unread" || filterParam === "urgent" ? filterParam : "all";
  const list = useNotificationList(filter);
  const unread = useUnreadCount();
  const urgent = useUrgentCount();
  const { readAll, clearRead } = useNotificationActions();
  const toast = useToast();

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const subtitle = unread
    ? [urgent && (urgent === 1 ? t("1 urgent") : t("{n} urgent", { n: urgent })), t("{n} unread", { n: unread })].filter(Boolean).join(" · ")
    : t("You're all caught up");
  const helpText = t("What forms and the site have told you. Urgent ones are red and stay at the top. Choose what's emailed to you in Profile.");
  // Pinned above the days: urgent and not yet read (the Urgent filter lists them by day instead).
  const pinned = filter === "urgent" ? [] : items.filter((n) => n.urgent && !n.read);

  const markAll = () =>
    readAll.mutate(undefined, { onError: (e) => toast(errorMessage(e, t("Couldn't mark them read.")), "error") });
  const clear = () =>
    clearRead.mutate(undefined, {
      onSuccess: (r) => toast(r.count ? (r.count === 1 ? t("Cleared 1 read notification.") : t("Cleared {n} read notifications.", { n: r.count })) : t("Nothing read to clear.")),
      onError: (e) => toast(errorMessage(e, t("Couldn't clear them.")), "error"),
    });

  const filters = (
    <div className="glass-tabs">
      <Chip active={filter === "all"} onClick={() => setFilterParam(null)}>{t("All")}</Chip>
      <Chip active={filter === "unread"} onClick={() => setFilterParam("unread")}>{t("Unread")}{unread ? ` · ${unread}` : ""}</Chip>
      <Chip active={filter === "urgent"} onClick={() => setFilterParam("urgent")}>{t("Urgent")}{urgent ? ` · ${urgent}` : ""}</Chip>
    </div>
  );

  const groups: { label: string; items: AppNotification[] }[] = [];
  for (const n of items) {
    if (pinned.includes(n)) continue;
    const label = dayLabel(n.createdAt);
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(n);
  }

  const body = list.isLoading ? (
    <LoadingState />
  ) : list.isError ? (
    <EmptyState title={t("Your notifications didn't load")} hint={t("Check your connection and try again.")} />
  ) : items.length === 0 ? (
    <EmptyState
      icon={<Bell className="h-8 w-8" />}
      title={filter === "unread" ? t("Nothing unread") : filter === "urgent" ? t("Nothing urgent") : t("No notifications")}
      hint={
        filter === "unread"
          ? t("You've read everything.")
          : filter === "urgent"
            ? t("Urgent notifications are the ones that need attention now. They show up here and stay at the top until you read them.")
            : t("When a form or an admin has something for you, it shows up here.")
      }
    />
  ) : (
    <>
      {pinned.length > 0 && (
        <section className="mb-4 px-3 md:mb-5 md:px-0" aria-label={t("Urgent, needs attention now")}>
          <p className="kicker mb-1.5 flex items-center gap-1.5 px-1 text-status-redText md:px-0">
            <AlertTriangle className="h-3.5 w-3.5" /> {t("Needs attention now")}
          </p>
          <Card className="overflow-hidden border-status-redDot/40">
            <ul>
              {pinned.map((n) => <NotificationRow key={n.id} n={n} />)}
            </ul>
          </Card>
        </section>
      )}
      {groups.map((g) => (
        // A card with the page's gutter on a phone too (it used to run edge to edge there).
        <section key={g.label} className="mb-4 px-3 md:mb-5 md:px-0">
          <p className="kicker mb-1.5 px-1 md:px-0">{g.label}</p>
          <Card className="overflow-hidden">
            <ul>
              {g.items.map((n) => <NotificationRow key={n.id} n={n} />)}
            </ul>
          </Card>
        </section>
      ))}
      {list.hasNextPage && <LoadMore loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />}
    </>
  );

  return (
    <div className="flex min-h-full flex-col">
      <PhoneHeader
        title={t("Notifications")}
        help={{ article: "your-notifications", text: helpText }}
        subtitle={subtitle}
        back={{ to: "/home", label: t("Home") }}
        actions={
          <Button variant="ghost" size="icon" onClick={markAll} disabled={!unread || readAll.isPending} aria-label={t("Mark all read")}>
            <CheckCheck className="h-[18px] w-[18px]" />
          </Button>
        }
      >
        <div className="mt-3 flex items-center justify-between gap-2">
          {filters}
          <Link to="/profile#notifications" className="inline-flex min-h-[36px] items-center gap-1.5 px-1 text-label font-semibold text-accent dark:text-white touch:min-h-11">
            <Settings2 className="h-4 w-4" /> {t("Settings")}
          </Link>
        </div>
      </PhoneHeader>

      <div className="md:hidden">
        <div className="py-3">{body}</div>
      </div>

      <Page className="hidden max-w-[820px] md:block">
        <PageHeader
          title={t("Notifications")}
          help={{ article: "your-notifications", text: helpText }}
          subtitle={subtitle}
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={markAll} disabled={!unread || readAll.isPending}>
                <CheckCheck className="h-4 w-4" /> {t("Mark all read")}
              </Button>
              <Button variant="secondary" size="sm" onClick={clear} disabled={clearRead.isPending || !items.some((n) => n.read)}>
                <Trash2 className="h-4 w-4" /> {t("Clear read")}
              </Button>
              <Link to="/profile#notifications" className="inline-flex h-8 items-center gap-1.5 rounded-input border border-strongline bg-surface px-3 font-heading text-label font-semibold text-ink hover:bg-rowhover touch:min-h-11">
                <Settings2 className="h-4 w-4" /> {t("Settings")}
              </Link>
            </>
          }
        />
        <div className="mb-4">{filters}</div>
        {body}
      </Page>
    </div>
  );
}

function NotificationRow({ n }: { n: AppNotification }) {
  const navigate = useNavigate();
  const { setRead, remove } = useNotificationActions();
  const toast = useToast();
  const Icon = n.urgent ? AlertTriangle : TYPE_ICONS[n.type] ?? Bell;

  const open = () => {
    if (!n.read) setRead.mutate({ id: n.id, read: true });
    if (n.link) navigate(n.link);
  };

  return (
    <li className={cn("group relative flex items-start gap-3 border-b border-hairline px-4 py-3 last:border-b-0 transition-colors", n.link && "hover:bg-rowhover", !n.read && "bg-navsel/40")}>
      <button
        type="button"
        onClick={open}
        className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy"
        aria-label={
          n.urgent
            ? n.read ? t("Urgent. {title}", { title: n.title }) : t("Urgent. Unread: {title}", { title: n.title })
            : n.read ? n.title : t("Unread: {title}", { title: n.title })
        }
      >
        <span
          className={cn(
            "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
            n.urgent ? "bg-status-redBg text-status-redText" : n.type === "forms.problem" ? "bg-status-amberBg text-status-amberText" : "bg-subtle text-muted"
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block text-body leading-snug text-ink", n.read ? "font-semibold" : "font-bold")}>
            {n.urgent && <Tag tone="red" className="mr-1.5 align-[1px]">{t("Urgent")}</Tag>}
            {n.title}
          </span>
          {n.body && <span className="mt-0.5 line-clamp-3 block whitespace-pre-line text-label text-muted">{n.body}</span>}
          <span className="mt-1 block text-micro text-muted">
            {[n.sourceLabel, relativeTime(n.createdAt)].filter(Boolean).join(" · ")}
          </span>
        </span>
        {!n.read && <span className={cn("mt-2 h-2 w-2 shrink-0 rounded-full", n.urgent ? "bg-status-redDot" : "bg-navy dark:bg-white")} aria-hidden />}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="-mr-2 h-8 w-8 shrink-0 text-muted" aria-label={t("Actions for {title}", { title: n.title })}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRead.mutate({ id: n.id, read: !n.read })}>
            {n.read ? t("Mark as unread") : t("Mark as read")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-status-redText"
            onSelect={() => remove.mutate(n.id, { onError: (e) => toast(errorMessage(e, t("Couldn't delete it.")), "error") })}
          >
            <Trash2 className="h-4 w-4" /> {t("Delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A page of this site named in a link's "to", never another site's address ("//host", "/\host"). */
const sitePath = (to: string | null) => (to && /^\/(?![/\\])/.test(to) ? to : null);

/**
 * /notifications/:id — where a notification email's link lands: mark it read,
 * then go to its page (or the list, when it has none). From a forwarded email
 * (someone else's), it goes to the page, which decides what they may see.
 * Emails name the page in the link too (?to=), so they still open it when the
 * notification itself can't be read: long gone, or the server didn't answer.
 */
export function NotificationOpenPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const to = sitePath(search.get("to"));
  const { data, error, isError, isFetching, refetch } = useNotification(id);
  const { setRead } = useNotificationActions();
  useEffect(() => {
    if (!data) {
      if (isError && to) navigate(to, { replace: true });
      return;
    }
    // A forwarded email's link: someone else's notification, so just go where it points.
    if ("forwarded" in data) return void navigate(data.link, { replace: true });
    if (!data.read) setRead.mutate({ id: data.id, read: true });
    navigate(data.link ?? "/notifications", { replace: true });
  }, [data, isError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nothing to open: an older email (no page in its link) whose notification is gone, or a failed request.
  const stuck = isError && !to;
  const gone = error instanceof ApiError && error.status === 404;
  return (
    <Page className="max-w-[720px]">
      <DesktopBackLink to="/notifications">{t("Notifications")}</DesktopBackLink>
      {!stuck ? (
        <LoadingState label={t("Opening…")} />
      ) : gone ? (
        <EmptyState
          icon={<Bell className="h-8 w-8" />}
          title={t("This link doesn't open anything now")}
          hint={t("It's from an older email whose notification has since been cleared. What it was about is still in Lantern Forms: open the form it came from and look under Entries.")}
        />
      ) : (
        <EmptyState
          icon={<Bell className="h-8 w-8" />}
          title={t("Couldn't open that just now")}
          hint={errorMessage(error, t("Check your connection and try again."))}
        />
      )}
      {stuck && (
        <div className="flex justify-center gap-2">
          {!gone && <Button disabled={isFetching} onClick={() => void refetch()}>{t("Try again")}</Button>}
          <Button variant="secondary" onClick={() => navigate(gone ? "/forms" : "/notifications")}>{gone ? t("Go to Forms") : t("See your notifications")}</Button>
        </div>
      )}
    </Page>
  );
}
