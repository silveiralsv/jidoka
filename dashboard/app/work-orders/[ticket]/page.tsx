// One work order: its header and links, what needs you (asks with the reply box, a plan to approve, a PR to review),
// the steps (single and child) or the children (parent), the finish line, the planned files and its Log.
import { ChevronRightIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ApproveButton, WorkOrderReply } from "@/components/work-order-client";
import { NeedsYouBadge, ScorePanel, kindLabel, shapeLabel, statusLabel, woHref, type T } from "@/components/work-orders";
import { canSend } from "@/lib/auth";
import { STEPS, getWorkOrder, lineStep, stageOf } from "@/lib/data";
import type { Fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { askHref, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type WorkOrder = NonNullable<Awaited<ReturnType<typeof getWorkOrder>>>;
type Ask = WorkOrder["asks"][number];
type Child = WorkOrder["children"][number];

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
  const scoreHref = askHref(self, sp, w.ticket, "score");
  const p = w.progress;
  const leads = p ? p.active.filter((a) => a.lead && a.status !== "ready").length : 0;
  const scoreText = w.score && (w.score.autoRuns && w.stage !== "planning" && w.stage !== "approval" ? t("wo.score.ranAlone", { n: w.score.value }) : t("wo.score.value", { n: w.score.value }));
  const summary = [scoreText, p && w.stage === "running" ? t("wo.detail.activeLeads", { n: leads }) : null].filter(Boolean).join(" · ");
  const shapeText = [shapeLabel(t, { shape: w.shape, type: null }), w.type && w.type !== "plan-only" && (w.type === "project" ? t("wo.shape.project") : w.type)].filter(Boolean).join(" · ");
  const counts = [p && t("wo.detail.childrenCount", { done: p.done, total: p.total }), w.acs !== null && t("wo.detail.acCount", { n: w.acs })].filter(Boolean).join(" · ");

  const links = [
    w.links.goal && { href: w.links.goal, text: "goal.md", short: "goal.md", main: false },
    w.links.plan && { href: w.links.plan, text: "plan.md", short: "plan.md", main: false },
    w.links.pr && { href: w.links.pr, text: t("wo.detail.openPr"), short: `PR ${prNumber(w.links.pr)}`, main: false },
    w.links.url && { href: w.links.url, text: t("wo.detail.openIn", { site: site(w.links.url) }), short: `${site(w.links.url)} ↗`, main: true },
  ].filter((l): l is { href: string; text: string; short: string; main: boolean } => !!l);

  return (
    <>
      <div className="-mx-4 -mt-4 flex flex-col gap-3 border-b px-4 pt-4 pb-5 md:-mx-6 md:-mt-6 md:flex-row md:items-end md:justify-between md:gap-6 md:px-8 md:pt-7 md:pb-6">
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex items-center justify-between md:hidden">
            <Link href={board} prefetch={false} className="text-[15px] leading-5 text-auto">
              ‹ {t("nav.workOrders")}
            </Link>
            <span className="font-mono text-xs text-muted-foreground">{w.ticket}</span>
          </div>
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
          </p>
          <h1 className="text-[22px] leading-7 font-bold tracking-tight wrap-anywhere md:text-3xl md:leading-9">{w.title ?? w.ticket}</h1>
          <div className="flex flex-wrap items-center gap-1.5">
            {w.stage && <Badge>{w.status === "on_hold" ? statusLabel(t, w.status) : t(`wo.stage.${w.stage}`)}</Badge>}
            <NeedsYouBadge n={w.needsYou} t={t} />
            <Badge variant="secondary">{shapeText}</Badge>
            {w.repo && <Badge variant="outline">{w.repo}</Badge>}
            {w.readOnly && (
              <Badge variant="outline" className="text-muted-foreground">
                {t("wo.v1")}
              </Badge>
            )}
            {scoreText && (
              <Badge className={cn("md:hidden", w.score?.autoRuns ? "bg-success/10 text-green-800" : "bg-amber-50 text-amber-800")}>{scoreText}</Badge>
            )}
            {summary && <span className="pl-1.5 text-[13px] leading-4 text-muted-foreground max-md:hidden">{summary}</span>}
          </div>
          {counts && <span className="text-xs leading-4 text-neutral-600 md:hidden">{counts}</span>}
          {p && p.total > 0 && (
            <div className="flex h-1.5 overflow-hidden rounded-[3px] bg-neutral-100 md:hidden">
              <div className="bg-primary" style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} />
            </div>
          )}
        </div>
        {links.length > 0 && (
          <div className="flex shrink-0 gap-2">
            {links.map((l) => (
              <a
                key={l.href}
                href={l.href}
                target={l.href.startsWith("http") ? "_blank" : undefined}
                rel="noreferrer"
                className={cn(buttonVariants({ variant: l.main ? "default" : "outline" }), "h-10 px-3.5 max-md:flex-1 md:h-9")}
              >
                <span className="md:hidden">{l.short}</span>
                <span className="max-md:hidden">{l.text}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {w.readOnly && <p className="rounded-lg border px-3.5 py-3 text-[13px] leading-5 text-muted-foreground">{t("wo.v1Note")}</p>}
      {w.shape !== "parent" && <Steps w={w} t={t} fmt={fmt} now={now} />}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <NeedsYou w={w} t={t} fmt={fmt} now={now} owner={owner} focus={query.get("ask")} askLink={(ref) => askHref(self, sp, ref)} scoreHref={scoreHref} />
          {w.shape === "parent" && <Children w={w} t={t} query={query} />}
        </div>
        <aside className="flex flex-col gap-6 lg:w-[420px] lg:shrink-0">
          <div className="flex flex-col gap-3.5 rounded-xl bg-primary-foreground p-5 max-md:hidden">
            <div className="flex items-baseline justify-between">
              <h2 className={label}>{t("wo.detail.finishLine")}</h2>
              {w.acs !== null && <span className="font-mono text-[13px] leading-4">{t("wo.detail.acCount", { n: w.acs })}</span>}
            </div>
            <p className="text-[13px] leading-5 text-neutral-600">{w.acs !== null ? t("wo.detail.finishLineNote", { n: w.acs }) : t("wo.detail.noGoal")}</p>
          </div>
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
  scoreHref: string;
};

// The open asks (the one in ?ask=, else the oldest, open with its reply box; the rest as rows), a plan that waits for
// approval, the PRs that wait for review, and the answered asks.
function NeedsYou({ w, t, fmt, now, owner, focus, askLink, scoreHref }: NeedsYouProps) {
  const open = w.asks.filter((a) => a.status === "open").sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  const answered = w.asks.filter((a) => a.status === "answered");
  const shown = open.find((a) => a.ref === focus) ?? open[0];
  const reviews = [w, ...w.children].filter((c) => c.status === "pr_open" && c.pr);
  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        {w.needsYou > 0 && <span className="size-2 shrink-0 rounded-full bg-destructive" aria-hidden />}
        <h2 className={label}>
          {t("wo.detail.needsYou")}
          {w.needsYou > 0 && ` · ${w.needsYou}`}
        </h2>
        <span className="text-[13px] leading-4 text-muted-foreground max-md:hidden">{t("wo.detail.needsYouSub")}</span>
      </header>

      {w.status === "waiting_approval" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-300 px-4 py-3.5 md:px-5">
          <span className="min-w-0 flex-1 text-sm leading-5 font-medium">
            {w.score ? t("wo.detail.approval", { n: w.score.value }) : t("wo.detail.approvalNoScore")}
          </span>
          <Link href={scoreHref} scroll={false} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "h-[30px] px-2.5 text-xs")}>
            {t("wo.detail.seeScore")}
          </Link>
          {owner && <ApproveButton ticket={w.ticket} />}
        </div>
      )}

      {reviews.map((r) => (
        <div key={r.ticket} className="flex flex-wrap items-center gap-3 rounded-xl border border-red-300 px-4 py-3.5 md:px-5">
          {r.ticket !== w.ticket && <span className="font-mono text-xs text-auto">{r.ticket}</span>}
          <span className="min-w-0 flex-1 text-sm leading-5 font-medium">
            {t("wo.detail.review")} · {prNumber(r.pr!)}
          </span>
          <a href={r.pr!} target="_blank" rel="noreferrer" className={cn(buttonVariants(), "h-[30px] px-2.5 text-xs")}>
            {t("wo.reviewPr")}
          </a>
        </div>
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

      {w.needsYou === 0 && (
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

// A child's stage: its open ask (red), its PR (blue), done, held by the CTO (hollow), or its status (green).
function childStage(c: Child, t: T) {
  if (c.state !== c.status) return { tone: "bg-destructive", text: "text-red-700", label: kindLabel(t, c.state) };
  if (c.status === "pr_open") return { tone: "bg-auto", text: "text-foreground", label: t("wo.stage.review") };
  if (c.status === "done") return { tone: "bg-success", text: "text-muted-foreground", label: t("wo.stage.done") };
  if (c.held) return { tone: "border border-neutral-400", text: "text-muted-foreground", label: t("wo.held") };
  return { tone: "bg-success", text: "text-foreground", label: statusLabel(t, c.status) };
}

function Children({ w, t, query }: { w: WorkOrder; t: T; query: { cto: string; days: number } }) {
  const p = w.progress!;
  const prLink = (c: Child) =>
    c.pr ? (
      <a href={c.pr} target="_blank" rel="noreferrer" className="font-mono text-xs text-auto">
        {prNumber(c.pr)}
      </a>
    ) : (
      <span className="text-[13px] text-neutral-400">—</span>
    );
  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between">
        <h2 className={label}>
          <span className="md:hidden">{t("wo.detail.childrenShort", { done: p.done, total: p.total })}</span>
          <span className="max-md:hidden">{t("wo.detail.children", { done: p.done, total: p.total })}</span>
        </h2>
        <span className="text-[13px] leading-4 text-muted-foreground max-md:hidden">{t("wo.detail.childrenSub")}</span>
      </header>
      <div className="overflow-hidden rounded-xl border max-md:hidden">
        <div className="flex h-10 items-center gap-4 border-b bg-primary-foreground px-4 text-xs font-semibold text-muted-foreground">
          <span className="w-[88px] shrink-0">{t("wo.detail.col.ticket")}</span>
          <span className="grow">{t("wo.detail.col.title")}</span>
          <span className="w-[180px] shrink-0">{t("wo.detail.col.stage")}</span>
          <span className="w-[80px] shrink-0">{t("wo.detail.col.pr")}</span>
        </div>
        {w.children.map((c) => {
          const s = childStage(c, t);
          return (
            <div key={c.ticket} className={cn("flex min-h-11 items-center gap-4 border-b border-neutral-100 px-4 py-2 last:border-b-0", c.needsYou > 0 && "bg-red-50")}>
              <Link href={woHref(c.ticket, query)} prefetch={false} className="w-[88px] shrink-0 font-mono text-xs text-auto hover:underline">
                {c.ticket}
              </Link>
              <span className="flex min-w-0 grow flex-col">
                <span className={cn("text-sm leading-[18px]", c.status === "done" && "text-neutral-600")}>{c.title ?? c.ticket}</span>
                {c.held && <span className="text-xs leading-4 text-muted-foreground">{c.held}</span>}
              </span>
              <span className="flex w-[180px] shrink-0 items-center gap-1.5">
                <span className={cn("size-1.5 shrink-0 rounded-full", s.tone)} aria-hidden />
                <span className={cn("text-[13px] leading-4", s.text)}>{s.label}</span>
              </span>
              <span className="w-[80px] shrink-0">{prLink(c)}</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col overflow-hidden rounded-xl border md:hidden">
        {w.children.map((c) => {
          const s = childStage(c, t);
          return (
            <Link
              key={c.ticket}
              href={woHref(c.ticket, query)}
              prefetch={false}
              className={cn("flex flex-col gap-0.5 border-b px-3.5 py-2.5 last:border-b-0", c.needsYou > 0 && "bg-red-50")}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-auto">{c.ticket}</span>
                <span className={cn("text-xs", s.text)}>
                  {s.label}
                  {c.pr && ` · ${prNumber(c.pr)}`}
                </span>
              </span>
              <span className={cn("text-sm leading-5", c.status === "done" && "text-neutral-600")}>{c.title ?? c.ticket}</span>
              {c.held && <span className="text-xs leading-4 text-muted-foreground">{c.held}</span>}
            </Link>
          );
        })}
      </div>
    </section>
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
