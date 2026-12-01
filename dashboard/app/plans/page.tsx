import { Badge } from "@/components/ui/badge";
import { InfoIcon } from "lucide-react";
import { QuerySearch, QuerySegments } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { getPlans } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import { readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type Plan = Awaited<ReturnType<typeof getPlans>>["plans"][number];

const FILTERS: Record<string, (p: Plan) => boolean> = {
  all: () => true,
  // The same "waits for you" as Overview: the ticket's state.md is plan_ready, design_ready or blocked.
  waiting: (p) => p.state === "waiting" || p.state === "blocked",
  approved: (p) => p.state === "approved",
  parents: (p) => p.kind === "parent-ticket" || p.kind === "project",
};

export default async function PlansPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, r] = await Promise.all([getI18n(), getPlans(query)]);
  const kind = query.get("kind") in FILTERS ? query.get("kind") : "all";
  const needle = query.q.toLowerCase();
  const found = r.plans.filter((p) => !needle || `${p.ticket ?? ""} ${p.title}`.toLowerCase().includes(needle));
  const shown = found.filter(FILTERS[kind]);
  const word = (group: string, key: string) => {
    const text = t(`plans.${group}.${key}`);
    return text.startsWith("plans.") ? key : text;
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <QuerySearch value={query.q} placeholder={t("plans.search")} />
          <QuerySegments
            param="kind"
            value={kind}
            fallback="all"
            options={Object.keys(FILTERS).map((k) => ({ value: k, label: `${t(`plans.filter.${k}`)} · ${found.filter(FILTERS[k]).length}` }))}
          />
        </div>
        <span className="text-[13px] text-muted-foreground">
          {t("plans.source")} <code className="font-mono text-foreground">$JIDOKA_VAULT/*/Tickets|Projetos|Projects/*/plan.md</code>
        </span>
      </div>

      {!r.available && (
        <Alert>
          <InfoIcon />
          <AlertTitle>{t("plans.noVault.title")}</AlertTitle>
          <AlertDescription>{t("plans.noVault.description")}</AlertDescription>
        </Alert>
      )}
      {r.available && shown.length === 0 && <p className="text-sm text-muted-foreground">{t("common.empty")}</p>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((p) => {
          const waiting = FILTERS.waiting(p);
          return (
            <div key={p.path} className="flex flex-col overflow-hidden rounded-xl border shadow-xs">
              <div className="flex grow flex-col gap-3 px-5 pt-5 pb-4">
                <div className="flex flex-wrap items-center gap-1.5 text-xs leading-4 font-medium">
                  {waiting ? (
                    <Badge className="bg-destructive text-background">{word("status", p.state)}</Badge>
                  ) : p.auto && p.state === "approved" ? (
                    <Badge className="bg-auto text-background">{t("plans.autoIntake")}</Badge>
                  ) : (
                    <Badge variant="secondary" className={cn(p.state !== "approved" && "text-muted-foreground")}>
                      {word("status", p.state)}
                    </Badge>
                  )}
                  <Badge variant="secondary">{word("kind", p.kind)}</Badge>
                  <Badge variant="outline">{p.repo}</Badge>
                </div>
                <div className="flex flex-col gap-1">
                  {p.ticket && <TicketLink id={p.ticket} url={p.ticketUrl} />}
                  <span className="text-base leading-[22px] font-semibold">{p.title}</span>
                </div>
                <div className="flex flex-wrap gap-4 text-[13px] text-muted-foreground">
                  <span>
                    <span className="font-mono text-foreground">{p.acs.length}</span> {t("plans.ac")}
                  </span>
                  {p.children.length > 0 && (
                    <span>
                      <span className="font-mono text-foreground">{p.children.length}</span> {t("plans.children", { done: p.childrenDone })}
                    </span>
                  )}
                  {p.gates.map((g) => (
                    <span key={g}>{t("plans.gate", { gate: g })}</span>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 border-t bg-primary-foreground px-5 py-3">
                <span className="text-[13px] text-muted-foreground">
                  {p.updatedAt ? t("plans.updated", { when: fmt.when(p.updatedAt) }) : ""}
                </span>
                <div className="flex gap-2">
                  <a href={p.goalUrl} className={buttonVariants({ variant: "outline", className: "h-8 px-3 text-[13px]" })}>
                    {t("plans.goal")}
                  </a>
                  <a href={p.url} className={buttonVariants({ className: "h-8 px-3 text-[13px]" })}>
                    {t("plans.open")}
                  </a>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
