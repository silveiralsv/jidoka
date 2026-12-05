// The Work orders board around what runs now: four count cards, then what runs now, what needs you (one row per
// action, with its button) and what waits (a parent on hold as one row, then each work order with its reason). Every
// open work order is in exactly one list (lib/data.ts getBoard). ?show=done lists the done ones in the period.
import { headers } from "next/headers";
import Link from "next/link";
import { RowLink } from "@/components/row-link";
import { buttonVariants } from "@/components/ui/button";
import { ApproveButton, ResumeButton } from "@/components/work-order-client";
import { Dot, ScorePanel, itemSub, needText, reasonLine, statusLabel, woHref, type T, type Tone } from "@/components/work-orders";
import { canSend } from "@/lib/auth";
import { REASONS, getBoard, type Need, type Running, type Waiting } from "@/lib/data";
import type { Fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { askHref, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type Board = Awaited<ReturnType<typeof getBoard>>;
type Ctx = { t: T; fmt: Fmt; now: Date; query: { cto: string; days: number }; owner: boolean; sp: SearchParams };

const NEEDS: Need["kind"][] = ["pr", "ask", "approval", "blocked"];
// Waiting rows shown below md before "+ N waiting".
const PHONE_ROWS = 3;

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const query = readQuery(sp);
  const now = new Date();
  const [{ t, fmt }, b, h] = await Promise.all([getI18n(), getBoard({ ...query, now }), headers()]);
  const ctx: Ctx = { t, fmt, now, query, owner: canSend(Object.fromEntries(h)), sp };
  const doneHref = href("/work-orders", query, { show: "done" });

  return (
    <>
      <Counts b={b} ctx={ctx} doneHref={doneHref} />
      {query.get("show") === "done" ? (
        <DoneList b={b} ctx={ctx} />
      ) : (
        <div className="flex flex-col gap-[18px] md:gap-5">
          <Blocks b={b} ctx={ctx} />
          <Link
            href={doneHref}
            prefetch={false}
            className="flex h-11 items-center justify-between rounded-lg bg-primary-foreground px-3.5 text-sm leading-[18px] text-neutral-600 md:hidden"
          >
            {t("wo.board.doneRow", { n: query.days, count: b.counts.done })}
            <span className="text-neutral-400">›</span>
          </Link>
        </div>
      )}
      {query.get("score") && <ScorePanel ticket={query.get("score")} query={query} fromBoard />}
    </>
  );
}

const CARD: Record<Tone, string> = {
  running: "border-green-200 bg-green-50 text-green-700",
  needs: "border-red-200 bg-red-50 text-red-700",
  waiting: "bg-primary-foreground text-neutral-600",
  done: "bg-primary-foreground text-neutral-600",
};

function Counts({ b, ctx, doneHref }: { b: Board; ctx: Ctx; doneHref: string }) {
  const { t, query } = ctx;
  const c = b.counts;
  const by = <K extends string>(keys: readonly K[], count: (k: K) => number, label: (k: K) => string) =>
    keys.filter((k) => count(k) > 0).map((k) => `${count(k)} ${label(k)}`).join(" · ") || t("wo.board.none");
  const cards: { tone: Tone; label: string; short: string; value: number; sub: string; href?: string }[] = [
    {
      tone: "running",
      label: t("wo.now.running"),
      short: t("wo.board.runningShort"),
      value: c.running,
      sub: t("wo.board.runningCard", { leads: b.running.filter((r) => r.who === "lead").length, planners: b.running.filter((r) => r.who === "planner").length }),
    },
    {
      tone: "needs",
      label: t("wo.now.needs_you"),
      short: t("wo.board.needsYouShort"),
      value: c.needsYou,
      sub: by(NEEDS, (k) => b.needsYou.filter((n) => n.kind === k).length, (k) => t(`wo.need.short.${k}`)),
    },
    {
      tone: "waiting",
      label: t("wo.now.waitingGroup"),
      short: t("wo.now.waitingGroup"),
      value: c.waiting,
      sub: by(REASONS, (k) => c.waitingByReason[k], (k) => t(`wo.reason.short.${k}`)),
    },
    { tone: "done", label: t("wo.board.done", { n: query.days }), short: t("wo.now.doneGroup"), value: c.done, sub: t("wo.board.doneCard", { n: c.doneToday }), href: doneHref },
  ];
  return (
    <div className="flex gap-2 md:gap-3">
      {cards.map((k) => {
        const body = (
          <>
            <span className="flex items-center gap-2 text-[11px] leading-[14px] font-medium md:text-[13px] md:leading-4">
              <Dot tone={k.tone} className="max-md:hidden" />
              <span className="md:hidden">{k.short}</span>
              <span className="max-md:hidden">{k.label}</span>
            </span>
            <span className="font-mono text-[22px] leading-7 font-semibold text-foreground md:text-3xl md:leading-9">{k.value}</span>
            <span className="text-xs leading-4 text-neutral-600 max-md:hidden">{k.sub}</span>
          </>
        );
        const cls = cn("flex min-w-0 flex-1 basis-0 flex-col gap-0.5 rounded-lg border px-3 py-2.5 md:gap-1 md:rounded-xl md:px-[18px] md:py-4", CARD[k.tone]);
        return k.href ? (
          <Link key={k.tone} href={k.href} prefetch={false} className={cn(cls, "hover:border-neutral-300")}>
            {body}
          </Link>
        ) : (
          <div key={k.tone} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

// A list with its title: the dot and the count below md, the subtitle from md. No rows: one line.
function Section(p: { tone: Tone; title: string; sub: React.ReactNode; count: number; rows?: number; empty: string; red?: boolean; hideEmpty?: boolean; children: React.ReactNode }) {
  if (p.hideEmpty && (p.rows ?? p.count) === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-center gap-2 md:items-baseline md:gap-2.5">
        <Dot tone={p.tone} className="md:hidden" />
        <h2 className="text-[15px] leading-[18px] font-semibold md:text-base md:leading-5">
          {p.title}
          <span className="md:hidden"> · {p.count}</span>
        </h2>
        <span className="text-[13px] leading-4 text-muted-foreground max-md:hidden">{p.sub}</span>
      </header>
      {(p.rows ?? p.count) === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-3 text-[13px] leading-4 text-muted-foreground">{p.empty}</p>
      ) : (
        <div className={cn("flex flex-col overflow-hidden rounded-xl border", p.red && "border-red-200")}>{p.children}</div>
      )}
    </section>
  );
}

const row = "flex items-center gap-2.5 border-b border-neutral-100 px-3.5 py-3 last:border-b-0 md:gap-4 md:px-4";
const ticketCls = "font-mono text-xs leading-4 text-auto md:w-24 md:shrink-0 md:text-[13px]";

function RunningList({ list, ctx, hideEmpty }: { list: Running[]; ctx: Ctx; hideEmpty?: boolean }) {
  const { t, fmt, now, query } = ctx;
  return (
    <Section tone="running" hideEmpty={hideEmpty} title={t("wo.now.running")} sub={t("wo.board.runningSub")} count={list.length} empty={t("wo.board.emptyRunning")}>
      {list.map((r) => {
        const open = woHref(r.ticket, query);
        const who = `${r.who === "lead" ? "Lead" : "Planner"} · ${statusLabel(t, r.phase)}`;
        const last = r.last && [r.last.text, r.last.at && fmt.ago(r.last.at, now)].filter(Boolean).join(" · ");
        return (
          <RowLink key={r.ticket} href={open} className={cn(row, "md:h-14 md:py-0")}>
            <span
              title={r.sessionState ?? undefined}
              className={cn("size-2.5 shrink-0 rounded-full bg-success max-md:hidden", r.sessionState === "working" ? "ring-[3px] ring-green-100" : "opacity-50")}
              aria-hidden
            />
            <Link href={open} prefetch={false} className={cn(ticketCls, "max-md:hidden")}>
              {r.ticket}
            </Link>
            <div className="flex min-w-0 grow flex-col gap-[3px] md:gap-0.5">
              <span className="flex justify-between gap-2 text-xs leading-4 md:hidden">
                <span className="font-mono text-auto">{r.ticket}</span>
                <span className="truncate text-green-700">{who}</span>
              </span>
              <Link href={open} prefetch={false} className="truncate text-sm leading-[18px] font-medium">
                {r.title ?? r.ticket}
              </Link>
              {!hideEmpty && <span className="truncate text-xs leading-4 text-muted-foreground max-md:hidden">{itemSub(t, r)}</span>}
              {last && <span className="truncate text-xs leading-4 text-muted-foreground md:hidden">{last}</span>}
            </div>
            <span className="w-[190px] shrink-0 text-[13px] leading-4 max-md:hidden">{who}</span>
            <span className="line-clamp-2 w-[280px] shrink-0 text-xs leading-4 text-neutral-600 max-md:hidden">{last}</span>
          </RowLink>
        );
      })}
    </Section>
  );
}

function NeedsList({ list, ctx, hideEmpty }: { list: Need[]; ctx: Ctx; hideEmpty?: boolean }) {
  const { t, query } = ctx;
  return (
    <Section tone="needs" red hideEmpty={hideEmpty} title={t("wo.now.needs_you")} sub={t("wo.board.needsYouSub")} count={list.length} empty={t("wo.board.emptyNeedsYou")}>
      {nest(list).map(({ n, sub }, i) => (
        <div key={`${n.ticket}-${n.kind}-${n.ref ?? i}`} className={cn(row, "border-destructive-muted md:h-[52px] md:py-0", sub && "pl-7 md:pl-12")}>
          {sub ? (
            <span className="shrink-0 text-sm text-muted-foreground" aria-hidden>
              ↳
            </span>
          ) : (
            <span className="size-2.5 shrink-0 rounded-full bg-destructive max-md:hidden" aria-hidden />
          )}
          <div className="flex min-w-0 grow flex-col gap-0.5 md:flex-row md:items-center md:gap-4">
            {!sub && (
              <Link href={woHref(n.ticket, query)} prefetch={false} className={ticketCls}>
                {n.ticket}
              </Link>
            )}
            <span className="text-sm leading-[18px] md:truncate">{needText(t, sub ? { ...n, text: n.text?.replace(`${n.ticket}: `, "") } : n)}</span>
          </div>
          <NeedAction n={n} ctx={ctx} />
        </div>
      ))}
    </Section>
  );
}

// Per ticket: its plan, PR or blocker first, then its asks as sub-rows under it (an ask alone stays a top row).
function nest(list: Need[]) {
  const tickets = [...new Set(list.map((n) => n.ticket))];
  return tickets.flatMap((ticket) => {
    const mine = list.filter((n) => n.ticket === ticket);
    const top = mine.filter((n) => n.kind !== "ask");
    const asks = mine.filter((n) => n.kind === "ask");
    return [...top.map((n) => ({ n, sub: false })), ...asks.map((n) => ({ n, sub: top.length > 0 }))];
  });
}

const small = "h-8 shrink-0 px-2.5 text-xs md:h-[30px] md:px-3";

// The direct button of a need: review the PR, reply to the ask, approve the plan (the owner; else see the plan).
function NeedAction({ n, ctx }: { n: Need; ctx: Ctx }) {
  const { t, query, owner, sp } = ctx;
  if (n.kind === "pr" && n.pr)
    return (
      <a href={n.pr} target="_blank" rel="noreferrer" className={cn(buttonVariants(), small)}>
        <span className="md:hidden">{t("wo.need.review")}</span>
        <span className="max-md:hidden">{t("wo.reviewPr")}</span>
      </a>
    );
  if (n.kind === "ask" && n.ref)
    return (
      <Link href={woHref(n.ticket, query, { ask: n.ref })} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), small)}>
        {t("wo.need.answer")}
      </Link>
    );
  if (n.kind === "approval" && !n.readOnly)
    return owner ? (
      <ApproveButton ticket={n.ticket} />
    ) : (
      <Link href={askHref("/work-orders", sp, n.ticket, "score")} scroll={false} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), small)}>
        {t("wo.viewPlan")}
      </Link>
    );
  return null;
}

