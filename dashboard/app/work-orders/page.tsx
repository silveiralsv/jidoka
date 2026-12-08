// The Work orders list: the "Planejar" bar (?plan=<url>&account=<name> fills it, from the Notificações page), the
// "Precisa de você" filter and the seven statuses as tabs (?status), the client filter (?client, in the sidebar; below md
// a row of pills), and the top-level work orders grouped by client, the ones that need the user first. Every row opens
// its work order. Below md the week limit of each account sits under the title (the sidebar shows it from md).
import { headers } from "next/headers";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { PlanBar } from "@/components/plan-bar";
import { WeekBars } from "@/components/usage-bars";
import { WorkOrderRow } from "@/components/work-order-row";
import { mayWrite } from "@/lib/auth";
import { accountBars } from "@/lib/chat-view";
import { getClientSettings } from "@/lib/client-settings";
import { matchesClient } from "@/lib/clients";
import { getI18n } from "@/lib/i18n/server";
import { EFFORTS } from "@/lib/intake";
import { readLimits } from "@/lib/usage-limits";
import { clientHref, href, readQuery, type SearchParams } from "@/lib/query";
import { STATUSES, type Status } from "@/lib/status";
import { cn } from "@/lib/utils";
import { boardOf, listWorkOrders, needsYou, type WorkOrder } from "@/lib/work-orders";

