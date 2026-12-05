// One work order: its header and links, the "Now" strip (what runs, what needs you, why it waits or the next child,
// done), the steps (single and child) or the children by state (parent), what needs you (asks with the reply box, a
// plan to approve, a PR to review, a blocker), the planned files and its Log.
import { ChevronRightIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ApproveButton, ResumeButton, WorkOrderReply } from "@/components/work-order-client";
import { Dot, ScorePanel, kindLabel, needText, reasonLine, reasonParts, shapeLabel, statusLabel, woHref, type T, type Tone } from "@/components/work-orders";
import { canSend } from "@/lib/auth";
import { STEPS, getWorkOrder, lineStep, stageOf, type Need, type Running } from "@/lib/data";
import type { Fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { askHref, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type WorkOrder = NonNullable<Awaited<ReturnType<typeof getWorkOrder>>>;
type Ask = WorkOrder["asks"][number];
type Groups = NonNullable<WorkOrder["groups"]>;
type Query = { cto: string; days: number };

const SITES: Record<string, string> = { "linear.app": "Linear", "app.shortcut.com": "Shortcut" };
// "https://linear.app/..." -> "Linear"; another host stays as it is.
const site = (url: string) => {
  const host = /^https?:\/\/([^/:?#]+)/.exec(url)?.[1] ?? url;
  return SITES[host] ?? host.replace(/^www\./, "");
};
const prNumber = (url: string) => `#${url.split("/").at(-1)}`;
const label = "text-base leading-5 font-semibold";

export default async function WorkOrderPage({ params, searchParams }: { params: Promise<{ ticket: string }>; searchParams: Promise<SearchParams> }) {
  const [{ ticket: raw }, sp] = await Promise.all([params, searchParams]);
  const query = readQuery(sp);
  const ticket = decodeURIComponent(raw);
  const [{ t, fmt }, w, h] = await Promise.all([getI18n(), getWorkOrder({ ticket }), headers()]);
  const board = href("/work-orders", query);
  if (!w) {
    return (
      <div className="flex flex-col gap-3">
        <Link href={board} prefetch={false} className="text-[15px] text-auto">
          ‹ {t("nav.workOrders")}
        </Link>
        <p className="text-sm text-muted-foreground">{t("wo.detail.notFound")}</p>
      </div>
    );
  }
  const now = new Date();
  const owner = canSend(Object.fromEntries(h));
  const self = `/work-orders/${encodeURIComponent(w.ticket)}`;
  const scoreHref = (ticket: string) => askHref(self, sp, ticket, "score");
  const p = w.progress;
  const scoreText = w.score && (w.score.autoRuns && w.stage !== "planning" && w.stage !== "approval" ? t("wo.score.ranAlone", { n: w.score.value }) : t("wo.score.value", { n: w.score.value }));
  const score = scoreText && (
    <>
      {" · "}
      <Link href={scoreHref(w.ticket)} scroll={false} prefetch={false} className="hover:underline">
        {scoreText}
      </Link>
    </>
  );
  const meta = [shapeLabel(t, w), w.repo].filter(Boolean).join(" · ");

  const links = [
    w.links.goal && { href: w.links.goal, text: "goal.md", short: "goal.md", main: false },
    w.links.plan && { href: w.links.plan, text: "plan.md", short: "plan.md", main: false },
    w.links.pr && { href: w.links.pr, text: t("wo.detail.openPr"), short: `PR ${prNumber(w.links.pr)}`, main: false },
    w.links.url && { href: w.links.url, text: t("wo.detail.openIn", { site: site(w.links.url) }), short: `${site(w.links.url)} ↗`, main: true },
  ].filter((l): l is { href: string; text: string; short: string; main: boolean } => !!l);
  const buttons = (className: string) =>
    links.length > 0 && (
      <div className={cn("flex shrink-0 gap-2", className)}>
        {links.map((l) => (
          <a
            key={l.href}
            href={l.href}
            target={l.href.startsWith("http") ? "_blank" : undefined}
            rel="noreferrer"
            className={cn(buttonVariants({ variant: l.main ? "default" : "outline" }), "h-9 px-3.5 max-md:flex-1 max-md:text-[13px]")}
          >
            <span className="md:hidden">{l.short}</span>
            <span className="max-md:hidden">{l.text}</span>
          </a>
        ))}
      </div>
    );

  return (
    <>
      <div className="-mx-4 -mt-4 flex flex-col gap-2.5 border-b px-4 pt-2 pb-4 md:-mx-6 md:-mt-6 md:gap-3.5 md:px-8 md:pt-7 md:pb-6">
        <div className="flex items-center justify-between md:hidden">
          <Link href={board} prefetch={false} className="text-sm leading-[18px] text-auto">
            ‹ {t("nav.workOrders")}
          </Link>
          <span className="font-mono text-xs text-muted-foreground">{w.ticket}</span>
        </div>
        <div className="flex flex-col gap-2.5 md:flex-row md:items-start md:justify-between md:gap-6">
          <div className="flex min-w-0 flex-col gap-2.5 md:gap-2">
            <p className="text-[13px] leading-4 text-muted-foreground max-md:hidden">
              <Link href={board} prefetch={false} className="hover:underline">
                {t("nav.workOrders")}
              </Link>
              {w.parent && !w.readOnly && (
                <>
                  {" / "}
                  <Link href={woHref(w.parent, query)} prefetch={false} className="font-mono text-auto hover:underline">
                    {w.parent}
                  </Link>
                </>
              )}
              {" / "}
              <span className="font-mono text-auto">{w.ticket}</span>
              {meta && ` · ${meta}`}
              {score}
            </p>
            <h1 className="text-[22px] leading-7 font-bold tracking-tight wrap-anywhere md:text-[28px] md:leading-[34px]">{w.title ?? w.ticket}</h1>
            <p className="text-xs leading-4 text-muted-foreground md:hidden">
              {[meta, p && t("wo.now.doneOf", { done: p.done, total: p.total })].filter(Boolean).join(" · ")}
              {score}
            </p>
          </div>
          {buttons("max-md:hidden")}
        </div>
        <NowStrip w={w} t={t} fmt={fmt} now={now} query={query} owner={owner} />
        {buttons("md:hidden")}
      </div>

      {w.readOnly && <p className="rounded-lg border px-3.5 py-3 text-[13px] leading-5 text-muted-foreground">{t("wo.v1Note")}</p>}
      {w.shape !== "parent" && <Steps w={w} t={t} fmt={fmt} now={now} />}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-4 md:gap-5">
          {w.groups && <RunningGroup list={w.groups.running} t={t} fmt={fmt} now={now} query={query} />}
          <NeedsYou w={w} t={t} fmt={fmt} now={now} owner={owner} focus={query.get("ask")} askLink={(ref) => askHref(self, sp, ref)} scoreHref={scoreHref} query={query} />
          {w.groups && <WaitingGroup list={w.groups.waiting} t={t} query={query} />}
          {w.groups && <DoneGroup list={w.groups.done} t={t} fmt={fmt} now={now} query={query} />}
        </div>
        <aside className="flex flex-col gap-6 lg:w-[400px] lg:shrink-0">
          {w.plannedFiles.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className={label}>{t("wo.detail.plannedFiles")}</h2>
              <ul className="flex flex-col gap-1 font-mono text-xs leading-4 text-neutral-700">
                {w.plannedFiles.map((f) => (
                  <li key={f} className="wrap-anywhere">
                    {f}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <WorkOrderLog w={w} t={t} fmt={fmt} now={now} full={href("/log", query, { q: w.ticket })} />
        </aside>
      </div>
      {query.get("score") && <ScorePanel ticket={query.get("score")} query={query} fromBoard={false} />}
    </>
  );
}

const NOW_TONE: Record<WorkOrder["now"]["state"], Tone> = { running: "running", needs_you: "needs", waiting: "waiting", done: "done" };
const runText = (t: T, fmt: Fmt, now: Date, r: Running) =>
  [`${r.who === "lead" ? "Lead" : "Planner"} · ${statusLabel(t, r.phase)}`, r.last?.text, r.last?.at && fmt.ago(r.last.at, now)].filter(Boolean).join(" · ");

// Now: the state, and one sentence on what runs, what waits for you, why it waits or the child that starts next.
function NowStrip({ w, t, fmt, now, query, owner }: { w: WorkOrder; t: T; fmt: Fmt; now: Date; query: Query; owner: boolean }) {
  const { state, reason, next } = w.now;
  const p = w.progress;
  const title = state === "done" && w.status !== "done" ? statusLabel(t, w.status) : t(`wo.now.${state}`);
  const lines: React.ReactNode[] = [];
  if (w.run) lines.push(runText(t, fmt, now, w.run));
  else if (state === "running" && w.groups) lines.push(t("wo.now.childrenRunning", { n: w.groups.running.length }));
  if (state === "needs_you") lines.push(t("wo.now.needs", { n: w.needs.length }));
  if (reason)
    lines.push(
      reason.kind === "project_on_hold" && w.heldSince ? [t("wo.board.since", { when: fmt.date(w.heldSince) }), reason.text].filter(Boolean).join(": ") : reasonLine(t, reason),
    );
  if (next && reason?.kind !== "project_on_hold")
    lines.push(
      <>
        {t("wo.now.next")}{" "}
        <Link href={woHref(next.ticket, query)} prefetch={false} className="font-mono text-auto">
          {next.ticket}
        </Link>
        : {reasonLine(t, next.reason)}
      </>,
    );
  if (state === "done" && w.updatedAt) lines.push(t("wo.closed", { when: fmt.when(w.updatedAt, now) }));
  if (!lines.length) lines.push(t("wo.now.nothing"));
  const resume = owner && w.shape === "parent" && w.status === "on_hold";
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border bg-primary-foreground px-3.5 py-3 md:flex-row md:items-center md:gap-5 md:px-5 md:py-4">
      <div className="flex shrink-0 items-center gap-2 md:gap-2.5">
        <Dot tone={NOW_TONE[state]} className="size-2.5 md:size-3" />
        <span className="text-sm leading-[18px] font-semibold md:text-base md:leading-5">{title}</span>
      </div>
      <span className="h-7 w-px shrink-0 bg-border max-md:hidden" aria-hidden />
      <p className="min-w-0 text-[13px] leading-[19px] text-neutral-800 wrap-anywhere md:text-sm md:leading-5">
        {lines.map((l, i) => (
          <span key={i}>
            {i > 0 && " · "}
            {l}
          </span>
        ))}
      </p>
      {(resume || p) && (
        <div className="flex shrink-0 items-center gap-4 md:ml-auto">
          {resume && <ResumeButton ticket={w.ticket} />}
          {p && (
            <span className="text-[13px] leading-4 text-neutral-600 max-md:hidden">
              <span className="font-mono font-semibold text-foreground">{p.done}</span> {t("wo.now.ofDone", { total: p.total })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// A group's title: its dot and count; empty below md, a muted "none" after it.
function GroupHead({ tone, title, n, sub, none }: { tone: Tone; title: string; n: number; sub?: string; none?: string }) {
  return (
    <header className="flex flex-wrap items-center gap-2">
      <Dot tone={tone} />
      <h2 className="text-sm leading-[18px] font-semibold md:text-[15px]">
        {title} · {n}
      </h2>
      {sub && <span className="text-[13px] leading-4 text-muted-foreground max-md:hidden">{sub}</span>}
      {n === 0 && none && <span className="text-xs leading-4 text-neutral-400 md:hidden">{none}</span>}
    </header>
  );
}

const Empty = ({ text }: { text: string }) => (
  <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-3 text-[13px] leading-4 text-muted-foreground max-md:hidden">{text}</p>
);
const listCls = "flex flex-col overflow-hidden rounded-xl border";
const row = "flex flex-col gap-0.5 border-b border-neutral-100 px-3.5 py-3 last:border-b-0 md:min-h-[52px] md:flex-row md:items-center md:gap-4 md:px-4 md:py-2";
const ticketCls = "font-mono text-xs leading-4 text-auto md:w-[88px] md:shrink-0";

function RunningGroup({ list: items, t, fmt, now, query }: { list: Running[]; t: T; fmt: Fmt; now: Date; query: Query }) {
  return (
    <section className="flex flex-col gap-2">
      <GroupHead tone="running" title={t("wo.now.running")} n={items.length} none={t("wo.now.none")} />
      {items.length === 0 ? (
        <Empty text={t("wo.now.emptyRunning")} />
      ) : (
        <div className={listCls}>
          {items.map((r) => {
            const who = `${r.who === "lead" ? "Lead" : "Planner"} · ${statusLabel(t, r.phase)}`;
            const last = r.last && [r.last.text, r.last.at && fmt.ago(r.last.at, now)].filter(Boolean).join(" · ");
            return (
              <div key={r.ticket} className={row}>
                <span className="flex justify-between gap-2 md:contents">
                  <Link href={woHref(r.ticket, query)} prefetch={false} className={ticketCls}>
                    {r.ticket}
                  </Link>
                  <span className="text-xs leading-4 text-green-700 md:order-last md:w-[180px] md:shrink-0 md:text-[13px] md:text-foreground">{who}</span>
                </span>
                <span className="flex min-w-0 grow flex-col gap-0.5">
                  <span className="text-sm leading-[18px]">{r.title ?? r.ticket}</span>
                  {last && <span className="truncate text-xs leading-4 text-muted-foreground">{last}</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function WaitingGroup({ list: items, t, query }: { list: Groups["waiting"]; t: T; query: Query }) {
  return (
    <section className="flex flex-col gap-2">
      <GroupHead tone="waiting" title={t("wo.now.waitingGroup")} n={items.length} none={t("wo.now.none")} />
      {items.length === 0 ? (
        <Empty text={t("wo.now.emptyWaiting")} />
      ) : (
        <div className={listCls}>
          {items.map((w) => {
            const r = reasonParts(t, w.reason);
            return (
              <div key={w.ticket} className={row}>
                <span className="flex justify-between gap-2 md:contents">
                  <Link href={woHref(w.ticket, query)} prefetch={false} className={ticketCls}>
                    {w.ticket}
                  </Link>
                  <span className="text-xs leading-4 font-semibold md:hidden">{r.label}</span>
                </span>
                <span className="min-w-0 grow text-sm leading-[18px]">{w.title ?? w.ticket}</span>
                {r.detail && <span className="text-xs leading-4 text-neutral-600 md:hidden">{r.detail}</span>}
                <span className="w-[360px] shrink-0 text-[13px] leading-4 text-neutral-600 max-md:hidden">
                  <span className="font-semibold text-foreground">{r.label}</span>
                  {r.detail && `${r.sep}${r.detail}`}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// The done children, behind "Show".
function DoneGroup({ list: items, t, fmt, now, query }: { list: Groups["done"]; t: T; fmt: Fmt; now: Date; query: Query }) {
  if (!items.length) return null;
  const last = items.reduce((a, b) => ((b.at?.getTime() ?? 0) > (a.at?.getTime() ?? 0) ? b : a));
  return (
    <details className="group rounded-xl bg-primary-foreground">
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 md:h-12 md:px-4 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <Dot tone="done" className="max-md:hidden" />
          <span className="text-sm leading-[18px] text-neutral-600 md:font-semibold md:text-foreground">
            {t("wo.now.doneGroup")} · {items.length}
          </span>
          {last.at && <span className="truncate text-[13px] leading-4 text-muted-foreground max-md:hidden">{t("wo.now.lastDone", { ticket: last.ticket, when: fmt.when(last.at, now) })}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[13px] leading-4 font-medium">
          <span className="max-md:hidden">{t("wo.now.show")}</span>
          <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        </span>
      </summary>
      <div className="flex flex-col px-3.5 pb-2 md:px-4">
        {items.map((d) => (
          <div key={d.ticket} className="flex flex-col gap-0.5 border-t border-neutral-200 py-2.5 md:flex-row md:items-center md:gap-4">
            <Link href={woHref(d.ticket, query)} prefetch={false} className={ticketCls}>
              {d.ticket}
            </Link>
            <span className="min-w-0 grow text-sm leading-[18px] text-neutral-600">{d.title ?? d.ticket}</span>
            {d.at && <span className="shrink-0 text-xs leading-4 text-muted-foreground">{t("wo.closed", { when: fmt.when(d.at, now) })}</span>}
          </div>
        ))}
      </div>
    </details>
  );
}

// The seven steps: a row with a bar per step from md, a list below it. The Planner owns the first three.
function Steps({ w, t, fmt, now }: { w: WorkOrder; t: T; fmt: Fmt; now: Date }) {
  const own = w.log.filter((l) => l.ticket === w.ticket).toReversed();
  const steps = STEPS.map((key, i) => {
    const at = own.find((l) => lineStep(l.text) === i)?.at ?? null;
    const role = i < 3 ? "Planner" : "Lead";
    const state = i < w.step ? "done" : i === w.step ? "current" : "todo";
    const sub =
      i === 1 && w.step > 1 && !at
        ? `${t("wo.steps.skipped")}`
        : i === 2 && w.score
          ? `${role} · ${t("wo.score.value", { n: w.score.value })}`
          : i === 6 && state === "todo"
            ? t("wo.steps.youReview")
            : at
              ? `${role} · ${fmt.when(at, now)}`
              : role;
    return { key, state, sub, skipped: i === 1 && w.step > 1 && !at };
  });
  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between">
        <h2 className={label}>{t("wo.steps.title")}</h2>
        <span className="text-[13px] leading-4 text-muted-foreground max-md:hidden">{t("wo.steps.sub")}</span>
      </header>
      <div className="hidden grid-cols-7 gap-1 md:grid">
        {steps.map((s, i) => (
          <div key={s.key} className={cn("flex flex-col gap-2", i === 3 && "relative before:absolute before:top-0 before:bottom-0 before:-left-[3px] before:w-px before:bg-auto")}>
            <div
              className={cn(
                "h-1.5 rounded-[2px]",
                s.skipped ? "bg-neutral-300" : s.state === "done" ? "bg-primary" : s.state === "current" ? "bg-muted-foreground" : "bg-border",
              )}
            />
            <span className={cn("text-sm leading-[18px] font-semibold", (s.state === "todo" || s.skipped) && "text-neutral-400")}>{t(`wo.steps.${s.key}`)}</span>
            <span className={cn("text-xs leading-4", s.state === "current" ? "text-foreground" : "text-muted-foreground", s.state === "todo" && "text-neutral-400")}>
              {s.sub}
            </span>
          </div>
        ))}
      </div>
      <ol className="flex flex-col md:hidden">
        {steps.map((s, i) => (
          <li key={s.key} className="contents">
            {i === 3 && (
              <div className="flex items-center gap-2 py-1 text-xs text-auto">
                <span className="h-px flex-1 bg-auto" />
                {t("wo.steps.handoff")}
                <span className="h-px flex-1 bg-auto" />
              </div>
            )}
            <div className="flex items-center gap-3 py-2">
              <span
                className={cn(
                  "size-2.5 shrink-0 rounded-full",
                  s.skipped || s.state === "todo" ? "border border-neutral-300" : s.state === "done" ? "bg-primary" : "border-2 border-primary",
                )}
                aria-hidden
              />
              <span className={cn("flex-1 text-[15px] leading-5", s.state === "current" && "font-semibold", (s.state === "todo" || s.skipped) && "text-neutral-400")}>
                {t(`wo.steps.${s.key}`)}
              </span>
              <span className={cn("text-xs leading-4", s.state === "current" ? "text-foreground" : "text-muted-foreground")}>{s.sub}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

type NeedsYouProps = {
  w: WorkOrder;
  t: T;
  fmt: Fmt;
  now: Date;
  owner: boolean;
  focus: string;
  askLink: (ref: string) => string;
  scoreHref: (ticket: string) => string;
  query: Query;
};

// What needs you here (its own and its children's): a plan to approve, a PR to review, a blocker, and the open asks (the
// one in ?ask=, else the oldest, open with its reply box; the rest as rows); then the answered asks.
function NeedsYou({ w, t, fmt, now, owner, focus, askLink, scoreHref, query }: NeedsYouProps) {
  const byRef = new Map(w.asks.map((a) => [a.ref, a]));
  const open = w.needs
    .flatMap((x) => {
      const a = x.kind === "ask" && x.ref ? byRef.get(x.ref) : undefined;
      return a ? [a] : [];
    })
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  const others = w.needs.filter((x) => x.kind !== "ask");
  const answered = w.asks.filter((a) => a.status === "answered");
  const shown = open.find((a) => a.ref === focus) ?? open[0];
  return (
    <section className="flex flex-col gap-2 md:gap-3">
      <GroupHead tone="needs" title={t("wo.now.needs_you")} n={w.needs.length} sub={t("wo.detail.needsYouSub")} none={w.groups ? t("wo.now.none") : undefined} />

      {others.map((x) => (
        <NeedRow key={`${x.ticket}-${x.kind}`} x={x} w={w} t={t} owner={owner} scoreHref={scoreHref} query={query} />
      ))}

      {open.map((a) =>
        a === shown ? (
          <AskCard key={a.ref} a={a} t={t} fmt={fmt} now={now} owner={owner} />
        ) : (
          <Link
            key={a.ref}
            href={askLink(a.ref)}
            scroll={false}
            prefetch={false}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-red-300 px-4 py-3.5 hover:bg-muted/40 md:px-5"
          >
            <Badge className="bg-destructive-muted text-red-700">{kindLabel(t, a.kind)}</Badge>
            <span className="shrink-0 font-mono text-xs text-auto">{a.owner}</span>
            <span className="min-w-0 flex-1 text-sm leading-[18px] max-md:order-last max-md:basis-full">{a.text}</span>
            <span className="shrink-0 text-[13px] leading-4 text-muted-foreground max-md:ml-auto">
              {a.at && fmt.ago(a.at, now)} ›
            </span>
          </Link>
        ),
      )}

      {w.needs.length === 0 && !w.groups && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed px-4 py-4 md:px-6 md:py-5">
          <span className="text-sm leading-5 font-semibold">{t("wo.detail.noneTitle")}</span>
          <span className="text-[13px] leading-5 text-neutral-600">{t("wo.detail.noneBody")}</span>
        </div>
      )}

      {answered.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[13px] leading-4 text-muted-foreground [&::-webkit-details-marker]:hidden">
            {t("wo.detail.answered", { n: answered.length })}
            <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <ul className="mt-2 flex flex-col">
            {answered.map((a) => (
              <li key={a.ref} className="flex flex-col gap-1 border-b border-neutral-100 py-2.5 last:border-b-0">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="text-muted-foreground">
                    {kindLabel(t, a.kind)}
                  </Badge>
                  <span className="font-mono text-xs text-auto">{a.owner}</span>
                  <span className="text-[13px] leading-[18px]">{a.text}</span>
                </span>
                {a.answer && (
                  <span className="text-[13px] leading-[18px] text-muted-foreground">
                    ✓ {a.answer.at && `${fmt.when(a.answer.at, now)} · `}
                    {a.answer.text}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

// A plan to approve (with its score), a PR to review, or a blocker; a child's carries its ticket.
function NeedRow({ x, w, t, owner, scoreHref, query }: { x: Need; w: WorkOrder; t: T; owner: boolean; scoreHref: (ticket: string) => string; query: Query }) {
  const own = x.ticket === w.ticket;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-300 px-4 py-3.5 md:px-5">
      {!own && (
        <Link href={woHref(x.ticket, query)} prefetch={false} className="font-mono text-xs text-auto">
          {x.ticket}
        </Link>
      )}
      <span className="min-w-0 flex-1 text-sm leading-5 font-medium wrap-anywhere max-md:basis-full">
        {x.kind === "approval" && own && w.score ? t("wo.detail.approval", { n: w.score.value }) : needText(t, x)}
      </span>
      {x.kind === "approval" && (
        <Link href={scoreHref(x.ticket)} scroll={false} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "h-[30px] px-2.5 text-xs")}>
          {t("wo.detail.seeScore")}
        </Link>
      )}
      {x.kind === "approval" && owner && !x.readOnly && <ApproveButton ticket={x.ticket} />}
      {x.kind === "pr" && x.pr && (
        <a href={x.pr} target="_blank" rel="noreferrer" className={cn(buttonVariants(), "h-[30px] px-2.5 text-xs")}>
          {t("wo.reviewPr")}
        </a>
      )}
    </div>
  );
}

function AskCard({ a, t, fmt, now, owner }: { a: Ask; t: T; fmt: Fmt; now: Date; owner: boolean }) {
  const why = (["why", "recommendation", "after"] as const).filter((k) => a[k]);
  const meta = [a.to === "planner" ? "Planner" : "Lead", a.ownerTitle, a.at && fmt.ago(a.at, now)].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-3.5 rounded-xl border border-red-300 p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="bg-destructive-muted text-red-700">{kindLabel(t, a.kind)}</Badge>
        <span className="font-mono text-xs text-auto">{a.owner}</span>
        <span className="text-xs leading-4 text-muted-foreground">{meta}</span>
      </div>
      <p className="text-base leading-6 font-semibold wrap-anywhere">
        {a.text}
        {a.where && /^https?:\/\//.test(a.where) && (
          <>
            {" "}
            <a href={a.where} target="_blank" rel="noreferrer" className="text-[13px] font-normal text-auto">
              {site(a.where)} ↗
            </a>
          </>
        )}
      </p>
      {why.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md bg-primary-foreground px-3.5 py-3">
          {why.map((k) => (
            <p key={k} className="text-[13px] leading-5 text-neutral-800 wrap-anywhere">
              <span className="font-semibold">{t(`ask.${k}`)}:</span> {a[k]}
            </p>
          ))}
        </div>
      )}
      {owner ? (
        <WorkOrderReply askRef={a.ref} owner={a.owner} to={a.to} />
      ) : (
        <p className="rounded-lg border px-3.5 py-3 text-[13px] leading-[19px]">
          <span className="font-medium">{t("ask.readOnly.title")}</span> <span className="text-muted-foreground">{t("wo.reply.readOnly")}</span>
        </p>
      )}
    </div>
  );
}


const LOG_LIMIT = 15;

// The Log of the work order and its children: a list from md, a row that opens below it.
function WorkOrderLog({ w, t, fmt, now, full }: { w: WorkOrder; t: T; fmt: Fmt; now: Date; full: string }) {
  const lines = w.log.slice(0, LOG_LIMIT);
  const tone = (text: string) => {
    const s = stageOf(text);
    return s === "needs_you" || s === "blocked" ? "text-red-700" : s === "done" || s === "merged" ? "text-success" : "text-auto";
  };
  const list = (
    <ul className="flex flex-col">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-3 border-b border-neutral-100 py-2.5 last:border-b-0">
          <span className="w-[88px] shrink-0 font-mono text-xs leading-[18px] text-muted-foreground">{l.at ? fmt.when(l.at, now) : "—"}</span>
          <span className="min-w-0 text-[13px] leading-[18px] wrap-anywhere">
            {l.ticket !== w.ticket && <span className={cn("font-mono", tone(l.text))}>{l.ticket} </span>}
            {l.text}
          </span>
        </li>
      ))}
    </ul>
  );
  const first = w.log[0];
  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between max-md:hidden">
        <h2 className={label}>{t("wo.detail.log")}</h2>
        <Link href={full} prefetch={false} className="text-[13px] leading-4 font-medium text-auto">
          {t("wo.detail.fullLog")}
        </Link>
      </header>
      <div className="max-md:hidden">{list}</div>
      <details className="group rounded-xl bg-primary-foreground md:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[15px] leading-5 font-semibold">{t("wo.detail.log")}</span>
            {first && (
              <span className="truncate text-xs leading-4 text-muted-foreground">
                {first.at && `${fmt.when(first.at, now)} · `}
                {first.ticket} {first.text}
              </span>
            )}
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        </summary>
        <div className="px-3.5 pb-2">
          {list}
          <Link href={full} prefetch={false} className="block py-2 text-[13px] font-medium text-auto">
            {t("wo.detail.fullLog")}
          </Link>
        </div>
      </details>
    </section>
  );
}