// One block per open parent, with its children inside (running, needs you, a waiting summary); then the tickets
// without a parent in the three lists. Blocks that need you come first, then the ones running.
function Blocks({ b, ctx }: { b: Board; ctx: Ctx }) {
  const { t, fmt, query, owner } = ctx;
  const of = (ticket: string) => b.parentOf[ticket] ?? null;
  const blocks = b.blocks
    .map((p) => {
      const running = b.running.filter((r) => of(r.ticket) === p.ticket);
      const needs = b.needsYou.filter((n) => n.ticket === p.ticket || of(n.ticket) === p.ticket);
      const waiting = b.waiting.items.filter((w) => of(w.ticket) === p.ticket);
      return { p, running, needs, waiting };
    })
    .filter((x) => x.running.length + x.needs.length + x.waiting.length + x.p.paused > 0)
    .sort((a, c) => Number(c.needs.length > 0) - Number(a.needs.length > 0) || Number(c.running.length > 0) - Number(a.running.length > 0));
  const loose = {
    running: b.running.filter((r) => !of(r.ticket)),
    needs: b.needsYou.filter((n) => !of(n.ticket) && !b.blocks.some((p) => p.ticket === n.ticket)),
    waiting: (() => {
      const items = b.waiting.items.filter((w) => !of(w.ticket));
      return { ...b, counts: { ...b.counts, waiting: items.length }, waiting: { parents: [], items } };
    })(),
  };
  return (
    <>
      {blocks.map(({ p, running, needs, waiting }) => {
        const open = woHref(p.ticket, query);
        const why = REASONS.map((k) => [k, waiting.filter((w) => w.reason.kind === k).length] as const)
          .filter(([, n]) => n > 0)
          .map(([k, n]) => `${n} ${t(`wo.reason.short.${k}`)}`)
          .join(" · ");
        const waitCount = waiting.length + p.paused;
        return (
          <section key={p.ticket} className="flex flex-col gap-3 rounded-2xl border p-3 md:p-4">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href={open} prefetch={false} className="font-mono text-xs leading-4 text-auto">
                {p.ticket}
              </Link>
              <Link href={open} prefetch={false} className="min-w-0 grow truncate text-base leading-5 font-semibold">
                {p.title ?? p.ticket}
              </Link>
              <span className="text-xs leading-4 text-muted-foreground">
                {[p.repo, t("wo.now.doneOf", { done: p.done, total: p.total })].filter(Boolean).join(" · ")}
              </span>
            </header>
            <RunningList list={running} ctx={ctx} hideEmpty />
            <NeedsList list={needs} ctx={ctx} hideEmpty />
            {waitCount > 0 && (
              <RowLink href={open} className={cn(row, "rounded-xl border md:h-[52px] md:py-0")}>
                <Dot tone="waiting" className="size-2.5" />
                <div className="flex min-w-0 grow flex-col gap-0.5">
                  <span className="text-sm leading-[18px] font-medium">{t("wo.board.blockWaiting", { n: waitCount })}</span>
                  <span className="truncate text-xs leading-4 text-neutral-600">
                    {p.onHold ? [p.since ? t("wo.board.since", { when: fmt.date(p.since) }) : t("wo.reason.project_on_hold"), p.holdText].filter(Boolean).join(": ") : why}
                  </span>
                </div>
                {p.onHold && owner ? <ResumeButton ticket={p.ticket} /> : <span className="shrink-0 text-xs font-medium">{t("wo.board.seeAll")}</span>}
              </RowLink>
            )}
          </section>
        );
      })}
      {(loose.running.length + loose.needs.length + loose.waiting.waiting.items.length > 0 || blocks.length === 0) && (
        <>
          {blocks.length > 0 && <h2 className="pt-2 text-base leading-5 font-semibold">{t("wo.board.loose")}</h2>}
          <RunningList list={loose.running} ctx={ctx} />
          <NeedsList list={loose.needs} ctx={ctx} />
          <WaitingList b={loose.waiting} ctx={ctx} />
        </>
      )}
    </>
  );
}

