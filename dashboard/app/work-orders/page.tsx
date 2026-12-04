// The Work orders board: five columns (planning, approval, running, review, done in the period). Below md, sections:
// what needs you, what runs on its own, what the Planner plans, and the done ones behind a row.
import { ChevronRightIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { QuerySearch, QuerySegments } from "@/components/query-controls";
import { RowLink } from "@/components/row-link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ApproveButton } from "@/components/work-order-client";
import { NeedsYouBadge, ScoreBox, ScorePanel, StepBar, kindLabel, shapeLabel, statusLabel, woHref, type T } from "@/components/work-orders";
import { canSend } from "@/lib/auth";
import { STEPS, getWorkOrders, type Stage, type WorkOrderFilter } from "@/lib/data";
import type { Fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { askHref, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type Card = Awaited<ReturnType<typeof getWorkOrders>>["workOrders"][number];
type Ctx = { t: T; fmt: Fmt; now: Date; query: { cto: string; days: number }; scoreHref: (ticket: string) => string; owner: boolean };

const FILTERS: WorkOrderFilter[] = ["all", "needs-you", "parents", "singles"];
const COUNT: Record<WorkOrderFilter, "all" | "needsYou" | "parents" | "singles"> = { all: "all", "needs-you": "needsYou", parents: "parents", singles: "singles" };
const COLUMNS: Stage[] = ["planning", "approval", "running", "review", "done"];

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const query = readQuery(sp);
  const filter = (FILTERS as string[]).includes(query.get("filter")) ? (query.get("filter") as WorkOrderFilter) : "all";
  const now = new Date();
  const [{ t, fmt }, r, h] = await Promise.all([getI18n(), getWorkOrders({ ...query, now, filter }), headers()]);
  const needle = query.q.toLowerCase();
  const shown = r.workOrders.filter((w) => !needle || `${w.ticket} ${w.title ?? ""}`.toLowerCase().includes(needle));
  const ctx: Ctx = { t, fmt, now, query, scoreHref: (ticket) => askHref("/work-orders", sp, ticket, "score"), owner: canSend(Object.fromEntries(h)) };
  const at = (stage: Stage) => shown.filter((w) => w.stage === stage);

  // Below md: what needs you (an approval always does), what runs on its own, what the Planner plans.
  const notDone = shown.filter((w) => w.stage !== "done");
  const mine = (w: Card) => w.needsYou > 0 || w.stage === "approval";
  const sections = [
    { key: "needsYou", title: t("wo.section.needsYou"), list: notDone.filter(mine) },
    { key: "alone", title: t("wo.section.alone"), list: notDone.filter((w) => !mine(w) && w.stage !== "planning") },
    { key: "planning", title: t("wo.column.planning"), list: notDone.filter((w) => !mine(w) && w.stage === "planning") },
  ];
  const done = at("done");

  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
          <QuerySearch value={query.q} placeholder={t("wo.search")} className="max-md:hidden" />
          <QuerySegments
            param="filter"
            value={filter}
            fallback="all"
            options={FILTERS.map((f) => ({
              value: f,
              label: (
                <>
                  {f === "needs-you" && <span className="size-1.5 rounded-full bg-destructive" />}
                  {t(`wo.filter.${f}`)} · {r.counts[COUNT[f]]}
                </>
              ),
            }))}
          />
        </div>
        <span className="hidden text-[13px] leading-4 text-muted-foreground md:inline">{t("wo.rule")}</span>
      </div>

      {shown.length === 0 && <p className="text-sm text-muted-foreground">{t("common.empty")}</p>}

      <div className="hidden items-start gap-4 overflow-x-auto pb-2 md:flex">
        {COLUMNS.map((stage) => (
          <section key={stage} className="flex min-w-[240px] flex-1 basis-0 flex-col gap-3 rounded-xl bg-primary-foreground p-3">
            <header className="flex items-center justify-between px-1 pt-1">
              <h2 className="text-sm leading-[18px] font-semibold">{t(`wo.column.${stage}`, { n: query.days })}</h2>
              <span className="font-mono text-[13px] leading-4 text-muted-foreground">{at(stage).length}</span>
            </header>
            {at(stage).map((w) => (
              <WorkOrderCard key={w.ticket} w={w} ctx={ctx} />
            ))}
          </section>
        ))}
      </div>

      <div className="flex flex-col gap-5 md:hidden">
        {sections.map(
          (s) =>
            s.list.length > 0 && (
              <section key={s.key} className="flex flex-col gap-3">
                <header className="flex items-center justify-between">
                  <h2 className="text-base leading-5 font-semibold">{s.title}</h2>
                  <span className="font-mono text-[13px] text-muted-foreground">{s.list.length}</span>
                </header>
                {s.list.map((w) => (
                  <WorkOrderCard key={w.ticket} w={w} ctx={ctx} />
                ))}
              </section>
            ),
        )}
        {done.length > 0 && (
          <details className="group rounded-xl bg-primary-foreground">
            <summary className="flex h-12 cursor-pointer list-none items-center justify-between px-3.5 text-sm text-neutral-600 [&::-webkit-details-marker]:hidden">
              {t("wo.section.done", { n: query.days, count: done.length })}
              <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <div className="flex flex-col gap-3 px-3 pb-3">
              {done.map((w) => (
                <WorkOrderCard key={w.ticket} w={w} ctx={ctx} />
              ))}
            </div>
          </details>
        )}
      </div>
      {query.get("score") && <ScorePanel ticket={query.get("score")} query={query} fromBoard />}
    </>
  );
}

const Foot = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("border-t border-neutral-100 pt-2.5 text-xs leading-4 text-muted-foreground", className)}>{children}</div>
);

