// Notificações: each account's Linear notifications, through its own token (AC24), unread ones marked. An issue with no
// work order can be planned (the link fills the Planejar bar of Work orders, on that account); one with a work order
// opens it (Planejar only for a visitor who may write). An account without a usable token, or that Linear refuses or does not answer, says so;
// one with only a Shortcut token says Shortcut has no notifications, and asks for no Linear token.
// Under each account, its Linear and Shortcut Todo tickets without a work order (lib/assigned.ts), each with Planejar,
// or "Entra em <parent>" when its parent already has a plan; a tracker that fails is one muted line.
// The client filter (?client) keeps the account's groups; the unread badge of the nav stays global. Every row ends with
// its date, the exact one on hover. The owner can check the rows that can be planned and plan them in one click
// (components/plan-many.tsx); each row keeps its own button.
import { ChevronRightIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { PickRow, PlanMany, SelectAll, type PlanPick } from "@/components/plan-many";
import { PlanAssignedButton } from "@/components/work-order-actions";
import { listAssigned, type AssignedGroup, type AssignedItem } from "@/lib/assigned";
import { mayWrite } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { filterNotifications, getNotifications, unreadCount, type NotificationGroup, type NotificationItem } from "@/lib/notifications";
import { clientHref, href, readQuery, workOrderHref, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type T = Awaited<ReturnType<typeof getI18n>>["t"];

// The type's own label, else its category's, else a plain "Notification": the type is a free string.
const labelOf = (n: NotificationItem, t: T) => {
  for (const key of [`notifications.type.${n.type}`, `notifications.category.${n.category}`]) if (t(key) !== key) return t(key);
  return t("notifications.generic");
};

const ACTION = "flex h-[30px] items-center rounded-md border px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted";

// The selection's keys (lib/plan-many.ts Pick), and the notification that can be planned: an issue with no work order.
const noteKey = (account: string, n: NotificationItem) => `notification:${account}:${n.id}`;
const assignedKey = (account: string, i: AssignedItem) => `assigned:${account}:${i.tracker}:${i.identifier}`;
const plannable = (n: NotificationItem) => n.kind === "issue" && !!n.ref && !!n.url && !n.workOrder;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, all, assignedAll, h] = await Promise.all([getI18n(), getNotifications(), listAssigned(), headers()]);
  const groups = filterNotifications(all, query.client);
  const assigned = filterNotifications(assignedAll, query.client);
  const owner = mayWrite(Object.fromEntries(h));
  const unread = unreadCount(groups);
  const now = new Date();
  const summary = t(`notifications.summary.${unread === 0 ? "none" : unread === 1 ? "one" : "other"}`, { n: unread });
  const assignedOf = (account: string) => assigned.find((a) => a.account === account);
  // The rows the owner can check, in page order: each account's notifications, then its assigned tickets.
  const picks: PlanPick[] = owner
    ? groups.flatMap((g) => [
        ...(g.state === "ok" ? g.items : [])
          .filter(plannable)
          .map((n) => ({ key: noteKey(g.account, n), account: g.account, kind: "notification" as const, joins: null, ticket: n.ref!, id: n.id })),
        ...(assignedOf(g.account)?.items ?? []).map((i) => ({ key: assignedKey(g.account, i), account: g.account, kind: "assigned" as const, joins: i.joins, ticket: i.identifier, tracker: i.tracker })),
      ])
    : [];

  const state = (g: NotificationGroup) => {
    const key = { ok: "empty", no_token: "noToken", shortcut_only: "shortcutOnly", auth: "auth", unavailable: "unavailable" }[g.state];
    const text = t(`notifications.${key}`);
    return (
      <p className="flex flex-wrap gap-x-2 border-t py-3.5 text-[13px] leading-5 text-muted-foreground">
        <span className={cn(g.state === "auth" && "text-destructive")}>{text}</span>
        {(g.state === "no_token" || g.state === "auth") && (
          <Link href={`/settings?account=${encodeURIComponent(g.account)}`} prefetch={false} className="font-medium text-foreground underline-offset-2 hover:underline">
            {t("notifications.toSettings")}
          </Link>
        )}
      </p>
    );
  };

  const row = (g: NotificationGroup, n: NotificationItem) => {
    const issue = n.kind === "issue" ? n.ref : null;
    const comment = n.comment?.replace(/\s+/g, " ").trim() || null;
    const subject = comment ? `“${comment}”` : n.title;
    const second = [
      comment && n.title,
      n.workOrder ? t("notifications.workOrder", { id: n.workOrder }) : issue ? t("notifications.noWorkOrder") : null,
      n.read && t("notifications.read"),
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <PickRow
        key={n.id}
        canEdit={owner}
        pick={plannable(n) ? noteKey(g.account, n) : null}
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
        note={second || null}
        action={
          n.workOrder ? (
            <Link href={href(workOrderHref(n.workOrder), query)} prefetch={false} className={cn(ACTION, "border-border")}>
              {t("notifications.open")}
            </Link>
          ) : owner && issue && n.url ? (
            <Link
              href={href("/work-orders", query, { plan: n.url, account: g.account })}
              prefetch={false}
              className={cn(ACTION, "border-foreground")}
            >
              {t("notifications.plan")}
            </Link>
          ) : null
        }
      />
    );
  };

  // "Atribuídos a você, sem work order": the account's assigned tickets, then a line per tracker that failed.
  const assignedBlock = (a: AssignedGroup | undefined) =>
    a &&
    (a.items.length > 0 || a.errors.length > 0) && (
      <div className="flex flex-col border-b pt-4">
        <h3 className="flex h-8 items-center gap-2 border-t text-xs leading-4 font-medium">
          {owner && a.items.length > 0 && <SelectAll keys={a.items.map((i) => assignedKey(a.account, i))} label={t("notifications.assigned.title")} />}
          {t("notifications.assigned.title")}
          <span className="font-mono font-normal text-muted-foreground">{a.items.length}</span>
        </h3>
        {a.items.map((i) => (
          <PickRow
            key={`${i.tracker}:${i.identifier}`}
            canEdit={owner}
            pick={assignedKey(a.account, i)}
            lead={
              <>
                <span className="w-6 shrink-0" />
                <a href={i.url} target="_blank" rel="noreferrer" className="w-[96px] shrink-0 truncate font-mono text-[13px] leading-4 text-muted-foreground hover:text-foreground">
                  {i.identifier}
                </a>
                <time
                  dateTime={i.updatedAt?.toISOString()}
                  title={i.updatedAt ? fmt.exact(i.updatedAt) : undefined}
                  className="ml-auto shrink-0 text-xs leading-4 whitespace-nowrap text-muted-foreground md:order-last md:ml-0 md:w-24 md:text-right"
                >
                  {fmt.ago(i.updatedAt, now)}
                </time>
              </>
            }
            title={<p className="text-sm leading-5 font-medium wrap-anywhere max-md:line-clamp-2 md:truncate">{i.title}</p>}
            note={i.joins ? t("notifications.assigned.childOf", { parent: i.joins }) : t("notifications.assigned.todoIn", { tracker: i.tracker === "linear" ? "Linear" : "Shortcut" })}
            action={<PlanAssignedButton account={a.account} tracker={i.tracker} identifier={i.identifier} joins={i.joins} canEdit={owner} />}
          />
        ))}
        {a.errors.map((e) => {
          const [tracker, reason] = e.split(" ");
          return (
            <p key={e} className="border-t py-3 text-[13px] leading-5 text-muted-foreground">
              {t("notifications.assigned.unavailable", { tracker, reason })}
            </p>
          );
        })}
      </div>
    );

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
      </div>
      {groups.length ? (
        // A checked row of a folded account still counts in the bar.
        <PlanMany picks={picks} canEdit={owner} query={{ days: query.days, client: query.client }}>
          {groups.map((g) => (
            // Native <details>: an account folds to its header line, with its counts; open by default.
            <details key={g.account} open className="group flex min-w-0 flex-col">
              <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2.5 pb-2 [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                <h2 className="shrink-0 font-mono text-sm leading-5 font-semibold">{g.account}</h2>
                {g.workspace && <span className="truncate font-mono text-xs leading-4 text-muted-foreground">{t("notifications.workspace", { name: g.workspace })}</span>}
                <span className="ml-auto shrink-0 font-mono text-xs leading-4 text-muted-foreground">
                  {g.items.length + (assignedOf(g.account)?.items.length ?? 0)}
                </span>
              </summary>
              <div className="flex flex-col border-b">{g.state === "ok" && g.items.length ? g.items.map((n) => row(g, n)) : state(g)}</div>
              {assignedBlock(assignedOf(g.account))}
            </details>
          ))}
        </PlanMany>
      ) : (
        <p className="text-sm text-muted-foreground">
          {query.client === "all" ? t("notifications.noAccounts") : t("notifications.emptyClient", { client: query.client ?? t("nav.noClient") })}
        </p>
      )}
    </div>
  );
}