function WaitingList({ b, ctx }: { b: Board; ctx: Ctx }) {
  const { t, fmt, query, owner } = ctx;
  const { parents } = b.waiting;
  // Children of the same parent are one row (the parent, with its counts by reason); the rest stay one row each.
  const byParent = new Map<string, Waiting[]>();
  for (const w of b.waiting.items) if (w.parent) byParent.set(w.parent, [...(byParent.get(w.parent) ?? []), w]);
  const groups = [...byParent].filter(([, ws]) => ws.length > 1);
  const grouped = new Set(groups.flatMap(([, ws]) => ws.map((w) => w.ticket)));
  const items = b.waiting.items.filter((w) => !grouped.has(w.ticket));
  const rows = parents.length + groups.length + items.length;
  // Below md, the rows after the first PHONE_ROWS open with "+ N waiting" (a checkbox, no script).
  const extra = (i: number) => i >= PHONE_ROWS && "max-md:hidden peer-checked:flex";
  const reason = "line-clamp-2 w-[330px] shrink-0 text-[13px] leading-4 text-neutral-600 max-md:hidden";
  return (
    <Section tone="waiting" title={t("wo.now.waitingGroup")} sub={t("wo.board.waitingSub")} count={b.counts.waiting} rows={rows} empty={t("wo.board.emptyWaiting")}>
      <input id="more-waiting" type="checkbox" className="peer sr-only" />
      {rows > PHONE_ROWS && (
        <label htmlFor="more-waiting" className="flex cursor-pointer items-center justify-between order-last px-3.5 py-3 text-[13px] leading-4 text-neutral-600 peer-checked:hidden md:hidden">
          {t("wo.board.more", { n: rows - PHONE_ROWS })}
          <span className="text-neutral-400">›</span>
        </label>
      )}
      {parents.map((p, i) => {
        const open = woHref(p.ticket, query);
        const why = [p.since ? t("wo.board.since", { when: fmt.date(p.since) }) : t("wo.reason.project_on_hold"), p.reason.text].filter(Boolean).join(": ");
        return (
          <RowLink key={p.ticket} href={open} className={cn(row, "md:h-[52px] md:py-0", extra(i))}>
            <Dot tone="waiting" className="size-2.5 max-md:hidden" />
            <Link href={open} prefetch={false} className={cn(ticketCls, "max-md:hidden")}>
              {p.ticket}
            </Link>
            <div className="flex min-w-0 grow flex-col gap-0.5">
              <Link href={open} prefetch={false} className="truncate text-sm leading-[18px] font-medium">
                {t("wo.board.parentTitle", { title: p.title ?? p.ticket, n: p.readyChildren })}
              </Link>
              <span className="truncate text-xs leading-4 text-muted-foreground max-md:hidden">{t("wo.now.doneOf", { done: p.done, total: p.total })}</span>
              <span className="text-xs leading-4 text-neutral-600 md:hidden">{why}</span>
            </div>
            <span className={reason}>{why}</span>
            <span className="flex shrink-0 md:w-20">{owner && <ResumeButton ticket={p.ticket} />}</span>
          </RowLink>
        );
      })}
      {groups.map(([parent, ws], i) => {
        const open = woHref(parent, query);
        const why = REASONS.map((k) => [k, ws.filter((w) => w.reason.kind === k).length] as const)
          .filter(([, n]) => n > 0)
          .map(([k, n]) => `${n} ${t(`wo.reason.short.${k}`)}`)
          .join(" · ");
        return (
          <RowLink key={parent} href={open} className={cn(row, "md:h-[52px] md:py-0", extra(parents.length + i))}>
            <Dot tone="waiting" className="size-2.5 max-md:hidden" />
            <Link href={open} prefetch={false} className={cn(ticketCls, "max-md:hidden")}>
              {parent}
            </Link>
            <div className="flex min-w-0 grow flex-col gap-0.5">
              <Link href={open} prefetch={false} className="truncate text-sm leading-[18px] font-medium">
                {t("wo.board.groupTitle", { title: ws[0].parentTitle ?? parent, n: ws.length })}
              </Link>
              <span className="truncate text-xs leading-4 text-muted-foreground max-md:hidden">{ws[0].repo ?? ""}</span>
              <span className="text-xs leading-4 text-neutral-600 md:hidden">{why}</span>
            </div>
            <span className={reason}>{why}</span>
            <span className="w-20 shrink-0 text-xs font-medium max-md:hidden">{t("wo.board.seeAll")}</span>
          </RowLink>
        );
      })}
      {items.map((w, i) => (
        <WaitingRow key={w.ticket} w={w} ctx={ctx} className={cn(extra(parents.length + groups.length + i) || undefined)} reasonCls={reason} />
      ))}
    </Section>
  );
}

