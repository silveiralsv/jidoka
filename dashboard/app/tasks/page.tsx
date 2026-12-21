// Tasks (RF1-RF5, RF9, RF10; AC6, AC7, AC11, AC13): every task assigned to the user in the trackers of each board, and
// every work order, in one flat table by priority, then age; with one board picked, grouped by the board's own columns.
// A row shows its board column (the ticket's only status) and, apart, what jidoka does with it: a stage and marks
// (lib/stage.ts). The filters live in the URL: the Status menu and the "Só o
// que precisa de você" shortcut (?status, ?needs), the source chips (?source), the plan chips (?planId), the board in
// the sidebar (?board); every filter is a link, no client state. Each row has its plan's label and one action
// (lib/task-view.ts rowAction: Pausar, Parar, Retomar, Planejar só este ticket), Planejar for a Backlog or Todo task, else
// what the user must do; the owner can check several and pause, stop, resume or plan them from the bar
// (components/plan-many.tsx), each plan on its board's account with the most weekly limit left. A project whose plan
// has no record is a notice above the table: its plan is registered from outside jidoka (the register-plan skill). A ticket that is not
// assigned to the user is planned from its link (?plan=<url> opens the bar). Below md the statuses are chips and the
// board is a menu next to the title. A task with a scheduler alarm needs the user too: its line says what stopped.
import { ChevronDownIcon, TriangleAlertIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { PlanBar } from "@/components/plan-bar";
import { PickRow, PlanMany, type PlanPick } from "@/components/plan-many";
import { PlanTask } from "@/components/plan-task";
import { ScrollRow } from "@/components/query-controls";
import { TicketAction } from "@/components/work-order-actions";
import { JidokaChips, PlanChip, PriorityIcon, SourceBadge, StatusIcon, trackerName } from "@/components/task-bits";
import { readAlarms } from "@/lib/alarms";
import { mayWrite } from "@/lib/auth";
import { listBoards, pickAccount } from "@/lib/boards";
import { getClientSettings } from "@/lib/client-settings";
import { getI18n } from "@/lib/i18n/server";
import { EFFORTS } from "@/lib/intake";
import { boardHref, href, readQuery, taskHref, type SearchParams } from "@/lib/query";
import { TASK_STATUSES } from "@/lib/task-status";
import {
  byPriority,
  canPlan,
  filterByPlan,
  missingPlans,
  needLink,
  planFilters,
  rowAction,
  secondLine,
  statusCounts,
  toggleSource,
  toggleStatus,
  type LinePart,
} from "@/lib/task-view";
import { listTasks, planLabelText, type Task } from "@/lib/tasks";
import { fiveHourUsedOf, readLimits, weekUsedOf } from "@/lib/usage-limits";
import { cn } from "@/lib/utils";

const CHECK = (
  <svg aria-hidden viewBox="0 0 12 12" className="size-3">
    <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
// The Status menu's checkbox, drawn (the row is a link).
const Box = ({ on }: { on: boolean }) => (
  <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-primary-foreground" : "border-ring")}>{on && CHECK}</span>
);
const AMBER = "text-[#B45309]";

export default async function TasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  // The list as filtered; the board's tasks of the chosen sources (the menu's counts, the chips); all of the board.
  const [{ t, fmt }, shown, scoped, every, boards, limits, settings, h, alarms] = await Promise.all([
    getI18n(),
    listTasks({}, query),
    listTasks({}, { board: query.board, sources: query.sources }),
    listTasks({}, { board: query.board }),
    listBoards(),
    readLimits(),
    getClientSettings(),
    headers(),
    readAlarms(),
  ]);
  const owner = mayWrite(Object.fromEntries(h));
  const used = weekUsedOf(limits);
  // The account a new plan of each board goes to: the bar says it.
  const accounts = Object.fromEntries(boards.map((b) => [b.id, pickAccount(b, used, fiveHourUsedOf(limits))]));
  const names = Object.fromEntries(boards.map((b) => [b.id, b.name]));
  const board = boards.find((b) => b.id === query.board);
  const boardLabel = board?.name ?? t("boards.all");
  const sources = new Map(scoped.sources.map((s) => [s.id, s]));
  const { counts, needs } = statusCounts(scoped.tasks);
  // The plan chips and the notice count the board's tasks of the chosen sources; the table is the filtered list of the
  // chosen plan, by priority.
  const planId = query.get("planId") || "all";
  const chips = planFilters(scoped.tasks);
  const missing = missingPlans(scoped.tasks);
  // With one board picked, the rows are grouped by the board's own columns, in board order; a task with no ticket last.
  const grouped = query.board !== "all";
  const orderOf = (task: Task) => task.column?.order ?? Infinity;
  const byRank = byPriority(filterByPlan(shown.tasks, planId));
  const rows = grouped ? byRank.toSorted((a, b) => (orderOf(a) === orderOf(b) ? 0 : orderOf(a) - orderOf(b))) : byRank;
  const filtered = query.statuses.length > 0 || query.sources.length > 0 || query.needs || planId !== "all";
  const link = (q: Partial<typeof query>, plan: string = planId) => href("/tasks", { ...query, ...q }, { planId: plan === "all" ? null : plan });
  const plan = query.get("plan");
  // The Planejar bar's accounts: each with its repos and its board's (default and remembered ones). An org board's
  // account has none: its Planner picks the repo.
  const planAccounts = settings.accounts.map((a) => {
    const b = boards.find((x) => x.accounts.includes(a.name));
    const repos = b?.home ? [] : [...new Set([...a.repos.map((r) => r.path), ...(b ? [...b.defaultRepos, ...Object.values(b.repos)] : [])])];
    return { name: a.name, repos, week: used(a.name), workspace: a.linear.workspace, org: !!b?.home };
  });
  // The rows the bar takes: a task to plan, and a ticket to pause, stop or resume.
  const picks: PlanPick[] = owner
    ? rows.flatMap((task) => {
        const act = rowAction(task);
        const pick = { key: `task:${task.id}`, account: "", kind: "task" as const, ticket: task.id, board: task.board };
        return canPlan(task) ? [pick] : act && act !== "plan_only" && task.workOrder ? [{ ...pick, act, workOrder: task.workOrder }] : [];
      })
    : [];
  const picked = new Set(picks.map((p) => p.key));

  const plural = (key: string, n: number) => t(`${key}.${n === 1 ? "one" : "other"}`, { n });
  const summary = (
    [
      ["running", counts.in_progress],
      ["pr", counts.in_review],
      ["you", needs],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([key, n], i) => (
      <span key={key} className={cn(key === "you" && `font-medium ${AMBER}`)}>
        {i > 0 && <span className="font-normal text-muted-foreground"> · </span>}
        {plural(`workOrders.summary.${key}`, n)}
      </span>
    ));
  const statusLabel = query.statuses.length ? query.statuses.map((s) => t(`tasks.status.${s}`)).join(", ") : t("tasks.filters.all");

  // What a task needs, in words; an alarm says what stopped and since when, as Notificações does.
  const alarmOf = new Map(alarms.flatMap((a) => (a.ticket ? [[a.ticket.toUpperCase(), a] as const] : [])));
  const needWords = (need: NonNullable<Task["need"]>, task: Task) => {
    if (need.reason === "answer") return plural("tasks.need.answer", need.count);
    const a = need.reason === "alarm" ? alarmOf.get(task.id.toUpperCase()) : undefined;
    return a ? t(`notifications.alarms.kind.${a.kind}.title`, { ago: fmt.ago(a.since), duration: fmt.duration(a.since) }) : t(`tasks.need.${need.reason}`);
  };
  // A part of a row's second line, in words.
  const part = (p: LinePart, task: Task): ReactNode => {
    switch (p.kind) {
      case "state":
        return t("tasks.line.state", { state: p.state, tracker: trackerName(p.tracker) });
      case "parent":
        return t("tasks.line.parent", { parent: p.label });
      case "noParent":
        return t("tasks.line.noParent");
      case "need":
        return (
          <span className={cn("font-medium", AMBER)}>{needWords(p.need, task)}</span>
        );
      case "waits":
        return p.waits.reason === "dependency" ? t(`tasks.waits.dependency.${p.waits.ids.length === 1 ? "one" : "other"}`, { ids: p.waits.ids.join(", ") }) : t(`tasks.waits.${p.waits.reason}`);
      case "pr":
        return t("tasks.line.pr", { number: p.number });
      case "running":
        return t("tasks.line.running", { ago: fmt.ago(p.since) });
      case "score":
        return t("tasks.line.score", { score: p.score });
    }
  };

  // The plan of a row, as a chip.
  const planChip = (task: Task) => {
    const l = planLabelText(task.planLabel);
    return <PlanChip tone={l.tone}>{t(l.key, { plan: l.plan ?? "" })}</PlanChip>;
  };
  // The Board column: the ticket's column as its tracker names it. A work order with no ticket shows its own status.
  const boardCell = (task: Task) => (
    <span className="flex min-w-0 items-center gap-2 text-[13px] leading-4">
      <StatusIcon status={task.status} />
      <span className="truncate">{task.column?.name ?? t(`tasks.status.${task.status}`)}</span>
    </span>
  );

  const row = (task: Task) => {
    const parts = secondLine(task);
    const need = needLink(task, query);
    const act = rowAction(task);
    const open = href(taskHref(task.id), query);
    const pr = task.second.kind === "work_order" && task.second.pr !== null;
    return (
      <PickRow
        key={task.id}
        canEdit={owner}
        pick={picked.has(`task:${task.id}`) ? `task:${task.id}` : null}
        href={open}
        inset={owner ? "pl-7" : ""}
        className={cn("md:h-14 md:pr-2 md:pl-3", task.need && "relative bg-warning/7 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-warning")}
        lead={
          <>
            <span className="flex shrink-0 items-center gap-1.5 text-[13px] leading-4 whitespace-nowrap md:w-[120px]">
              <PriorityIcon priority={task.priority} />
              <span className="max-md:sr-only">{t(`tasks.priority.${task.priority ?? "none"}`)}</span>
            </span>
            <span className="min-w-0 shrink-0 truncate pl-2 font-mono text-xs leading-4 text-muted-foreground md:w-[96px] md:pl-0 md:text-[13px]">{task.id}</span>
            <time
              dateTime={task.updatedAt?.toISOString()}
              title={task.updatedAt ? fmt.exact(task.updatedAt) : undefined}
              className="ml-auto shrink-0 pl-2 text-xs leading-4 whitespace-nowrap text-muted-foreground md:hidden"
            >
              {fmt.ago(task.updatedAt)}
            </time>
          </>
        }
        title={
          <Link href={open} prefetch={false} className={cn("text-[15px] leading-5 font-medium break-words md:truncate md:text-sm", task.status === "done" && "text-muted-foreground")}>
            {task.title}
          </Link>
        }
        note={
          parts.length > 0 && (
            <>
              {parts.map((p, i) => (
                <span key={i}>
                  {i > 0 && " · "}
                  {part(p, task)}
                </span>
              ))}
            </>
          )
        }
        cols={
          <>
            <span className="flex min-w-0 pt-1 pl-7 md:w-[184px] md:shrink-0 md:pt-0 md:pl-0 md:pr-4">{planChip(task)}</span>
            {!grouped && <span className="flex min-w-0 pt-1 pl-7 md:w-[140px] md:shrink-0 md:pt-0 md:pl-0 md:pr-3">{boardCell(task)}</span>}
            <span className="flex min-w-0 pt-1 pl-7 md:w-[210px] md:shrink-0 md:pt-0 md:pl-0">
              <JidokaChips jidoka={task.jidoka} text={t} />
            </span>
          </>
        }
        action={
          act && task.workOrder ? (
            <TicketAction id={task.workOrder} action={act} pr={pr} canEdit={owner} className="md:pr-4" />
          ) : canPlan(task) ? (
            <PlanTask id={task.id} canEdit={owner} strong={task.status === "todo"} className="md:pr-4" />
          ) : need ? (
            <span className="md:pr-4">
              <Link
                href={need.href}
                prefetch={false}
                className="flex h-8 items-center rounded-sm border border-foreground bg-background px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted md:h-[30px]"
              >
                {t(`tasks.needAction.${need.reason}`)}
              </Link>
            </span>
          ) : null
        }
      />
    );
  };

  return (
    <>
      <div className="flex min-w-0 flex-col gap-4 md:gap-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 md:items-baseline">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("tasks.title")}</h1>
            <span className="hidden text-sm leading-5 text-muted-foreground md:inline">
              {shown.syncedAt ? t("tasks.synced", { board: boardLabel, ago: fmt.ago(shown.syncedAt) }) : t("tasks.board", { board: boardLabel })}
            </span>
            {/* Below md the board is a menu next to the title. */}
            <details className="relative md:hidden">
              <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded-full border px-3 text-sm leading-5 [&::-webkit-details-marker]:hidden">
                {boardLabel}
                <ChevronDownIcon className="size-3.5 text-muted-foreground" />
              </summary>
              <div className="absolute top-full left-0 z-20 mt-1.5 flex w-48 flex-col rounded-lg border bg-background p-1 shadow-md">
                {[{ id: "all", name: t("boards.all") }, ...boards].map((b) => (
                  <Link
                    key={b.id}
                    href={boardHref("/tasks", query, b.id)}
                    prefetch={false}
                    className={cn("flex h-9 items-center rounded-sm px-2.5 text-sm", query.board === b.id && "bg-muted font-medium")}
                  >
                    {b.name}
                  </Link>
                ))}
              </div>
            </details>
          </div>
          <p className="hidden text-sm leading-5 text-muted-foreground md:block">
            {filtered ? (
              <>
                {t("tasks.filters.shown", { n: shown.tasks.length, total: every.tasks.length })} ·{" "}
                <Link href={href("/tasks", { days: query.days, board: query.board })} prefetch={false} className="underline underline-offset-2 hover:text-foreground">
                  {t("tasks.filters.clear")}
                </Link>
              </>
            ) : (
              summary
            )}
          </p>
        </div>
        {/* The link of a ticket that is not assigned to the user: the label below shows the bar (?plan= opens it). */}
        <input id="plan-open" type="checkbox" defaultChecked={!!plan} className="peer sr-only" />
        <PlanBar
          accounts={planAccounts}
          efforts={EFFORTS}
          initialUrl={plan}
          initialAccount={query.get("account") || null}
          canEdit={owner}
          className="hidden peer-checked:flex"
        />
        {/* Below md: the needs chip and the statuses, a row that scrolls sideways. */}
        <ScrollRow label={t("tasks.filters.status")} className="-mx-5 gap-2 px-5 md:hidden">
          <Link
            href={link({ needs: !query.needs })}
            prefetch={false}
            aria-current={query.needs ? "true" : undefined}
            className={cn(
              "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] leading-4 font-medium whitespace-nowrap",
              query.needs ? "border-[#B45309] bg-warning/25 text-[#B45309]" : "border-warning/50 bg-warning/8 text-[#B45309]",
            )}
          >
            <span className="size-1.5 rounded-full bg-warning" />
            {t("tasks.filters.you")} {needs}
          </Link>
          {TASK_STATUSES.map((s) => {
            const on = query.statuses.includes(s);
            return (
              <Link
                key={s}
                href={link({ statuses: toggleStatus(query.statuses, s) })}
                prefetch={false}
                aria-current={on ? "true" : undefined}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] leading-4 whitespace-nowrap text-neutral-700",
                  on && "border-primary bg-primary font-medium text-primary-foreground",
                )}
              >
                {t(`tasks.status.${s}`)}
                <span className={cn("font-mono text-xs", on ? "text-primary-foreground/70" : "text-muted-foreground")}>{counts[s]}</span>
              </Link>
            );
          })}
        </ScrollRow>
        {/* From md: the Status menu and the source chips. */}
        <div className="hidden min-w-0 items-center gap-2 pb-1 md:flex">
          <details className="relative">
            <summary
              className={cn(
                "flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-sm border bg-background px-2.5 text-[13px] leading-4 [&::-webkit-details-marker]:hidden",
                query.statuses.length > 0 && "border-foreground",
              )}
            >
              <span className="text-muted-foreground">{t("tasks.filters.status")}</span>
              <span className="max-w-[260px] truncate font-medium">{statusLabel}</span>
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            </summary>
            <div className="absolute top-full left-0 z-20 mt-2 flex w-[272px] flex-col rounded-lg border bg-background p-1.5 shadow-[0_12px_32px_#0a0a0a1f,0_1px_2px_#0a0a0a0f]">
              <p className="px-2 pt-1.5 pb-2 text-xs leading-4 font-medium text-muted-foreground">{t("tasks.filters.show")}</p>
              {TASK_STATUSES.map((s) => {
                const on = query.statuses.includes(s);
                return (
                  <Link
                    key={s}
                    href={link({ statuses: toggleStatus(query.statuses, s) })}
                    prefetch={false}
                    role="menuitemcheckbox"
                    aria-checked={on}
                    className={cn("flex h-8 shrink-0 items-center gap-2.5 rounded-sm px-2 text-[13px] leading-4 hover:bg-muted", on && "bg-muted font-medium")}
                  >
                    <Box on={on} />
                    <StatusIcon status={s} />
                    <span className="grow">{t(`tasks.status.${s}`)}</span>
                    <span className="font-mono text-xs font-normal text-muted-foreground">{counts[s]}</span>
                  </Link>
                );
              })}
              <span className="mt-1.5 h-px shrink-0 bg-border" />
              <Link
                href={link({ needs: !query.needs })}
                prefetch={false}
                role="menuitemcheckbox"
                aria-checked={query.needs}
                className={cn("mt-1 flex h-[34px] shrink-0 items-center gap-2.5 rounded-sm px-2 text-[13px] leading-4 font-medium hover:bg-muted", AMBER, query.needs && "bg-warning/10")}
              >
                <span className="mx-[5px] size-1.5 shrink-0 rounded-full bg-warning" />
                <span className="grow">{t("tasks.filters.needsYou")}</span>
                <span className="font-mono text-xs font-normal text-muted-foreground">{needs}</span>
              </Link>
              <div className="mt-1 flex justify-between gap-3 border-t px-2 pt-2 pb-1 text-xs leading-4 text-muted-foreground">
                <Link href={link({ statuses: [] })} prefetch={false} className="underline underline-offset-2 hover:text-foreground">
                  {t("tasks.filters.all")}
                </Link>
                {query.sources.length === 1 && sources.get(query.sources[0]) && (
                  <span className="text-right">
                    {t("tasks.filters.countIn", { source: `${trackerName(sources.get(query.sources[0])!.tracker)} · ${sources.get(query.sources[0])!.workspace}` })}
                  </span>
                )}
              </div>
            </div>
          </details>
          {scoped.sources.length > 0 && (
            <>
              <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
              <span className="pr-0.5 text-[13px] leading-4 text-muted-foreground">{t("tasks.filters.source")}</span>
              {scoped.sources.map((s) => {
                const on = query.sources.includes(s.id);
                return (
                  <Link
                    key={s.id}
                    href={link({ sources: toggleSource(query.sources, s.id) })}
                    prefetch={false}
                    aria-current={on ? "true" : undefined}
                    className={cn(
                      "flex h-7 shrink-0 items-center gap-1.5 rounded-[14px] border pr-2.5 pl-2 text-[13px] leading-4 text-neutral-700 hover:bg-muted",
                      on && "border-primary bg-primary text-primary-foreground hover:bg-primary",
                    )}
                  >
                    <span className={cn(on && "rounded-[4px] ring-1 ring-primary-foreground")}>
                      <SourceBadge tracker={s.tracker} />
                    </span>
                    {trackerName(s.tracker)} · {s.workspace}
                    <span className={cn("font-mono text-xs", on ? "text-primary-foreground/70" : "text-muted-foreground")}>{s.count}</span>
                  </Link>
                );
              })}
            </>
          )}
          <span className="grow" />
          {owner && (
            <label htmlFor="plan-open" className="cursor-pointer text-[13px] leading-4 font-medium whitespace-nowrap hover:underline">
              {t("tasks.planLink")}
            </label>
          )}
          <span className="text-[13px] leading-4 whitespace-nowrap text-muted-foreground">{t("tasks.filters.byPriority")}</span>
        </div>
        {/* The plan chips: all, one per plan with done/total (amber: no plan record), and no project. */}
        {chips.length > 2 && (
          <ScrollRow label={t("tasks.plans.label")} className="-mx-5 items-center gap-2 px-5 md:mx-0 md:flex-wrap md:px-0">
            <span className="shrink-0 pr-0.5 text-[13px] leading-4 text-muted-foreground">{t("tasks.plans.label")}</span>
            {chips.map((c) => {
              const on = planId === c.id;
              const name = c.id === "all" ? t("tasks.plans.all") : c.id === "none" ? t("tasks.plans.none") : (c.title ?? c.id);
              const plan = c.id !== "all" && c.id !== "none";
              return (
                <Link
                  key={c.id}
                  href={link({}, c.id)}
                  prefetch={false}
                  aria-current={on ? "true" : undefined}
                  title={c.missing ? t("tasks.plans.missing") : undefined}
                  className={cn(
                    "flex h-8 shrink-0 items-center gap-2 rounded-sm border bg-background px-3 text-[13px] leading-4 whitespace-nowrap hover:bg-muted",
                    c.missing && "border-warning/60 bg-warning/8 text-[#B45309] hover:bg-warning/15",
                    on && "border-primary bg-primary text-primary-foreground hover:bg-primary",
                  )}
                >
                  {c.missing && <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />}
                  <span className="max-w-[200px] truncate">{name}</span>
                  {plan && !c.missing && c.total > 0 && (
                    <span aria-hidden className="hidden h-1 w-12 overflow-hidden rounded-full bg-border md:block">
                      <span className="block h-full rounded-full bg-success" style={{ width: `${(100 * c.done) / c.total}%` }} />
                    </span>
                  )}
                  <span className={cn("font-mono text-xs", on ? "text-primary-foreground/70" : "text-muted-foreground", c.missing && !on && "text-[#B45309]")}>
                    {plan ? `${c.done}/${c.total}` : c.total}
                  </span>
                </Link>
              );
            })}
          </ScrollRow>
        )}
        {/* A project whose plan has no record: its tickets wait; the plan is registered from outside jidoka. */}
        {missing.length > 0 && (
          <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border-l-[3px] border-warning bg-warning/8 px-3.5 py-2.5 text-[13px] leading-5">
            <TriangleAlertIcon aria-hidden className={cn("size-4 shrink-0", AMBER)} />
            <span className={cn("font-semibold", AMBER)}>{plural("tasks.missing.title", missing.length)}</span>
            <span className={AMBER}>{missing.map((m) => `${m.title ?? m.id} · ${plural("tasks.missing.waiting", m.waiting)}`).join(" · ")}</span>
            <span className="text-muted-foreground">
              {t("tasks.missing.skill", { skill: "\u0000" })
                .split("\u0000")
                .flatMap((x, i) => [i > 0 && <code key={i} className="font-mono text-xs text-foreground">register-plan</code>, x])}
            </span>
          </p>
        )}
        {scoped.errors.map((e) => {
          const s = sources.get(e.source);
          return (
            <p key={`${e.board}:${e.source}`} className="text-[13px] leading-5 text-muted-foreground">
              {t("tasks.sourceFailed", { source: s ? `${trackerName(s.tracker)} · ${s.workspace}` : e.source, kind: e.kind })}
            </p>
          );
        })}
      </div>
      {rows.length ? (
        <PlanMany picks={picks} canEdit={owner} query={{ days: query.days, statuses: query.statuses, sources: query.sources, board: query.board, needs: query.needs }} accounts={accounts} boards={names}>
          <div className="flex min-w-0 flex-col border-b">
            <div className={cn("hidden h-9 shrink-0 items-center pr-2 pl-3 text-xs leading-4 text-muted-foreground md:flex", owner && "pl-10")}>
              <span className="w-[120px] shrink-0">{t("tasks.columns.priority")}</span>
              <span className="w-[96px] shrink-0">{t("tasks.columns.ticket")}</span>
              <span className="grow">{t("tasks.columns.title")}</span>
              <span className="w-[184px] shrink-0">{t("tasks.columns.plan")}</span>
              {!grouped && <span className="w-[140px] shrink-0">{t("tasks.columns.board")}</span>}
              <span className="w-[210px] shrink-0 text-auto">{t("tasks.columns.jidoka")}</span>
              <span className="w-[150px] shrink-0" />
            </div>
            {rows.map((task, i) => {
              const name = task.column?.name ?? t(`tasks.status.${task.status}`);
              const first = grouped && (i === 0 || (rows[i - 1].column?.name ?? t(`tasks.status.${rows[i - 1].status}`)) !== name);
              return first ? (
                <div key={task.id} className="flex min-w-0 flex-col">
                  <div className="flex h-9 shrink-0 items-center gap-2 border-t bg-muted/40 px-3 text-xs leading-4">
                    <StatusIcon status={task.status} />
                    <span className="font-semibold">{name}</span>
                    <span className="font-mono text-muted-foreground">{rows.filter((x) => (x.column?.name ?? t(`tasks.status.${x.status}`)) === name).length}</span>
                  </div>
                  {row(task)}
                </div>
              ) : (
                row(task)
              );
            })}
          </div>
        </PlanMany>
      ) : (
        <p className="text-sm text-muted-foreground">{t("tasks.empty")}</p>
      )}
    </>
  );
}
