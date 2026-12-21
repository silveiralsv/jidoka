// Overview, the home page: what each board is doing, with no model. Per board, a bar of the user's open tickets by the
// board's own columns (as the tracker names and orders them) and, under it, the work orders by jidoka stage; the
// tickets the boards finished per day; and what the scheduler did on the boards today. Every number comes from the task
// list (lib/tasks.ts) and the scheduler's log; every bar is plain markup, so the page needs no script.
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { readAlarms } from "@/lib/alarms";
import { listBoards } from "@/lib/boards";
import { getI18n } from "@/lib/i18n/server";
import { readRunnerLog } from "@/lib/log";
import { boardEvents, donePerDay, summarize } from "@/lib/overview";
import { href, taskHref } from "@/lib/query";
import { STAGES } from "@/lib/stage";
import type { TaskStatus, TrackerState } from "@/lib/task-status";
import { listTasks } from "@/lib/tasks";
import { cn } from "@/lib/utils";

// A started column's color by its place among the board's started columns; backlog and todo are grays.
const STARTED = ["#FFB900", "#009689", "#104E64", "#1B6B87", "#5B7C99", "#8FA3B5"];
const BOARD_COLORS = ["#F54A00", "#009689", "#104E64", "#FFB900", "#A1A1A1"];
const DARK_TEXT = new Set(["#FFB900", "#E5E5E5", "#8FA3B5"]);
const OF_TYPE: Record<TrackerState, TaskStatus[]> = { backlog: ["backlog"], todo: ["todo"], started: ["in_progress", "in_review"], done: ["done"] };
const AMBER = "text-[#B45309]";

