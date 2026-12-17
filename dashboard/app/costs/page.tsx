import { InfoIcon } from "lucide-react";
import { DonutChart, WeekBars, type Series } from "@/components/charts";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { KpiCard } from "@/components/kpi-card";
import { QuerySegments, QuerySelect } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCosts, getWeekly } from "@/lib/costs";
import { getI18n } from "@/lib/i18n/server";
import { REST_COLOR, SERIES_COLORS, agentLabel, spaceLabel } from "@/lib/labels";
import { claudeHomes } from "@/lib/paths";
import { modelName } from "@/lib/pricing";
import { clientHref, PERIODS, readQuery, type SearchParams } from "@/lib/query";

const ROLES = new Set(["lead", "cto", "other"]);

export default async function CostsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const now = new Date();
  const project = query.get("project") || "all";
  const perTicket = query.get("basis") === "ticket";
  const [{ t, fmt }, c, w] = await Promise.all([
    getI18n(),
    getCosts({ days: query.days, now, client: query.client }),
    getWeekly({ now, client: query.client, project }),
  ]);
  // Per ticket: the agent's cost divided by the tickets it ran on; an agent with no ticket in both weeks is left out.
  const per = (cost: number, tickets: number) => (perTicket ? (tickets ? cost / tickets : 0) : cost);
  const weekRows = w.agents
    .filter((a) => !perTicket || a.currentTickets + a.previousTickets > 0)
    .slice(0, 8)
    .map((a) => ({ key: a.key, label: agentLabel(a.key, t), current: per(a.current, a.currentTickets), previous: per(a.previous, a.previousTickets) }));
  const weekNow = w.agents.reduce((n, a) => n + a.current, 0);
  const weekBefore = w.agents.reduce((n, a) => n + a.previous, 0);
  const weekLead = w.agents.find((a) => a.key === "lead");
  const weekFoot = {
    current: fmt.currency(weekNow),
    previous: fmt.currency(weekBefore),
    delta: weekBefore ? `${weekNow >= weekBefore ? "+" : "−"}${fmt.percent(Math.abs(weekNow - weekBefore) / weekBefore)}` : "—",
    tickets: weekLead?.currentTickets ?? 0,
    ticketsBefore: weekLead?.previousTickets ?? 0,
  };
  const total = c.total.cost;
  const share = (v: number) => fmt.percent(total ? v / total : 0);

  const peak = c.byDay.reduce((a, b) => (b.cost > a.cost ? b : a), c.byDay[0]);
  const ticketCost = c.byTicket.reduce((n, b) => n + b.cost, 0);
  const subagents = c.byAgent.filter((b) => !ROLES.has(b.key));
  const subagentCost = subagents.reduce((n, b) => n + b.cost, 0);
  const [model, model2, model3] = c.byModel;

  const agents = c.byAgent.slice(0, 9);
  const moreAgents = c.byAgent.slice(9);
  const maxAgent = agents[0]?.cost || 1;
  const agentColor = (i: number) => SERIES_COLORS[i] ?? (i === 4 ? "var(--chart-5)" : REST_COLOR);

  const spaces = c.bySpace.filter((b) => b.key).slice(0, 3);
  const otherSpaces = c.bySpace.filter((b) => !spaces.includes(b));
  const donut: (Series & { total: number; tokens: number })[] = [
    ...spaces.map((b, i) => ({ key: b.key, label: b.key, color: SERIES_COLORS[i], total: b.cost, tokens: b.tokens })),
    ...(otherSpaces.length
      ? [{ key: "rest", label: t("costs.bySpace.rest"), color: REST_COLOR, total: otherSpaces.reduce((n, b) => n + b.cost, 0), tokens: otherSpaces.reduce((n, b) => n + b.tokens, 0) }]
      : []),
  ];

  // Below md: the 4 agents that spent most and the rest.
  const mobileRest = c.byAgent.slice(4).reduce((n, b) => n + b.cost, 0);
  const mobileAgents = [
    ...c.byAgent.slice(0, 4).map((b, i) => ({ key: b.key, label: agentLabel(b.key, t), cost: b.cost, color: agentColor(i) })),
    ...(mobileRest > 0 ? [{ key: "rest", label: t("costs.byAgent.rest"), cost: mobileRest, color: "var(--chart-5)" }] : []),
  ];
  const maxMobile = Math.max(0, ...mobileAgents.map((a) => a.cost)) || 1;
  const pct = (v: number, of: number) => `${of ? Math.round((v / of) * 100) : 0}%`;

  const skills = c.bySkill.slice(0, 6);
  const skillCost = c.bySkill.reduce((n, b) => n + b.cost, 0);

  return (
    <>
      <ClientPills path="/costs" query={query} t={t} />
      <div className="flex items-center gap-3.5">
        <QuerySegments param="days" value={String(query.days)} fallback="14" options={PERIODS.map((d) => ({ value: String(d), label: t("common.days", { n: d }) }))} />
        <ClientChip client={query.client} clearHref={clientHref("/costs", query, "all")} t={t} />
      </div>
      {query.client !== "all" && c.total.tokens === 0 && (
        <p className="text-sm text-muted-foreground">{t("costs.emptyClient", { client: query.client ?? t("nav.noClient"), n: query.days })}</p>
      )}
      <Alert className="px-4 py-3 md:px-6 md:py-4">
        <InfoIcon />
        <AlertTitle>{t("costs.alert.title")}</AlertTitle>
        <AlertDescription>{t("costs.alert.description", { homes: claudeHomes().length })}</AlertDescription>
      </Alert>

      <section className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:gap-4 md:*:min-w-64">
        <KpiCard
          label={t("costs.kpi.total.label")}
          value={fmt.currency(total)}
          badge={t("common.days", { n: query.days })}
          title={t("costs.kpi.total.title", { perDay: fmt.currency(total / query.days), tokens: fmt.tokens(c.total.tokens) })}
          sub={peak && peak.cost > 0 ? t("costs.kpi.total.peak", { cost: fmt.currency(peak.cost), day: fmt.day(peak.date) }) : t("common.empty")}
        />
        <KpiCard
          label={t("costs.kpi.ticket.label")}
          value={fmt.currency(c.byTicket.length ? ticketCost / c.byTicket.length : 0)}
          badge={t("costs.kpi.ticket.badge")}
          title={t("costs.kpi.ticket.title", { n: c.byTicket.length })}
          sub={t("costs.kpi.ticket.sub", { pct: share(ticketCost) })}
        />
        <KpiCard
          label={t("costs.kpi.subagents.label")}
          value={share(subagentCost)}
          badge={t("costs.kpi.subagents.badge")}
          title={subagents[0] ? t("costs.kpi.subagents.title", { agent: agentLabel(subagents[0].key, t), pct: share(subagents[0].cost) }) : t("common.empty")}
          sub={t("costs.kpi.subagents.sub")}
          mobileBadge={false}
        />
        <KpiCard
          label={t("costs.kpi.model.label")}
          value={model ? share(model.cost) : "—"}
          badge={model ? modelName(model.key) : "—"}
          title={model2 ? `${modelName(model2.key)}: ${fmt.currency(model2.cost)}` : t("costs.kpi.model.only")}
          sub={model3 ? `${modelName(model3.key)}: ${fmt.currency(model3.cost)} · ${fmt.tokens(model3.tokens)} ${t("costs.tokens")}` : t("costs.kpi.model.sub")}
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t("costs.weekly.title")}</CardTitle>
          <CardDescription className="hidden md:block">{t("costs.weekly.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <QuerySelect
              param="project"
              value={project}
              fallback="all"
              options={[{ value: "all", label: t("costs.weekly.allProjects") }, ...w.projects.map((p) => ({ value: p, label: p }))]}
            />
            <QuerySegments
              param="basis"
              value={perTicket ? "ticket" : "total"}
              fallback="total"
              options={[
                { value: "total", label: t("costs.weekly.total") },
                { value: "ticket", label: t("costs.weekly.perTicket") },
              ]}
            />
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-[2px] bg-chart-5" />
              {t("costs.weekly.previous")}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-[2px] bg-chart-1" />
              {t("costs.weekly.current")}
            </span>
          </div>
          {weekRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("common.empty")}</p>
          ) : (
            <WeekBars data={weekRows} current={t("costs.weekly.current")} previous={t("costs.weekly.previous")} />
          )}
          <p className="border-t pt-3 text-[13px] text-muted-foreground">{t(perTicket ? "costs.weekly.footTicket" : "costs.weekly.foot", weekFoot)}</p>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3 md:gap-4 lg:flex-row">
        <Card className="min-w-0 flex-1">
          <CardHeader>
            <CardTitle>{t("costs.byAgent.title")}</CardTitle>
            <CardDescription className="hidden md:block">{t("costs.byAgent.description", { n: query.days })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            {agents.length === 0 && <p className="text-sm text-muted-foreground">{t("common.empty")}</p>}
            {mobileAgents.map((a) => (
              <div key={a.key} className="flex flex-col gap-1 md:hidden">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-xs">{a.label}</span>
                  <span className="font-mono text-[13px]">{fmt.money(a.cost)}</span>
                </div>
                <div className="flex h-2 rounded-[4px] bg-muted">
                  <div className="min-w-1 rounded-[4px]" style={{ width: pct(a.cost, maxMobile), backgroundColor: a.color }} />
                </div>
              </div>
            ))}
            {agents.map((b, i) => (
              <div key={b.key} className="hidden items-center gap-3 md:flex">
                <span className="w-[150px] shrink-0 truncate font-mono text-xs">{agentLabel(b.key, t)}</span>
                <div className="flex grow basis-0">
                  <div className="h-7 min-w-2 rounded-sm" style={{ width: `${Math.max(1, Math.round((b.cost / maxAgent) * 100))}%`, backgroundColor: agentColor(i) }} />
                </div>
                <span className="w-16 shrink-0 text-right font-mono text-xs text-muted-foreground">{fmt.tokens(b.tokens)}</span>
                <span className="w-[72px] shrink-0 text-right font-mono text-[13px]">{fmt.money(b.cost)}</span>
              </div>
            ))}
            <p className="mt-2 hidden border-t pt-3 text-[13px] text-muted-foreground md:block">
              {moreAgents.length
                ? t("costs.byAgent.footMore", { n: moreAgents.length, cost: fmt.currency(moreAgents.reduce((n, b) => n + b.cost, 0)) })
                : t("costs.byAgent.foot")}
            </p>
          </CardContent>
        </Card>

        <Card className="lg:w-[440px] lg:shrink-0">
          <CardHeader>
            <CardTitle>{t("costs.bySpace.title")}</CardTitle>
            <CardDescription className="hidden md:block">{t("costs.bySpace.description")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 md:gap-5">
            <div className="flex h-3 overflow-hidden rounded-sm bg-muted md:hidden">
              {donut.map((s) => (
                <div key={s.key} style={{ width: pct(s.total, total), backgroundColor: s.color }} />
              ))}
            </div>
            <DonutChart data={donut} center={fmt.currency(total)} caption={t("common.days", { n: query.days })} className="hidden md:flex" />
            <div className="flex flex-col gap-2.5">
              {donut.map((s) => (
                <div key={s.key} className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: s.color }} />
                  <span className="grow basis-0 truncate text-sm">{s.key === "rest" ? s.label : spaceLabel(s.key, t)}</span>
                  <span className="hidden font-mono text-xs text-muted-foreground md:inline">{fmt.tokens(s.tokens)}</span>
                  <span className="w-16 text-right font-mono text-[13px]">{fmt.money(s.total)}</span>
                  <span className="w-10 shrink-0 text-right text-sm text-muted-foreground">{share(s.total)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-3 md:gap-4 lg:flex-row">
        <Card className="min-w-0 flex-1">
          <CardHeader>
            <CardTitle>{t("costs.tickets.title")}</CardTitle>
            <CardDescription className="hidden md:block">{t("costs.tickets.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col md:hidden">
              {c.byTicket.length === 0 && <p className="border-t py-2.5 text-muted-foreground">{t("common.empty")}</p>}
              {c.byTicket.slice(0, 8).map((b) => (
                <div key={b.key} className="flex flex-col gap-1.5 border-t py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <TicketLink id={b.key} url={b.url} />
                    </span>
                    <span className="font-mono text-[13px]">{fmt.currency(b.cost)}</span>
                  </div>
                  <div className="flex h-1.5 overflow-hidden rounded-[3px] bg-chart-1" title={t("costs.tickets.splitHint")}>
                    <div className="bg-chart-2" style={{ width: pct(b.leadCost, b.cost) }} />
                  </div>
                </div>
              ))}
              <div className="flex gap-3.5 py-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-[2px] bg-chart-2" />
                  {t("agents.lead")}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-[2px] bg-chart-1" />
                  {t("costs.kpi.subagents.label")}
                </span>
              </div>
            </div>
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <Table>
                <TableHeader className="bg-muted/60">
                  <TableRow className="h-10 hover:bg-transparent">
                    <TableHead className="pl-3">{t("costs.tickets.ticket")}</TableHead>
                    <TableHead>{t("costs.tickets.space")}</TableHead>
                    <TableHead>{t("costs.tickets.split")}</TableHead>
                    <TableHead className="text-right">{t("costs.tokens")}</TableHead>
                    <TableHead className="pr-3 text-right">{t("costs.usd")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {c.byTicket.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="p-3 text-muted-foreground">
                        {t("common.empty")}
                      </TableCell>
                    </TableRow>
                  )}
                  {c.byTicket.slice(0, 8).map((b) => (
                    <TableRow key={b.key} className="h-11">
                      <TableCell className="pl-3">
                        <TicketLink id={b.key} url={b.url} />
                      </TableCell>
                      <TableCell className="text-sm">{b.space ?? "—"}</TableCell>
                      <TableCell>
                        <div className="flex h-1.5 w-[200px] overflow-hidden rounded-full bg-chart-1" title={t("costs.tickets.splitHint")}>
                          <div className="h-1.5 bg-chart-2" style={{ width: `${b.cost ? Math.round((b.leadCost / b.cost) * 100) : 0}%` }} />
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt.tokens(b.tokens)}</TableCell>
                      <TableCell className="pr-3 text-right font-mono text-sm">{fmt.money(b.cost)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:w-[440px] lg:shrink-0">
          <CardHeader>
            <CardTitle>{t("costs.bySkill.title")}</CardTitle>
            <CardDescription>{t("costs.bySkill.description", { pct: share(skillCost) })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between gap-4">
            <div className="flex flex-col">
              {skills.length === 0 && <p className="text-sm text-muted-foreground">{t("common.empty")}</p>}
              {skills.map((b) => (
                <div key={b.key} className="flex items-center justify-between gap-2 border-b py-2.5 last:border-b-0">
                  <span className="truncate font-mono text-xs">{b.key}</span>
                  <span className="flex items-center gap-3">
                    <span className="font-mono text-xs text-muted-foreground">{fmt.tokens(b.tokens)}</span>
                    <span className="w-14 text-right font-mono text-sm">{fmt.money(b.cost)}</span>
                  </span>
                </div>
              ))}
            </div>
            <p className="border-t pt-3 text-[13px] text-muted-foreground">{t("costs.bySkill.foot", { cost: fmt.currency(total - skillCost) })}</p>
          </CardContent>
        </Card>
      </section>
    </>
  );
}
