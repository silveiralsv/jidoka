// The Work orders list: the "Planejar" bar (?plan=<url>&account=<name> fills it, from the Notificações page), the six
// statuses as tabs (?status), the clients as filters (?client, in the sidebar; below md a select), and the top-level
// work orders grouped by client. Every row opens its work order. Below md the week limit of each account sits under
// the title (the sidebar shows it from md).
import { headers } from "next/headers";
import Link from "next/link";
import { PlanBar } from "@/components/plan-bar";
import { QuerySelect } from "@/components/query-controls";
import { WeekBars } from "@/components/usage-bars";
import { WorkOrderRow } from "@/components/work-order-row";
import { mayWrite } from "@/lib/auth";
import { accountBars } from "@/lib/chat-view";
import { getClientSettings } from "@/lib/client-settings";
import { getI18n } from "@/lib/i18n/server";
import { EFFORTS } from "@/lib/intake";
import { readLimits } from "@/lib/usage-limits";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { STATUSES } from "@/lib/status";
import { cn } from "@/lib/utils";
import { boardOf, listWorkOrders, needsYou, type WorkOrder } from "@/lib/work-orders";

// The repos of a group's rows and their children, by name: "app-alfa, app-beta".
const reposOf = (rows: WorkOrder[]): string => {
  const all = (l: WorkOrder[]): string[] => l.flatMap((w) => [...(w.repo ? [w.repo.split("/").at(-1)!] : []), ...all(w.children)]);
  return [...new Set(all(rows))].sort().join(", ");
};

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t }, list, settings, limits, h] = await Promise.all([getI18n(), listWorkOrders(), getClientSettings(), readLimits(), headers()]);
  const owner = mayWrite(Object.fromEntries(h));
  const week = new Map(limits.map((l) => [l.account, l.week?.used ?? null]));
  const planAccounts = settings.accounts.map((a) => ({ name: a.name, repos: a.repos.map((r) => r.path), week: week.get(a.name) ?? null, workspace: a.linear.workspace }));
  const plan = query.get("plan");
  const b = boardOf(list, query);
  const c = b.counts;
  const client = query.client === "all" ? null : (query.client ?? "none"); // the ?client of the links
  // "esperam você": the work orders of the client filter, children included, with an open ask, a plan to approve, or blocked.
  const you = needsYou(query.client === "all" ? list : list.filter((w) => w.client === query.client));
  const summary = (
    [
      ["running", c.running],
      ["pr", c.pr_open],
      ["you", you],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([key, n]) => t(`workOrders.summary.${key}.${n === 1 ? "one" : "other"}`, { n }))
    .join(" · ");

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 md:items-baseline">
          <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("nav.workOrders")}</h1>
          {/* Below md it shows the Planejar bar: the checkbox right after this row is its switch. */}
          <label
            htmlFor="plan-open"
            className="flex h-9 shrink-0 cursor-pointer items-center rounded-full bg-primary px-4 text-[15px] leading-5 font-medium text-primary-foreground md:hidden"
          >
            {t("planLink.open")}
          </label>
          <QuerySelect
            param="client"
            value={query.client === "all" ? "all" : (query.client ?? "none")}
            fallback="all"
            className="max-w-[55%] md:hidden"
            options={[
              { value: "all", label: `${t("nav.allClients")} ${b.clients.reduce((n, x) => n + x.count, 0)}` },
              ...b.clients.map((x) => ({ value: x.name ?? "none", label: `${x.name ?? t("nav.noClient")} ${x.count}` })),
            ]}
          />
          {summary && <p className="basis-full text-sm leading-5 text-muted-foreground md:basis-auto">{summary}</p>}
        </div>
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
          {(["all", ...STATUSES] as const).map((s) => {
            const n = c[s];
            return (
              <Link
                key={s}
                href={href("/work-orders", query, { status: s === "all" ? null : s, client })}
                prefetch={false}
                aria-current={query.status === s ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-full border border-border px-2.5 text-[13px] leading-4 whitespace-nowrap text-neutral-700",
                  "md:-mb-px md:h-auto md:rounded-none md:border-x-0 md:border-t-0 md:border-b-2 md:border-transparent md:px-0 md:pb-2.5 md:text-sm md:leading-5 md:text-muted-foreground",
                  query.status === s && "border-primary bg-primary font-medium text-primary-foreground md:border-foreground md:bg-transparent md:text-foreground",
                  s === "blocked" && n > 0 && "md:text-destructive",
                )}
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
            <section key={g.client ?? "none"} className="flex min-w-0 flex-col">
              <h2 className="flex min-w-0 items-center gap-2.5 pb-2.5 md:pb-2">
                <span className="shrink-0 text-[13px] leading-4 font-semibold md:text-sm md:leading-5">{g.client ?? t("nav.noClient")}</span>
                <span className="hidden truncate font-mono text-xs leading-4 text-muted-foreground md:inline">{reposOf(g.rows)}</span>
              </h2>
              {g.rows.map((w) => (
                <WorkOrderRow key={w.id} w={w} t={t} />
              ))}
            </section>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("workOrders.empty")}</p>
      )}
    </>
  );
}