export default async function OverviewPage() {
  const now = new Date();
  const [{ t, fmt }, { tasks, syncedAt }, boards, alarms, log] = await Promise.all([getI18n(), listTasks(), listBoards(), readAlarms(now), readRunnerLog()]);
  const summary = summarize(tasks, boards);
  const days = donePerDay(tasks, now, 14);
  const events = boardEvents(log, now).slice(0, 8);
  const titleOf = new Map(tasks.map((x) => [x.id.toUpperCase(), x.title]));
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const week = sum(days.slice(7).map((d) => d.total));
  const before = sum(days.slice(0, 7).map((d) => d.total));
  // A board write that failed twice in a row is the scheduler's alarm `repeated_error` on a board_move line.
  const moveErrors = alarms.filter((a) => a.kind === "repeated_error" && a.seen.startsWith("board_move ")).length;
  const kpis = [
    { label: t("overview.kpi.working"), value: sum(summary.map((b) => b.places.used)), sub: t("overview.kpi.workingSub", { max: sum(summary.map((b) => b.places.max)), waiting: sum(summary.map((b) => b.inQueue)) }) },
    { label: t("overview.kpi.needs"), value: tasks.filter((x) => x.need !== null).length, sub: t("overview.kpi.needsSub"), tone: "needs" as const, link: href("/tasks", { days: 14, needs: true }) },
    { label: t("overview.kpi.moveErrors"), value: moveErrors, sub: t("overview.kpi.moveErrorsSub"), tone: moveErrors ? ("bad" as const) : undefined, link: "/notifications" },
    { label: t("overview.kpi.done"), value: week, sub: t("overview.kpi.doneSub", { n: before }) },
  ];
  const top = Math.max(1, ...days.map((d) => d.total));
  const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("overview.title")}</h1>
          <span className="text-sm leading-5 text-muted-foreground">{t("overview.subtitle")}</span>
        </div>
        {syncedAt && <span className="text-sm leading-5 text-muted-foreground">{t("overview.synced", { ago: fmt.ago(syncedAt) })}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        {kpis.map((k) => {
          const body = (
            <Card className="h-full gap-1 px-4 py-4">
              <span className="text-xs leading-4 text-muted-foreground">{k.label}</span>
              <span className={cn("text-3xl leading-9 font-semibold tracking-tight", k.tone === "needs" && k.value > 0 && AMBER, k.tone === "bad" && "text-destructive")}>{fmt.number(k.value)}</span>
              <span className="text-xs leading-4 text-muted-foreground">{k.sub}</span>
            </Card>
          );
          return k.link ? (
            <Link key={k.label} href={k.link} prefetch={false} className="rounded-xl hover:bg-muted/40">
              {body}
            </Link>
          ) : (
            <div key={k.label}>{body}</div>
          );
        })}
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-base leading-5 font-semibold">{t("overview.boards.title")}</h2>
          <span className="text-xs leading-4 text-muted-foreground">{t("overview.boards.hint")}</span>
        </div>
        {summary.length === 0 && <p className="text-sm text-muted-foreground">{t("overview.noBoards")}</p>}
        {summary.map((b) => {
          let started = 0;
          const colored = b.columns.map((c) => ({ ...c, color: c.type === "backlog" ? "#E5E5E5" : c.type === "todo" ? "#A1A1A1" : STARTED[Math.min(started++, STARTED.length - 1)] }));
          const moves = !!boards.find((x) => x.id === b.id)?.moveBoard;
          return (
            <Card key={b.id} className="gap-3 px-4 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <Link href={href("/tasks", { days: 14, board: b.id })} prefetch={false} className="text-sm leading-5 font-semibold hover:underline">
                    {b.name}
                  </Link>
                  <span className="text-xs leading-4 text-muted-foreground">
                    {t("overview.boards.open", { n: b.open })} · {t(moves ? "overview.boards.moves.on" : "overview.boards.moves.off")}
                  </span>
                </div>
                <span className="text-xs leading-4 text-muted-foreground">{t("overview.boards.places", { used: b.places.used, max: b.places.max, waiting: b.inQueue })}</span>
              </div>
              {b.open === 0 ? (
                <p className="text-xs leading-4 text-muted-foreground">{t("overview.boards.empty")}</p>
              ) : (
                <>
                  <div className="flex h-7 gap-0.5" role="img" aria-label={colored.map((c) => `${c.name} ${c.count}`).join(", ")}>
                    {colored.map((c) => (
                      <Link
                        key={c.name}
                        href={href("/tasks", { days: 14, board: b.id, statuses: OF_TYPE[c.type] })}
                        prefetch={false}
                        title={`${c.name} · ${c.count}`}
                        className={cn("flex min-w-5 items-center justify-center rounded-[4px] text-xs", DARK_TEXT.has(c.color) ? "text-foreground" : "text-white")}
                        style={{ flex: c.count, background: c.color }}
                      >
                        {c.count}
                      </Link>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-4 text-muted-foreground">
                    {colored.map((c) => (
                      <span key={c.name} className="flex items-center gap-1.5">
                        <span className="size-2 rounded-[2px]" style={{ background: c.color }} />
                        {c.name}
                      </span>
                    ))}
                  </div>
                </>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                <span className="w-12 shrink-0 text-xs leading-4 font-medium text-auto">{t("stage.label")}</span>
                {STAGES.map((s) => (
                  <span key={s} className={cn("rounded-full border px-2.5 py-1 text-xs leading-4", b.stages[s] === 0 && "text-ring", s === "review" && b.stages[s] > 0 && `border-warning/70 ${AMBER}`)}>
                    {t(`stage.${s}`)} <span className={cn(b.stages[s] > 0 && "font-semibold")}>{b.stages[s]}</span>
                  </span>
                ))}
                {b.delivered > 0 && (
                  <span className="rounded-full bg-muted px-2.5 py-1 text-xs leading-4">
                    {t("overview.boards.delivered")} <span className="font-semibold">{b.delivered}</span>
                  </span>
                )}
                <span className="grow" />
                <span className="text-xs leading-4 text-muted-foreground">{t("overview.boards.without", { n: b.without })}</span>
              </div>
            </Card>
          );
        })}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="gap-3 px-4 py-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm leading-5 font-semibold">{t("overview.done.title")}</h2>
            <span className="text-xs leading-4 text-muted-foreground">{t("overview.done.hint", { days: days.length })}</span>
          </div>
          <div className="flex h-[120px] items-end gap-2 border-b" role="img" aria-label={days.map((d) => `${day(d.day)}: ${d.total}`).join(", ")}>
            {days.map((d) => (
              <div key={d.day} title={`${day(d.day)} · ${d.total}`} className="flex flex-1 flex-col-reverse gap-px">
                {boards.map((b, i) =>
                  d.counts[b.id] ? <span key={b.id} style={{ height: Math.max(2, Math.round((112 * d.counts[b.id]) / top)), background: BOARD_COLORS[i % BOARD_COLORS.length] }} /> : null,
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-between font-mono text-xs leading-4 text-muted-foreground">
            <span>{day(days[0].day)}</span>
            <span>{day(days[Math.floor(days.length / 2)].day)}</span>
            <span>{day(days.at(-1)!.day)}</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-4 text-muted-foreground">
            {boards.map((b, i) => (
              <span key={b.id} className="flex items-center gap-1.5">
                <span className="size-2 rounded-[2px]" style={{ background: BOARD_COLORS[i % BOARD_COLORS.length] }} />
                {b.name}
              </span>
            ))}
          </div>
        </Card>

        <Card className="gap-1 px-4 py-4">
          <div className="flex items-baseline justify-between gap-3 pb-2">
            <h2 className="text-sm leading-5 font-semibold">{t("overview.events.title")}</h2>
            <span className="text-xs leading-4 text-muted-foreground">{t("overview.events.hint")}</span>
          </div>
          {events.length === 0 && <p className="border-t pt-3 text-xs leading-4 text-muted-foreground">{t("overview.events.empty")}</p>}
          {events.map((e, i) => (
            <Link key={i} href={taskHref(e.ticket)} prefetch={false} className="flex flex-col gap-0.5 border-t py-2.5 hover:bg-muted/40">
              <span className="flex gap-2 text-sm leading-5">
                <span className="w-[76px] shrink-0 font-mono text-xs leading-5 text-muted-foreground">{e.ticket}</span>
                <span className="min-w-0 truncate">{titleOf.get(e.ticket.toUpperCase()) ?? ""}</span>
              </span>
              <span className="pl-[84px] text-xs leading-4 text-muted-foreground">
                {e.kind === "move" ? t("overview.events.move", { text: e.text.replace("->", "→") }) : e.kind === "pause" ? t("overview.events.pause") : t(`overview.events.close.${e.text || "done"}`)} · {fmt.ago(e.at)}
              </span>
            </Link>
          ))}
        </Card>
      </div>
    </div>
  );
}
