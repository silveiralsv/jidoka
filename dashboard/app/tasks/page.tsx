// Tasks (RF1-RF5, RF9; AC6, AC7, AC11): every task assigned to the user in the trackers of each board, and every work
// order, grouped by the six statuses (native <details>: Done folded). The filters live in the URL: the Status menu and
// the "Só o que precisa de você" shortcut (?status, ?needs), the source chips (?source), the board in the sidebar
// (?board); every filter is a link, no client state. A row that needs the user is amber, says why and has its one
// action; a Backlog or Todo row has Planejar, and the owner can check several and plan them from the bar
// (components/plan-many.tsx), each on its board's account with the most weekly limit left. A ticket that is not
// assigned to the user is planned from its link (?plan=<url> opens the bar). Below md the statuses are chips and the
// board is a menu next to the title. A task with a scheduler alarm needs the user too: its line says what stopped.
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { PlanBar } from "@/components/plan-bar";
import { PickRow, PlanMany, type PlanPick } from "@/components/plan-many";
import { PlanTask } from "@/components/plan-task";
import { ScrollRow } from "@/components/query-controls";
import { ParentButton } from "@/components/work-order-actions";
import { SourceBadge, StatusIcon, trackerName } from "@/components/task-bits";
import { readAlarms } from "@/lib/alarms";
import { mayWrite } from "@/lib/auth";
import { listBoards, pickAccount } from "@/lib/boards";
import { getClientSettings } from "@/lib/client-settings";
import { getI18n } from "@/lib/i18n/server";
import { EFFORTS } from "@/lib/intake";
import { boardHref, href, readQuery, taskHref, type SearchParams } from "@/lib/query";
import { TASK_STATUSES, type TaskStatus } from "@/lib/task-status";
import { canPlan, childKind, needLink, nest, projectKids, secondLine, statusCounts, toggleSource, toggleStatus, visibleGroups, type ChildKind, type LinePart } from "@/lib/task-view";
import { groupTasks, listTasks, type Task } from "@/lib/tasks";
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
const AMBER_ROW = "relative bg-warning/7 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-warning";
const NEED_LINK = "flex h-8 items-center rounded-sm border border-foreground bg-background px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted md:h-[30px]";
// A child under its project: a child in the queue (its plan is the project's) has Todo's icon.
const KID_ICON: Record<ChildKind, TaskStatus> = { you: "in_progress", running: "in_progress", review: "in_review", waiting: "todo", done: "done" };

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
  // A project is one row and one count; its children are under it. It needs the user when it or a child does.
  const { counts } = statusCounts(nest(scoped.tasks).tops);
  const { needs } = statusCounts(scoped.tasks);
  const { tops, kidsOf } = nest(shown.tasks);
  const asks = (task: Task) => task.need !== null || kidsOf(task).some((k) => k.need !== null);
  const groups = visibleGroups(groupTasks(tops), query)
    .filter((g) => g.tasks.length || query.statuses.includes(g.status))
    .map((g) => ({ ...g, needs: g.tasks.filter(asks).length }));
  const filtered = query.statuses.length > 0 || query.sources.length > 0 || query.needs;
  const link = (q: Partial<typeof query>) => href("/tasks", { ...query, ...q });
  const plan = query.get("plan");
  // The Planejar bar's accounts: each with its repos and its board's (default and remembered ones). An org board's
  // account has none: its Planner picks the repo.
  const planAccounts = settings.accounts.map((a) => {
    const b = boards.find((x) => x.accounts.includes(a.name));
    const repos = b?.home ? [] : [...new Set([...a.repos.map((r) => r.path), ...(b ? [...b.defaultRepos, ...Object.values(b.repos)] : [])])];
    return { name: a.name, repos, week: used(a.name), workspace: a.linear.workspace, org: !!b?.home };
  });
  const picks: PlanPick[] = owner
    ? shown.tasks.filter(canPlan).map((task) => ({ key: `task:${task.id}`, account: "", kind: "task" as const, joins: null, ticket: task.id, board: task.board }))
    : [];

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

  const needText = (task: Task) => needWords(task.need!, task);
  const needAction = (task: Task) => {
    const action = needLink(task, query);
    return (
      action && (
        <Link href={action.href} prefetch={false} className={NEED_LINK}>
          {t(`tasks.needAction.${action.reason}`)}
        </Link>
      )
    );
  };
  const updated = (task: Task) => (
    <time dateTime={task.updatedAt?.toISOString()} title={task.updatedAt ? fmt.exact(task.updatedAt) : undefined} className="w-[72px] shrink-0 pl-2 text-right text-xs leading-4 whitespace-nowrap text-muted-foreground">
      {fmt.ago(task.updatedAt)}
    </time>
  );

  // A child of a project: one short line. Its parent is the row above, and its plan is the project's.
  const kid = (task: Task) => {
    const kind = childKind(task);
    const parts = secondLine(task).filter((p) => p.kind !== "parent" && p.kind !== "noParent" && p.kind !== "score");
    const action = needAction(task);
    return (
      <div key={task.id} className={cn("flex min-h-11 items-center border-t bg-muted/40 py-2 pr-2 pl-3 md:py-0 md:pl-10", task.need && AMBER_ROW)}>
        <span className="flex w-7 shrink-0">
          <StatusIcon status={KID_ICON[kind]} />
        </span>
        <span className="hidden w-[84px] shrink-0 truncate font-mono text-[13px] leading-4 text-muted-foreground md:block">{task.id}</span>
        <span className="flex min-w-0 grow basis-0 flex-col gap-x-2.5 pr-3 md:flex-row md:items-center md:pr-4">
          <Link href={href(taskHref(task.id), query)} prefetch={false} className={cn("truncate text-[13px] leading-5 font-medium hover:underline", kind === "done" && "text-muted-foreground")}>
            {task.title}
          </Link>
          <span className="min-w-0 truncate text-xs leading-4 text-muted-foreground">
            {parts.length
              ? parts.map((p, i) => (
                  <span key={i}>
                    {i > 0 && " · "}
                    {part(p, task)}
                  </span>
                ))
              : kind === "waiting" && t("tasks.project.queue")}
          </span>
        </span>
        <span className={cn("hidden w-[104px] shrink-0 truncate font-mono text-xs leading-4 md:block", task.account ? "text-foreground" : "text-ring")}>{task.account ?? "—"}</span>
        <span className={cn("shrink-0 justify-end md:flex md:w-[150px] md:pr-4", action ? "flex" : "hidden")}>{action}</span>
        {updated(task)}
      </div>
    );
  };

  // A project (a parent work order): one row with its plan's state and its children's progress; open, its first
  // children that are not done, the others behind a second fold. It opens by itself when a child needs the user.
  const project = (task: Task) => {
    const p = task.project!;
    const { shown: first, rest, needs: n } = projectKids(kidsOf(task));
    const restDone = rest.filter((k) => k.status === "done").length;
    const action = needAction(task);
    const open = href(taskHref(task.id), query);
    const source = task.source ? sources.get(task.source) : undefined;
    const tracker = task.source?.split(":")[0] ?? null;
    const line: ReactNode[] = [
      task.need && (
        <span key="need" className={cn("font-medium", AMBER)}>
          {needText(task)}
        </span>
      ),
      n > 0 && (
        <span key="kids" className={cn("font-medium", AMBER)}>
          {plural("tasks.project.kidsNeed", n)}
        </span>
      ),
      p.paused && (
        <span key="paused" className="font-medium text-neutral-700">
          {t("tasks.project.paused")}
        </span>
      ),
      p.total > 0 && t("tasks.project.progress", { done: p.done, total: p.total }),
      p.active > 0 && plural("tasks.project.active", p.active),
      p.waiting > 0 && t("tasks.project.waiting", { n: p.waiting }),
    ].filter(Boolean);
    const plan = (
      <Link href={href(taskHref(task.id), query, { tab: "plan" })} prefetch={false} className="ml-auto text-foreground underline underline-offset-2">
        {t("tasks.project.open")}
      </Link>
    );
    const foot = "flex min-h-9 items-center gap-2.5 border-t bg-muted/40 py-2 pr-4 pl-3 text-xs leading-4 text-muted-foreground md:pl-10";
    return (
      <details key={task.id} open={n > 0} className="group/p flex min-w-0 flex-col border-t">
        <summary className={cn("flex min-h-16 cursor-pointer list-none items-center py-2 pr-2 pl-3 hover:bg-muted/50 md:py-0 [&::-webkit-details-marker]:hidden", (task.need || n > 0) && AMBER_ROW)}>
          <span className="flex w-7 shrink-0">
            <ChevronRightIcon className="size-4 transition-transform group-open/p:rotate-90" />
          </span>
          <span className="hidden w-[84px] shrink-0 md:flex">
            <span className="rounded-[4px] bg-primary px-[7px] font-mono text-[11px] leading-5 font-medium text-primary-foreground">{t("workOrders.project")}</span>
          </span>
          <span className="flex min-w-0 grow basis-0 flex-col gap-0.5 pr-3 md:pr-4">
            <span className="flex min-w-0 items-center gap-2">
              <Link href={open} prefetch={false} className={cn("truncate text-[15px] leading-5 font-semibold hover:underline md:text-sm", task.status === "done" && "text-muted-foreground")}>
                {task.title}
              </Link>
              {p.total > 0 && <span className="shrink-0 font-mono text-xs leading-4 text-muted-foreground">{plural("tasks.project.tickets", p.total)}</span>}
            </span>
            <span className="flex min-w-0 items-center gap-2.5 text-xs leading-4 text-muted-foreground">
              {p.total > 0 && (
                <span className="hidden h-1 w-40 shrink-0 overflow-hidden rounded-full bg-border md:block">
                  <span className="block h-full rounded-full bg-[#2563EB]" style={{ width: `${(100 * p.done) / p.total}%` }} />
                </span>
              )}
              <span className="truncate">
                {line.map((x, i) => (
                  <span key={i}>
                    {i > 0 && " · "}
                    {x}
                  </span>
                ))}
              </span>
            </span>
          </span>
          <span className="hidden w-[128px] shrink-0 items-center gap-1.5 text-xs leading-4 text-neutral-700 md:flex">
            {tracker ? (
              <>
                <SourceBadge tracker={tracker} />
                <span className="truncate">{source?.workspace ?? trackerName(tracker)}</span>
              </>
            ) : (
              <span className="text-ring">—</span>
            )}
          </span>
          <span className="hidden w-[72px] shrink-0 truncate text-xs leading-4 text-neutral-700 md:block">{(task.board && names[task.board]) ?? "—"}</span>
          <span className={cn("hidden w-[104px] shrink-0 truncate font-mono text-xs leading-4 md:block", task.account ? "text-foreground" : "text-ring")}>{task.account ?? "—"}</span>
          <span className="flex shrink-0 justify-end md:w-[150px] md:pr-4">
            {action ?? (owner && task.workOrder && (p.paused || p.pausable) && <ParentButton id={task.workOrder} paused={p.paused} canEdit={owner} />)}
          </span>
          <span className="hidden md:flex">{updated(task)}</span>
        </summary>
        {first.map(kid)}
        {rest.length > 0 ? (
          <details className="group/r flex min-w-0 flex-col">
            <summary className={cn(foot, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
              <span className="font-medium text-foreground underline underline-offset-2 group-open/r:hidden">{t("tasks.project.more", { n: rest.length })}</span>
              <span className="hidden font-medium text-foreground underline underline-offset-2 group-open/r:inline">{t("tasks.project.less")}</span>
              <span className="hidden md:inline">
                {[restDone > 0 && t("tasks.project.done", { n: restDone }), rest.length > restDone && t("tasks.project.waiting", { n: rest.length - restDone })].filter(Boolean).join(" · ")}
              </span>
              {plan}
            </summary>
            {rest.map(kid)}
          </details>
        ) : (
          <div className={foot}>{plan}</div>
        )}
      </details>
    );
  };

  const row = (task: Task) => {
    if (task.project) return project(task);
    const parts = secondLine(task);
    const action = needLink(task, query);
    const source = task.source ? sources.get(task.source) : undefined;
    const tracker = task.source?.split(":")[0] ?? null;
    const open = href(taskHref(task.id), query);
    return (
      <PickRow
        key={task.id}
        canEdit={owner}
        pick={canPlan(task) ? `task:${task.id}` : null}
        href={open}
        inset={owner ? "pl-7" : ""}
        className={cn("md:h-14 md:pr-2 md:pl-3", task.need && "relative bg-warning/7 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-warning")}
        lead={
          <>
            <span className="min-w-0 shrink-0 truncate font-mono text-xs leading-4 text-muted-foreground md:w-[84px] md:text-[13px]">{task.id}</span>
            {/* Below md the source, board and account sit on the first line; from md they are columns. */}
            <span className="flex min-w-0 items-center gap-1.5 truncate pl-2 text-xs leading-4 text-muted-foreground md:hidden">
              {tracker && <SourceBadge tracker={tracker} />}
              <span className="truncate">{[source?.workspace ?? (task.board && names[task.board]), task.account].filter(Boolean).join(" · ")}</span>
            </span>
            <time
              dateTime={task.updatedAt?.toISOString()}
              title={task.updatedAt ? fmt.exact(task.updatedAt) : undefined}
              className="ml-auto shrink-0 pl-2 text-xs leading-4 whitespace-nowrap text-muted-foreground md:order-last md:ml-0 md:w-[72px] md:text-right"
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
            <span className="hidden w-[128px] shrink-0 items-center gap-1.5 text-xs leading-4 text-neutral-700 md:flex">
              {tracker ? (
                <>
                  <SourceBadge tracker={tracker} />
                  <span className="truncate">{source?.workspace ?? trackerName(tracker)}</span>
                </>
              ) : (
                <span className="text-ring">—</span>
              )}
            </span>
            <span className="hidden w-[72px] shrink-0 truncate text-xs leading-4 text-neutral-700 md:block">{(task.board && names[task.board]) ?? "—"}</span>
            <span className={cn("hidden w-[104px] shrink-0 truncate font-mono text-xs leading-4 md:block", task.account ? "text-foreground" : "text-ring")}>{task.account ?? "—"}</span>
          </>
        }
        action={
          canPlan(task) ? (
            <PlanTask id={task.id} canEdit={owner} strong={task.status === "todo"} className="md:pr-4" />
          ) : action ? (
            <span className="md:pr-4">
              <Link
                href={action.href}
                prefetch={false}
                className="flex h-8 items-center rounded-sm border border-foreground bg-background px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted md:h-[30px]"
              >
                {t(`tasks.needAction.${action.reason}`)}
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
          <span className="text-[13px] leading-4 whitespace-nowrap text-muted-foreground">{t("tasks.filters.grouped")}</span>
        </div>
        {scoped.errors.map((e) => {
          const s = sources.get(e.source);
          return (
            <p key={`${e.board}:${e.source}`} className="text-[13px] leading-5 text-muted-foreground">
              {t("tasks.sourceFailed", { source: s ? `${trackerName(s.tracker)} · ${s.workspace}` : e.source, kind: e.kind })}
            </p>
          );
        })}
      </div>
      {groups.length ? (
        <PlanMany picks={picks} canEdit={owner} query={{ days: query.days, statuses: query.statuses, sources: query.sources, board: query.board, needs: query.needs }} accounts={accounts} boards={names}>
          <div className="flex min-w-0 flex-col gap-[18px] md:gap-5">
            <div className={cn("hidden h-6 shrink-0 items-center border-b pr-2 pl-3 text-xs leading-4 text-muted-foreground md:flex", owner && "pl-10")}>
              <span className="w-[84px] shrink-0">{t("tasks.columns.id")}</span>
              <span className="grow">{t("tasks.columns.task")}</span>
              <span className="w-[128px] shrink-0">{t("tasks.columns.source")}</span>
              <span className="w-[72px] shrink-0">{t("tasks.columns.board")}</span>
              <span className="w-[104px] shrink-0">{t("tasks.columns.account")}</span>
              <span className="w-[150px] shrink-0" />
              <span className="w-[72px] shrink-0 text-right">{t("tasks.columns.updated")}</span>
            </div>
            {groups.map((g) => (
              <details key={g.status} open={g.open} className="group flex min-w-0 flex-col">
                <summary className="flex h-8 min-w-0 cursor-pointer list-none items-center gap-2 md:pl-1 [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                  <StatusIcon status={g.status} />
                  <h2 className="shrink-0 text-sm leading-5 font-semibold">{t(`tasks.status.${g.status}`)}</h2>
                  <span className="font-mono text-xs leading-4 text-muted-foreground">{g.tasks.length}</span>
                  {g.status === "done" && <span className="hidden truncate pl-1 text-xs leading-4 text-muted-foreground md:inline">· {t("tasks.statusHint.done")}</span>}
                  {g.needs > 0 && (
                    <span className={cn("ml-auto flex shrink-0 items-center gap-1.5 pr-2 text-xs leading-4 font-medium", AMBER)}>
                      <span className="size-1.5 rounded-full bg-warning" />
                      {t(`tasks.needs.${g.needs === 1 ? "one" : "other"}`, { n: g.needs })}
                    </span>
                  )}
                </summary>
                <div className="flex min-w-0 flex-col border-b">{g.tasks.map(row)}</div>
              </details>
            ))}
          </div>
        </PlanMany>
      ) : (
        <p className="text-sm text-muted-foreground">{t("tasks.empty")}</p>
      )}
    </>
  );
}
