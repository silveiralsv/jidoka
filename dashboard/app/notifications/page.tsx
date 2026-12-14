// Notificações (RF10, AC14): only what the tracker tells, by board. Each board with a Linear token gets its Linear
// notifications through the board's token; a board with only a Shortcut token, or none, says so in one line; an
// account in no board keeps its own token's group (AC24). The tasks assigned to the user are on Tasks, not here. Each
// row says the status of the task it is about, or "Sem task": a task opens its page; an issue with no work order can be
// planned (the owner checks rows and plans them in one click, components/plan-many.tsx, or opens the Planejar bar of
// Tasks with its link). The client filter (?client) keeps the account's groups; the unread badge of the nav stays
// global. Every row ends with its date, the exact one on hover. The scheduler's alarms (AC10) come first, in their own
// group: what it saw, since when, and a link to the task (or the Log); they count in the badge and the header.
import { ChevronRightIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { PickRow, PlanMany, type PlanPick } from "@/components/plan-many";
import { SourceBadge, StatusIcon } from "@/components/task-bits";
import { notificationSummary } from "@/components/unread-badge";
import { readAlarms, type Alarm } from "@/lib/alarms";
import { mayWrite } from "@/lib/auth";
import { getBoardSettings } from "@/lib/board-settings";
import { getI18n } from "@/lib/i18n/server";
import { filterNotifications, getNotifications, unreadCount, type NotificationGroup, type NotificationItem } from "@/lib/notifications";
import { clientHref, href, readQuery, taskHref, type SearchParams } from "@/lib/query";
import { notificationHint } from "@/lib/task-view";
import { listTasks } from "@/lib/tasks";
import { cn } from "@/lib/utils";

type T = Awaited<ReturnType<typeof getI18n>>["t"];

// The type's own label, else its category's, else a plain "Notification": the type is a free string.
const labelOf = (n: NotificationItem, t: T) => {
  for (const key of [`notifications.type.${n.type}`, `notifications.category.${n.category}`]) if (t(key) !== key) return t(key);
  return t("notifications.generic");
};

const ACTION = "flex h-[30px] items-center rounded-md border px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted";

// The selection's key (lib/plan-many.ts Pick), and the notification that can be planned: an issue with no work order.
const noteKey = (g: NotificationGroup, n: NotificationItem) => `notification:${g.board ?? g.account}:${n.id}`;
const plannable = (n: NotificationItem) => n.kind === "issue" && !!n.ref && !!n.url && !n.workOrder;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, all, list, h, alarms] = await Promise.all([getI18n(), getNotifications(), listTasks(), headers(), readAlarms()]);
  // Only the boards' sources are read here: no git call for an org board's repos (`run` answers nothing).
  const { boards } = await getBoardSettings({ listTasks: async () => list, run: async () => "" });
  // With boards, an account in no board and with no token of its own has nothing to say here.
  const groups = filterNotifications(all, query.client).filter((g) => g.board || g.state !== "no_token" || !boards.length);
  const owner = mayWrite(Object.fromEntries(h));
  const unread = unreadCount(groups);
  const now = new Date();
  const summary = notificationSummary(t, unread, alarms.length);
  const taskOf = (ref: string | null) => (ref ? (list.tasks.find((x) => x.id.toUpperCase() === ref.toUpperCase()) ?? null) : null);
  // A board with no Linear token has no group: one line says why (Shortcut has no notifications, or no source).
  const hints =
    query.client === "all"
      ? boards.flatMap((b) => {
          if (all.some((g) => g.board === b.id)) return [];
          const hint = notificationHint(b.sources.filter((s) => s.last4 !== null || s.workspace !== null).map((s) => s.tracker));
          return hint ? [{ board: b, hint }] : [];
        })
      : [];
  // The rows the owner can check, in page order.
  const picks: PlanPick[] = owner
    ? groups.flatMap((g) =>
        (g.state === "ok" ? g.items : [])
          .filter(plannable)
          .map((n) => ({ key: noteKey(g, n), account: g.account, kind: "notification" as const, joins: null, ticket: n.ref!, id: n.id, board: g.board ?? null })),
      )
    : [];
  const [before, after] = t("notifications.onlyTracker", { tasks: "\u0000" }).split("\u0000");

  const state = (g: NotificationGroup) => {
    const key = { ok: "empty", no_token: "noToken", shortcut_only: "shortcutOnly", auth: "auth", unavailable: "unavailable" }[g.state];
    return (
      <p className="flex flex-wrap gap-x-2 border-t py-3.5 text-[13px] leading-5 text-muted-foreground">
        <span className={cn(g.state === "auth" && "text-destructive")}>{t(`notifications.${key}`)}</span>
        {(g.state === "no_token" || g.state === "auth") && (
          <Link href={g.board ? `/settings?board=${encodeURIComponent(g.board)}` : "/settings"} prefetch={false} className="font-medium text-foreground underline-offset-2 hover:underline">
            {t("notifications.toSettings")}
          </Link>
        )}
      </p>
    );
  };

  // An alarm: the ticket (else "Scheduler"), what stopped and since when, why in words, what the scheduler saw (the
  // role, the task's status), and a link that only opens a page. The scheduler's own line is only the tooltip. Its own
  // row, not a PickRow: it is never picked. Below md the lines stack under the ticket; from md they are the columns of
  // the notification rows, the icon in the dot's lane.
  const AMBER = "text-[#B45309]";
  const alarmRow = (a: Alarm) => {
    const task = taskOf(a.ticket);
    const k = `notifications.alarms.kind.${a.kind}`;
    const seen = [t(`${k}.role`), a.ticket && task && t(`tasks.status.${task.status}`)].filter(Boolean).join(" · ");
    const open = a.ticket ? href(taskHref(a.ticket), query) : "/log";
    return (
      <div
        key={a.id}
        className={cn("flex flex-col gap-1 border-t border-warning/30 px-4 py-3 first:border-t-0 md:h-[60px] md:flex-row md:items-center md:gap-0 md:py-0 md:pr-4", owner ? "md:pl-0" : "md:pl-3")}
      >
        <div className="flex items-center md:contents">
          {owner && <span className="hidden w-7 shrink-0 md:block" />}
          <span className="flex w-6 shrink-0">
            <TriangleAlertIcon className={cn("size-3.5", AMBER)} aria-hidden />
          </span>
          <span className="w-[96px] shrink-0 truncate font-mono text-[13px] leading-4">
            {a.ticket ? (
              <Link href={open} prefetch={false} className="underline underline-offset-2">
                {a.ticket}
              </Link>
            ) : (
              <span className="text-muted-foreground">{t("notifications.alarms.scheduler")}</span>
            )}
          </span>
          <time
            dateTime={a.since.toISOString()}
            title={fmt.exact(a.since)}
            className="ml-auto shrink-0 text-xs leading-4 whitespace-nowrap text-muted-foreground md:order-last md:ml-0 md:w-28 md:text-right"
          >
            {t("notifications.alarms.since", { time: fmt.when(a.since, now) })}
          </time>
        </div>
        <div className="flex min-w-0 grow flex-col gap-0.5 pl-6 md:pr-4 md:pl-0">
          <p className="text-sm leading-5 font-medium wrap-anywhere md:truncate">{t(`${k}.title`, { ago: fmt.ago(a.since, now), duration: fmt.duration(a.since, now) })}</p>
          <p title={a.seen || undefined} className="text-xs leading-4 text-muted-foreground max-md:line-clamp-2 md:truncate">
            {t(`${k}.text`, { time: fmt.time(a.since) })}
          </p>
          <p className={cn("text-xs leading-4 md:hidden", AMBER)}>{seen}</p>
        </div>
        <span className={cn("hidden w-[180px] shrink-0 items-center gap-1.5 text-[13px] leading-4 md:flex", AMBER)}>
          <span className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="truncate">{seen}</span>
        </span>
        <div className="flex pt-1 pl-6 md:min-w-[150px] md:shrink-0 md:justify-end md:pt-0 md:pl-0">
          <Link href={open} prefetch={false} className={cn(ACTION, "border-foreground bg-background")}>
            {t(a.ticket ? "notifications.alarms.openTask" : "notifications.alarms.openLog")}
          </Link>
        </div>
      </div>
    );
  };

  const row = (g: NotificationGroup, n: NotificationItem) => {
    const issue = n.kind === "issue" ? n.ref : null;
    const task = taskOf(issue);
    const comment = n.comment?.replace(/\s+/g, " ").trim() || null;
    const subject = comment ? `“${comment}”` : n.title;
    const linked = task ? t("notifications.task", { status: t(`tasks.status.${task.status}`) }) : t("notifications.noTask");
    const second = [comment && n.title, n.read && t("notifications.read")].filter(Boolean).join(" · ");
    return (
      <PickRow
        key={n.id}
        canEdit={owner}
        pick={plannable(n) ? noteKey(g, n) : null}
        lead={
          <>
            <span className="flex w-6 shrink-0">
              {!n.read && <span className="size-2 shrink-0 rounded-full bg-auto" role="img" aria-label={t("notifications.unread")} />}
            </span>
            <span className="w-[96px] shrink-0 truncate font-mono text-[13px] leading-4 text-muted-foreground">
              {issue && n.url ? (
                <a href={n.url} target="_blank" rel="noreferrer" className="hover:text-foreground">
                  {issue}
                </a>
              ) : (
                issue
              )}
            </span>
            {/* Below md at the right of the first line; from md the last column. */}
            <time
              dateTime={n.createdAt.toISOString()}
              title={fmt.exact(n.createdAt)}
              className="ml-auto shrink-0 text-xs leading-4 whitespace-nowrap text-muted-foreground md:order-last md:ml-0 md:w-24 md:text-right"
            >
              {fmt.ago(n.createdAt, now)}
            </time>
          </>
        }
        title={
          <p className={cn("text-sm leading-5 wrap-anywhere max-md:line-clamp-2 md:truncate", n.read ? "text-muted-foreground" : "font-medium")}>
            {subject ? `${labelOf(n, t)}: ${subject}` : labelOf(n, t)}
          </p>
        }
        note={
          <>
            {second}
            <span className="md:hidden">
              {second && " · "}
              {linked}
            </span>
          </>
        }
        cols={
          <span className="hidden w-[180px] shrink-0 items-center gap-1.5 text-[13px] leading-4 text-neutral-700 md:flex">
            {task && <StatusIcon status={task.status} />}
            <span className={cn("truncate", !task && "pl-5 text-muted-foreground")}>{linked}</span>
          </span>
        }
        action={
          task ? (
            <Link href={href(taskHref(task.id), query)} prefetch={false} className={cn(ACTION, "border-border")}>
              {t("notifications.open")}
            </Link>
          ) : owner && plannable(n) ? (
            <Link href={href("/tasks", query, { plan: n.url, account: g.account })} prefetch={false} className={cn(ACTION, "border-foreground")}>
              {t("notifications.plan")}
            </Link>
          ) : null
        }
      />
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 items-center gap-3.5">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("notifications.title")}</h1>
            <ClientChip client={query.client} clearHref={clientHref("/notifications", query, "all")} t={t} />
          </div>
          <p className="text-sm leading-5 text-muted-foreground">{summary}</p>
        </div>
        <ClientPills path="/notifications" query={query} t={t} />
        <p className="flex items-start gap-2.5 rounded-lg bg-muted px-3.5 py-2.5 text-[13px] leading-5 text-neutral-700 md:items-center md:px-4">
          <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground md:mt-0" />
          <span>
            {before}
            <Link href={href("/tasks", query)} prefetch={false} className="font-medium text-foreground underline underline-offset-2">
              {t("nav.tasks")}
            </Link>
            {after}
          </span>
        </p>
      </div>
      {alarms.length > 0 && (
        <details open className="group flex min-w-0 flex-col">
          <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
            <h2 className="shrink-0 text-[15px] leading-5 font-semibold">{t("notifications.alarms.title")}</h2>
            <span className={cn("hidden shrink-0 rounded-sm bg-warning/15 px-1.5 font-mono text-xs leading-5 md:inline", AMBER)}>{t("notifications.alarms.chip")}</span>
            <span className="ml-auto shrink-0 font-mono text-xs leading-4 text-muted-foreground">{alarms.length}</span>
          </summary>
          <p className="pt-1 pb-3 pl-6 text-[13px] leading-5 text-muted-foreground">
            <span className="md:hidden">{t("notifications.alarms.hintMobile")}</span>
            <span className="max-md:hidden">{t("notifications.alarms.hint")}</span>
          </p>
          <div className="flex flex-col rounded-lg border border-warning/40 bg-warning/7">{alarms.map(alarmRow)}</div>
        </details>
      )}
      {groups.length ? (
        // A checked row of a folded group still counts in the bar.
        <PlanMany picks={picks} canEdit={owner} query={{ days: query.days, client: query.client }}>
          {groups.map((g) => (
            // Native <details>: a group folds to its header line, with its count; open by default.
            <details key={g.board ?? g.account} open className="group flex min-w-0 flex-col">
              <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2.5 pb-2 [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                {g.board ? (
                  <>
                    <h2 className="shrink-0 text-[15px] leading-5 font-semibold">{g.name}</h2>
                    <SourceBadge tracker="linear" />
                  </>
                ) : (
                  <h2 className="shrink-0 font-mono text-sm leading-5 font-semibold">{g.account}</h2>
                )}
                {g.workspace && <span className="truncate font-mono text-xs leading-4 text-muted-foreground">{t("notifications.workspace", { name: g.workspace })}</span>}
                <span className="ml-auto shrink-0 font-mono text-xs leading-4 text-muted-foreground">{g.items.length}</span>
              </summary>
              <div className="flex flex-col border-b">{g.state === "ok" && g.items.length ? g.items.map((n) => row(g, n)) : state(g)}</div>
            </details>
          ))}
        </PlanMany>
      ) : (
        !hints.length && (
          <p className="text-sm text-muted-foreground">
            {query.client === "all" ? t("notifications.noAccounts") : t("notifications.emptyClient", { client: query.client ?? t("nav.noClient") })}
          </p>
        )
      )}
      {hints.map(({ board, hint }) => (
        <p key={board.id} className="flex items-center gap-2 border-t pt-3.5 text-[13px] leading-5 text-muted-foreground">
          {hint === "shortcut_only" && <SourceBadge tracker="shortcut" />}
          {t(`notifications.hint.${hint}`, { board: board.name })}
        </p>
      ))}
    </div>
  );
}
