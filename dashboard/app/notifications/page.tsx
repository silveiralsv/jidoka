// Notificações: each account's Linear notifications, through its own token (AC24), unread ones marked. An issue with no
// work order can be planned (the link fills the Planejar bar of Work orders, on that account); one with a work order
// opens it (Planejar only for a visitor who may write). An account without a usable token, or that Linear refuses or does not answer, says so;
// one with only a Shortcut token says Shortcut has no notifications, and asks for no Linear token.
// The client filter (?client) keeps the account's group; the unread badge of the nav stays global.
import { headers } from "next/headers";
import Link from "next/link";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { workOrderHref } from "@/components/work-order-row";
import { mayWrite } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { filterNotifications, getNotifications, unreadCount, type NotificationGroup, type NotificationItem } from "@/lib/notifications";
import { clientHref, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type T = Awaited<ReturnType<typeof getI18n>>["t"];

// The type's own label, else its category's, else a plain "Notification": the type is a free string.
const labelOf = (n: NotificationItem, t: T) => {
  for (const key of [`notifications.type.${n.type}`, `notifications.category.${n.category}`]) if (t(key) !== key) return t(key);
  return t("notifications.generic");
};

const ACTION = "flex h-[30px] items-center rounded-md border px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted";

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, all, h] = await Promise.all([getI18n(), getNotifications(), headers()]);
  const groups = filterNotifications(all, query.client);
  const owner = mayWrite(Object.fromEntries(h));
  const unread = unreadCount(groups);
  const now = new Date();
  const summary = t(`notifications.summary.${unread === 0 ? "none" : unread === 1 ? "one" : "other"}`, { n: unread });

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
    const ago = fmt.ago(n.createdAt, now);
    return (
      <div key={n.id} className="flex flex-col gap-1 border-t py-3 md:h-[60px] md:flex-row md:items-center md:gap-0 md:py-0">
        <div className="flex items-center md:contents">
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
          <span className="ml-auto text-xs leading-4 text-muted-foreground md:hidden">{ago}</span>
        </div>
        <div className="flex min-w-0 grow flex-col gap-0.5 pl-6 md:pr-4 md:pl-0">
          <p className={cn("text-sm leading-5 wrap-anywhere max-md:line-clamp-2 md:truncate", n.read ? "text-muted-foreground" : "font-medium")}>
            {subject ? `${labelOf(n, t)}: ${subject}` : labelOf(n, t)}
          </p>
          {second && <p className="truncate text-xs leading-4 text-muted-foreground">{second}</p>}
        </div>
        <span className="hidden w-[90px] shrink-0 text-xs leading-4 text-muted-foreground md:block">{ago}</span>
        <div className="flex pt-1 pl-6 empty:hidden md:w-[150px] md:shrink-0 md:justify-end md:pt-0 md:pl-0 md:empty:flex">
          {n.workOrder ? (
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
          ) : null}
        </div>
      </div>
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
      </div>
      {groups.length ? (
        groups.map((g) => (
          <section key={g.account} className="flex min-w-0 flex-col">
            <h2 className="flex min-w-0 items-center gap-2.5 pb-2">
              <span className="shrink-0 font-mono text-sm leading-5 font-semibold">{g.account}</span>
              {g.workspace && <span className="truncate font-mono text-xs leading-4 text-muted-foreground">{t("notifications.workspace", { name: g.workspace })}</span>}
            </h2>
            <div className="flex flex-col border-b">{g.state === "ok" && g.items.length ? g.items.map((n) => row(g, n)) : state(g)}</div>
          </section>
        ))
      ) : (
        <p className="text-sm text-muted-foreground">
          {query.client === "all" ? t("notifications.noAccounts") : t("notifications.emptyClient", { client: query.client ?? t("nav.noClient") })}
        </p>
      )}
    </div>
  );
}