function WaitingRow({ w, ctx, className, reasonCls }: { w: Waiting; ctx: Ctx; className?: string; reasonCls: string }) {
  const { t, query } = ctx;
  const open = woHref(w.ticket, query);
  const why = reasonLine(t, w.reason);
  return (
    <RowLink href={open} className={cn(row, "md:h-[52px] md:py-0", className)}>
      <Dot tone="waiting" className="size-2.5 max-md:hidden" />
      <Link href={open} prefetch={false} className={cn(ticketCls, "max-md:hidden")}>
        {w.ticket}
      </Link>
      <div className="flex min-w-0 grow flex-col gap-0.5">
        <Link href={open} prefetch={false} className="truncate text-sm leading-[18px] font-medium">
          {w.title ?? w.ticket}
        </Link>
        <span className="truncate text-xs leading-4 text-muted-foreground max-md:hidden">{itemSub(t, w)}</span>
        <span className="text-xs leading-4 text-neutral-600 md:hidden">{why}</span>
      </div>
      <span className={reasonCls}>{why}</span>
      <span className="w-20 shrink-0 max-md:hidden" />
    </RowLink>
  );
}

// ?show=done: the done work orders of the period, newest first.
function DoneList({ b, ctx }: { b: Board; ctx: Ctx }) {
  const { t, fmt, now, query } = ctx;
  return (
    <Section
      tone="done"
      title={t("wo.board.doneTitle", { n: query.days })}
      sub={
        <Link href={href("/work-orders", query)} prefetch={false} className="text-auto">
          ‹ {t("nav.workOrders")}
        </Link>
      }
      count={b.done.length}
      empty={t("wo.board.emptyDone")}
    >
      {b.done.map((d) => {
        const open = woHref(d.ticket, query);
        return (
          <RowLink key={d.ticket} href={open} className={cn(row, "md:h-[52px] md:py-0")}>
            <Dot tone="done" className="size-2.5 max-md:hidden" />
            <Link href={open} prefetch={false} className={cn(ticketCls, "max-md:hidden")}>
              {d.ticket}
            </Link>
            <div className="flex min-w-0 grow flex-col gap-0.5">
              <span className="font-mono text-xs leading-4 text-auto md:hidden">{d.ticket}</span>
              <Link href={open} prefetch={false} className="truncate text-sm leading-[18px] font-medium text-neutral-600">
                {d.title ?? d.ticket}
              </Link>
              <span className="truncate text-xs leading-4 text-muted-foreground">{itemSub(t, d)}</span>
            </div>
            <span className="shrink-0 text-xs leading-4 text-muted-foreground md:w-[160px]">{d.at && t("wo.closed", { when: fmt.when(d.at, now) })}</span>
          </RowLink>
        );
      })}
    </Section>
  );
}