function Dot({ tone }: { tone: "red" | "green" | "blue" | "hollow" }) {
  const cls = { red: "bg-destructive", green: "bg-success", blue: "bg-auto", hollow: "border border-neutral-400" }[tone];
  return <span className={cn("size-1.5 shrink-0 rounded-full", cls)} aria-hidden />;
}

// A child that is not done, on its parent's card: an open ask (red), held by the CTO (hollow), or running (green).
function ActiveChild({ a, t }: { a: NonNullable<Card["progress"]>["active"][number]; t: T }) {
  const asks = a.state !== a.status;
  return (
    <div className="flex items-center gap-2 text-xs leading-4">
      <Dot tone={asks ? "red" : a.held ? "hollow" : "green"} />
      <span className="min-w-[68px] shrink-0 font-mono">{a.ticket}</span>
      <span className={cn("truncate", asks ? "text-red-700" : a.held ? "text-muted-foreground" : "text-neutral-600")}>
        {asks ? kindLabel(t, a.state) : a.held ? t("wo.held") : statusLabel(t, a.status)}
      </span>
    </div>
  );
}

function Progress({ p, t, green }: { p: NonNullable<Card["progress"]>; t: T; green?: boolean }) {
  const pct = (n: number) => `${p.total ? Math.round((n / p.total) * 100) : 0}%`;
  const running = p.active.filter((a) => !a.held && a.status !== "ready").length;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs leading-4">
        <span className="text-neutral-600">{t("wo.childrenDone")}</span>
        <span className="font-mono">
          {p.done} / {p.total}
        </span>
      </div>
      <div className={cn("flex h-1.5 overflow-hidden rounded-[3px]", green ? "bg-success" : "bg-neutral-100")}>
        {!green && (
          <>
            <div className="bg-primary" style={{ width: pct(p.done) }} />
            <div className="bg-neutral-400" style={{ width: pct(running) }} />
          </>
        )}
      </div>
    </div>
  );
}

