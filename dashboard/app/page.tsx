import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { TrendChart, type Series } from "@/components/charts";
import { KpiCard } from "@/components/kpi-card";
import { QuerySegments } from "@/components/query-controls";
import { RowLink } from "@/components/row-link";
import { TicketLink } from "@/components/ticket-link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getOverview } from "@/lib/data";
import type { Vars } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { SERIES_COLORS, agentLabel } from "@/lib/labels";
import { period } from "@/lib/period";
import { PERIODS, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const now = new Date();
  const [{ t, fmt }, o] = await Promise.all([getI18n(), getOverview({ ...query, now })]);
  const plans = o.autoIntake + o.stopped;
  const share = (n: number) => fmt.percent(plans ? n / plans : 0);
  const tickets = o.costs.byTicket;
  const perTicket = tickets.length ? tickets.reduce((n, b) => n + b.cost, 0) / tickets.length : 0;
  const range = t("overview.range", { from: fmt.date(period(query.days, now).start), to: fmt.date(now) });

  // Cost per agent: the 4 agents that spent most, and the rest.
  const top = o.costs.byAgent.slice(0, 4);
  const rest = o.costs.byAgent.slice(4).reduce((n, b) => n + b.cost, 0);
  const agentSeries: Series[] = [
    ...top.map((b, i) => ({ key: `a${i}`, label: agentLabel(b.key, t), color: SERIES_COLORS[i], total: b.cost })),
    ...(rest > 0 ? [{ key: "rest", label: t("overview.costChart.rest"), color: "var(--chart-5)", total: rest }] : []),
  ];
  const agentData = o.costs.byDay.map((d) => {
    const row: Record<string, string | number> = { date: d.date };
    top.forEach((b, i) => (row[`a${i}`] = d.agents[b.key] ?? 0));
    if (rest > 0) row.rest = Math.max(0, d.cost - top.reduce((n, b) => n + (d.agents[b.key] ?? 0), 0));
    return row;
  });

  const maxReason = Math.max(1, ...o.reasons.map((r) => r.count));

  return (
    <>
      <section className="flex flex-wrap gap-4 *:min-w-56">
        <KpiCard
          label={t("overview.kpi.auto.label")}
          value={fmt.number(o.autoIntake)}
          badge={share(o.autoIntake)}
          title={t("overview.kpi.auto.title")}
          sub={t("overview.kpi.auto.sub")}
          tone="auto"
        />
        <KpiCard
          label={t("overview.kpi.stopped.label")}
          value={fmt.number(o.stopped)}
          badge={share(o.stopped)}
          title={t("overview.kpi.stopped.title", { gate: o.stoppedByGate, none: o.stopped - o.stoppedByGate })}
          sub={t("overview.kpi.stopped.sub")}
          tone="destructive"
        />
        <KpiCard
          label={t("overview.kpi.delivered.label")}
          value={fmt.number(o.delivered)}
          badge={t("common.days", { n: query.days })}
          title={t("overview.kpi.delivered.title", { n: query.days })}
          sub={t("overview.kpi.delivered.sub")}
        />
        <KpiCard
          label={t("overview.kpi.waiting.label")}
          value={fmt.number(o.waiting)}
          badge={t("common.live")}
          title={t("overview.kpi.waiting.title", { plans: o.waitingPlans, blocked: o.waitingBlocked })}
          sub={o.oldestWaiting ? t("overview.kpi.waiting.oldest", { ago: fmt.ago(o.oldestWaiting, now) }) : t("overview.kpi.waiting.none")}
        />
        <KpiCard
          label={t("overview.kpi.cost.label")}
          value={fmt.currency(o.cost)}
          badge={t("common.days", { n: query.days })}
          title={t("overview.kpi.cost.title", { cost: fmt.currency(perTicket) })}
          sub={t("overview.kpi.cost.sub")}
        />
      </section>

      <section className="flex flex-col gap-4 lg:flex-row">
        <Card className="min-w-0 flex-1">
          <CardHeader>
            <CardTitle>{t("overview.plansChart.title")}</CardTitle>
            <CardDescription>{t("overview.plansChart.description", { range })}</CardDescription>
            <CardAction>
              <QuerySegments
                param="days"
                value={String(query.days)}
                fallback="14"
                options={PERIODS.map((d) => ({ value: String(d), label: t("common.days", { n: d }) }))}
              />
            </CardAction>
          </CardHeader>
          <CardContent>
            <TrendChart
              data={o.series}
              series={[
                { key: "auto", label: t("overview.plansChart.auto"), color: "var(--auto)" },
                { key: "stopped", label: t("overview.plansChart.stopped"), color: "var(--destructive)" },
              ]}
            />
          </CardContent>
        </Card>

        <Card className="lg:w-[400px] lg:shrink-0">
          <CardHeader>
            <CardTitle>{t("overview.reasons.title")}</CardTitle>
            <CardDescription>{t("overview.reasons.description", { n: o.stopped })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between gap-6">
            <div className="flex flex-col gap-2.5">
              {o.reasons.length === 0 && <p className="text-sm text-muted-foreground">{t("overview.reasons.empty")}</p>}
              {o.reasons.map((r) => {
                const label = r.key === "none" ? t("overview.reasons.none") : t("overview.reasons.gate", { gate: r.key.slice(5) });
                const pct = r.count / maxReason;
                return pct >= 0.3 ? (
                  <div key={r.key} className="flex items-center gap-2">
                    <div
                      className="flex h-8 items-center justify-between rounded-sm bg-destructive px-2.5 text-xs font-medium text-background"
                      style={{ width: `${Math.round(pct * 100)}%` }}
                    >
                      {label}
                      {pct === 1 && <span className="font-mono">{r.count}</span>}
                    </div>
                    {pct < 1 && <span className="font-mono text-xs font-medium">{r.count}</span>}
                  </div>
                ) : (
                  <div key={r.key} className="flex items-center gap-2">
                    <div className="h-8 w-1.5 shrink-0 rounded-sm bg-destructive" />
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <span className="font-mono text-xs font-medium">{r.count}</span>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-col gap-1 border-t pt-4">
              <span className="text-sm font-medium">{t("overview.reasons.gate4")}</span>
              <span className="text-sm text-muted-foreground">{t("overview.reasons.gate4Detail")}</span>
            </div>
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t("overview.costChart.title")}</CardTitle>
          <CardDescription>
            {t("overview.costChart.description", { cost: fmt.currency(o.cost), n: query.days, tokens: fmt.tokens(o.costs.total.tokens) })}
          </CardDescription>
          <CardAction>
            <Link href={href("/costs", query)} prefetch={false} className={buttonVariants({ variant: "outline", className: "h-8 shadow-xs" })}>
              {t("overview.costChart.details")}
            </Link>
          </CardAction>
        </CardHeader>
        <CardContent>
          <TrendChart data={agentData} series={agentSeries} money />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("overview.byCto.title")}</CardTitle>
          <CardDescription>{t("overview.byCto.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ByCtoTable rows={o.byCto} query={query} t={t} />
        </CardContent>
      </Card>
    </>
  );
}

type Row = Awaited<ReturnType<typeof getOverview>>["byCto"][number];

const STATE_DOT: Record<string, string> = { working: "bg-warning", waiting: "bg-destructive", idle: "bg-success" };

function ByCtoTable({ rows, query, t }: { rows: Row[]; query: { cto: string; days: number }; t: (k: string, v?: Vars) => string }) {
  const num = "w-[70px] shrink-0 text-right font-mono text-base";
  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className="min-w-[1100px]">
        <div className="flex h-10 items-center gap-3 border-b bg-muted/60 px-3 text-sm text-muted-foreground">
          <span className="w-[200px] shrink-0">{t("overview.byCto.cto")}</span>
          <span className="w-[140px] shrink-0">{t("overview.byCto.status")}</span>
          <span className="w-[220px] shrink-0">{t("overview.byCto.auto")}</span>
          <span className="w-[70px] shrink-0 text-right">{t("overview.byCto.leads")}</span>
          <span className="w-[70px] shrink-0 text-right">{t("overview.byCto.queue")}</span>
          <span className="w-[70px] shrink-0 text-right">{t("overview.byCto.prs")}</span>
          <span className="w-[90px] shrink-0 text-right">{t("overview.byCto.delivered")}</span>
          <span className="flex-1 pl-6">{t("overview.byCto.needsYou")}</span>
        </div>
        {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("common.empty")}</p>}
        {rows.map((r) => {
          const noData = r.state === "nodata";
          const plans = r.autoIntake + r.stopped;
          const first = r.needsYou[0];
          const pct = plans ? Math.round((r.autoIntake / plans) * 100) : 0;
          const select = href("/", { ...query, cto: r.cto });
          return (
            <RowLink key={r.cto} href={noData ? null : select} className="flex h-14 items-center gap-3 border-b px-3 last:border-b-0">
              <div className="flex w-[200px] shrink-0 flex-col gap-0.5">
                {noData ? (
                  <span className="text-base font-medium">{r.cto}</span>
                ) : (
                  <Link href={select} prefetch={false} className="text-base font-medium hover:underline">
                    {r.cto}
                  </Link>
                )}
                <span className="font-mono text-xs text-muted-foreground">
                  {r.address
                    ? `${r.address.split("/").at(-1)} · ${r.address.includes("/") ? t("overview.byCto.otherMac") : t("overview.byCto.thisMac")}`
                    : t("overview.byCto.notLive")}
                </span>
              </div>
              <div className="w-[140px] shrink-0">
                {noData ? (
                  <Badge variant="secondary">{t("overview.byCto.state.nodata")}</Badge>
                ) : (
                  <Badge variant="outline" className="gap-1.5">
                    <span className={cn("size-1.5 rounded-full", STATE_DOT[r.state])} />
                    {t(`overview.byCto.state.${r.state}`)}
                  </Badge>
                )}
              </div>
              <div className="flex w-[220px] shrink-0 items-center gap-2.5">
                {noData || !plans ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <>
                    <div className="flex h-2 w-[120px] overflow-hidden rounded-[4px] bg-destructive-muted">
                      <div className="h-2 bg-auto" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-[13px]">{pct}%</span>
                  </>
                )}
              </div>
              {[r.leads, r.queue, r.prs].map((n, i) => (
                <span key={i} className={cn(num, noData && "text-muted-foreground")}>
                  {noData ? "—" : n}
                </span>
              ))}
              <span className={cn(num, "w-[90px]", noData && "text-muted-foreground")}>{noData ? "—" : r.delivered}</span>
              <div className="flex flex-1 items-center gap-2 pl-6">
                {noData ? (
                  <span className="text-base text-muted-foreground">{t("overview.byCto.noDataHint")}</span>
                ) : first ? (
                  <>
                    <Badge className="bg-destructive text-background">{r.needsYou.length}</Badge>
                    <TicketLink id={first.ticket} url={first.url} />
                    <span className="text-base text-muted-foreground">
                      {first.status === "blocked"
                        ? t("overview.byCto.blocker")
                        : first.gates.length
                          ? t("overview.byCto.planGate", { gate: first.gates.join(", ") })
                          : t("overview.byCto.plan")}
                    </span>
                  </>
                ) : (
                  <span className="text-base text-muted-foreground">—</span>
                )}
              </div>
            </RowLink>
          );
        })}
      </div>
    </div>
  );
}