// The repos of a group's rows and their children, by name: "app-alfa, app-beta".
const reposOf = (rows: WorkOrder[]): string => {
  const all = (l: WorkOrder[]): string[] => l.flatMap((w) => [...(w.repo ? [w.repo.split("/").at(-1)!] : []), ...all(w.children)]);
  return [...new Set(all(rows))].sort().join(", ");
};

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, list, settings, limits, h] = await Promise.all([getI18n(), listWorkOrders(), getClientSettings(), readLimits(), headers()]);
  const owner = mayWrite(Object.fromEntries(h));
  const week = new Map(limits.map((l) => [l.account, l.week?.used ?? null]));
  const planAccounts = settings.accounts.map((a) => ({ name: a.name, repos: a.repos.map((r) => r.path), week: week.get(a.name) ?? null, workspace: a.linear.workspace }));
  const plan = query.get("plan");
  const b = boardOf(list, query);
  const c = b.counts;
  // "esperam você": the work orders of the client filter, children included, with an open ask, a plan to approve, or blocked.
  const you = needsYou(list.filter((w) => matchesClient(w.client, query.client)));
  const summary = (
    [
      ["running", c.running],
      ["pr", c.pr_open],
      ["you", you],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([key, n], i) => (
      <span key={key} className={cn(key === "you" && "font-medium text-[#B45309]")}>
        {i > 0 && <span className="font-normal text-muted-foreground"> · </span>}
        {t(`workOrders.summary.${key}.${n === 1 ? "one" : "other"}`, { n })}
      </span>
    ));
  const tab = (s: "needs_you" | "all" | Status) => cn(
    "flex h-8 items-center gap-1.5 rounded-full border border-border px-2.5 text-[13px] leading-4 whitespace-nowrap text-neutral-700",
    "md:-mb-px md:h-auto md:rounded-none md:border-x-0 md:border-t-0 md:border-b-2 md:border-transparent md:px-0 md:pb-2.5 md:text-sm md:leading-5 md:text-muted-foreground",
    query.status === s && "border-primary bg-primary font-medium text-primary-foreground md:border-foreground md:bg-transparent md:text-foreground",
  );

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 md:items-baseline">
          <div className="flex min-w-0 items-center gap-3.5">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("nav.workOrders")}</h1>
            <ClientChip client={query.client} clearHref={clientHref("/work-orders", query, "all")} t={t} />
          </div>
          {/* Below md it shows the Planejar bar: the checkbox right after this row is its switch. */}
          <label
            htmlFor="plan-open"
            className="flex h-9 shrink-0 cursor-pointer items-center rounded-full bg-primary px-4 text-[15px] leading-5 font-medium text-primary-foreground md:hidden"
          >
            {t("planLink.open")}
          </label>
          {summary.length > 0 && <p className="basis-full text-sm leading-5 text-muted-foreground md:basis-auto">{summary}</p>}
        </div>
        <ClientPills path="/work-orders" query={query} t={t} />
        <div className="md:hidden">
          <WeekBars bars={accountBars(limits)} t={t} compact />
        </div>
        <input id="plan-open" type="checkbox" defaultChecked={!!plan} className="peer sr-only md:hidden" />
        <PlanBar
          accounts={planAccounts}
          efforts={EFFORTS}
          initialUrl={plan}
          initialAccount={query.get("account") || null}
          canEdit={owner}
          className="hidden peer-checked:flex md:flex"
        />
        <nav className="flex flex-wrap gap-1.5 md:flex-nowrap md:gap-5 md:border-b">
          {/* "Precisa de você": amber while some row needs the user, then a divider before the statuses. */}
          <Link
            href={href("/work-orders", query, { status: "needs_you" })}
            prefetch={false}
            aria-current={query.status === "needs_you" ? "page" : undefined}
            className={cn(
              tab("needs_you"),
              c.needs_you > 0 && "border-warning bg-warning/8 font-medium text-[#B45309] md:bg-transparent md:text-[#B45309]",
              c.needs_you > 0 && query.status === "needs_you" && "bg-warning/25 md:border-[#B45309]",
            )}
          >
            {c.needs_you > 0 && <span className="size-[7px] shrink-0 rounded-full bg-warning md:size-2" />}
            {t("status.needs_you")}
            <span className={cn("md:font-mono md:text-xs md:font-normal md:text-muted-foreground", c.needs_you > 0 && "md:font-semibold md:text-[#B45309]")}>{c.needs_you}</span>
          </Link>
          <span aria-hidden className="mt-0.5 hidden h-4 w-px shrink-0 self-start bg-border md:block" />
          {(["all", ...STATUSES] as const).map((s) => {
            const n = c[s];
            return (
              <Link
                key={s}
                href={href("/work-orders", query, { status: s === "all" ? null : s })}
                prefetch={false}
                aria-current={query.status === s ? "page" : undefined}
                className={cn(tab(s), s === "blocked" && n > 0 && "md:text-destructive")}
              >
                {t(`status.${s}`)}
                <span className={cn("md:font-mono md:text-xs md:font-normal md:text-muted-foreground", s === "blocked" && n > 0 && "md:text-destructive")}>{n}</span>
              </Link>
            );
          })}
        </nav>
      </div>
      {b.groups.length ? (
        <div className="flex flex-col gap-[18px] md:gap-[26px]">
          {b.groups.map((g) => (
            <details key={g.client ?? "none"} open className="group flex min-w-0 flex-col">
              <summary className="flex min-w-0 items-center gap-2 pb-2.5 md:pr-2 md:pb-2 md:pl-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                <h2 className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="shrink-0 text-[13px] leading-4 font-semibold md:text-sm md:leading-5">{g.client ?? t("nav.noClient")}</span>
                  <span className="font-mono text-xs leading-4 font-normal text-muted-foreground">{g.rows.length}</span>
                  <span className="hidden truncate font-mono text-xs leading-4 text-muted-foreground md:inline">{reposOf(g.rows)}</span>
                </h2>
                <span className="hidden w-[280px] shrink-0 text-xs leading-4 text-muted-foreground md:inline">{t("workOrders.columns.needsYou")}</span>
                <span className="hidden w-20 shrink-0 text-right text-xs leading-4 text-muted-foreground md:inline">{t("workOrders.columns.updated")}</span>
              </summary>
              {g.rows.map((w) => (
                <WorkOrderRow key={w.id} w={w} t={t} fmt={fmt} query={query} />
              ))}
            </details>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {query.client === "all" ? t("workOrders.empty") : t("workOrders.emptyClient", { client: query.client ?? t("nav.noClient") })}
        </p>
      )}
    </>
  );
}