function WorkOrderCard({ w, ctx }: { w: Card; ctx: Ctx }) {
  const { t, fmt, now, query } = ctx;
  const open = woHref(w.ticket, query);
  const p = w.progress;
  const score = w.score && (
    <Link href={ctx.scoreHref(w.ticket)} scroll={false} prefetch={false}>
      <ScoreBox score={w.score} t={t} />
    </Link>
  );
  const last = w.last && `${w.last.text}${w.last.at ? ` · ${fmt.ago(w.last.at, now)}` : ""}`;
  // The Planner's three steps; a scored plan is on its last one.
  const planStep = w.status === "planning" && w.score ? 2 : Math.min(w.step, 2);

  let body: React.ReactNode = null;
  let foot: React.ReactNode = last && <Foot>{last}</Foot>;
  if (w.stage === "planning") {
    body = (
      <>
        <div className="flex flex-col gap-1.5">
          <StepBar step={planStep} to={3} />
          <span className="text-xs leading-4 text-neutral-600">
            {STEPS.slice(0, 3).map((k, i) => (
              <span key={k}>
                {i > 0 && " · "}
                <span className={cn(i === planStep && "font-semibold text-foreground")}>{t(`wo.steps.${k}`)}</span>
              </span>
            ))}
          </span>
        </div>
        {score}
      </>
    );
  } else if (w.stage === "approval") {
    body = score;
    foot = (
      <Foot className="flex flex-wrap gap-2">
        <Link href={ctx.scoreHref(w.ticket)} scroll={false} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "h-[30px] px-2.5 text-xs text-foreground")}>
          {t("wo.viewPlan")}
        </Link>
        {ctx.owner && !w.readOnly && w.status === "waiting_approval" && <ApproveButton ticket={w.ticket} />}
      </Foot>
    );
  } else if ((w.stage === "running" || w.stage === "done") && p) {
    const leads = p.active.filter((a) => a.lead && a.status !== "ready").length;
    body = (
      <>
        <Progress p={p} t={t} green={w.stage === "done"} />
        {p.active.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-neutral-100 pt-2.5">
            {p.active.slice(0, 4).map((a) => (
              <ActiveChild key={a.ticket} a={a} t={t} />
            ))}
          </div>
        )}
      </>
    );
    foot = <Foot>{w.stage === "done" ? (w.updatedAt ? t("wo.closed", { when: fmt.when(w.updatedAt, now) }) : last) : t("wo.leads", { n: leads })}</Foot>;
  } else if (w.stage === "running") {
    const scoreText = w.score && (w.score.autoRuns ? t("wo.score.ranAlone", { n: w.score.value }) : t("wo.score.value", { n: w.score.value }));
    body = <StepBar step={w.step} />;
    foot = (
      <Foot>
        {w.held ?? [scoreText, t("wo.step", { n: Math.min(w.step + 1, STEPS.length), total: STEPS.length })].filter(Boolean).join(" · ")}
      </Foot>
    );
  } else if (w.stage === "review") {
    body = w.pr && (
      <span className="flex items-center gap-1.5 text-xs leading-4 text-neutral-600">
        <Dot tone="blue" />
        PR #{w.pr.split("/").at(-1)}
      </span>
    );
    foot = w.pr && (
      <Foot>
        <a href={w.pr} target="_blank" rel="noreferrer" className={cn(buttonVariants(), "h-[30px] px-2.5 text-xs")}>
          {t("wo.reviewPr")}
        </a>
      </Foot>
    );
  } else if (w.stage === "done") {
    foot = w.updatedAt && <Foot>{t("wo.closed", { when: fmt.when(w.updatedAt, now) })}</Foot>;
  }

  return (
    <RowLink
      href={open}
      className={cn(
        "flex flex-col gap-2.5 rounded-lg border bg-background p-3.5 shadow-xs hover:bg-background",
        w.needsYou > 0 && "border-red-300",
        w.stage === "done" && "shadow-none",
      )}
    >
      <div className="flex flex-wrap gap-1.5">
        {w.stage === "done" && (
          <Badge variant="secondary" className="text-muted-foreground">
            {t("wo.stage.done")}
          </Badge>
        )}
        <NeedsYouBadge n={w.needsYou} t={t} />
        <Badge variant="secondary">{shapeLabel(t, w)}</Badge>
        {w.repo && <Badge variant="outline">{w.repo}</Badge>}
        {w.readOnly && (
          <Badge variant="outline" className="text-muted-foreground">
            {t("wo.v1")}
          </Badge>
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        {w.url ? (
          <a href={w.url} target="_blank" rel="noreferrer" className="w-fit font-mono text-xs leading-4 text-auto underline underline-offset-2">
            {w.ticket}
          </a>
        ) : (
          <span className="font-mono text-xs leading-4 text-auto">{w.ticket}</span>
        )}
        <Link href={open} prefetch={false} className={cn("text-sm leading-5 font-semibold", w.stage === "done" && "text-neutral-600")}>
          {w.title ?? w.ticket}
        </Link>
      </div>
      {body}
      {foot}
    </RowLink>
  );
}
