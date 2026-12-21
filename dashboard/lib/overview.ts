// The numbers of the Overview page and of `pnpm jidoka status`, from the task list alone (lib/tasks.ts): per board, its
// open tickets by the board's own columns, its work orders by jidoka stage, its places and its queue; the tickets the
// boards finished per day; and what the scheduler did on the boards today (its log). Pure: no I/O, no model.
import { STAGES, type Stage } from "./stage";
import type { TrackerState } from "./task-status";
import type { Task } from "./tasks";

export type BoardSummary = {
  id: string;
  name: string;
  open: number; // its tickets not in a done column
  columns: { name: string; type: TrackerState; count: number }[]; // in board order; done columns left out
  stages: Record<Stage, number>; // live work orders of open tickets
  inQueue: number;
  places: { used: number; max: number };
  needs: number;
  delivered: number; // open tickets whose work order is delivered: the board has more columns after jidoka's work
  without: number; // open tickets with no live work order
};

const working = (t: Task) => t.jidoka?.stage != null && !t.jidoka.marks.includes("waits_other") && !t.jidoka.marks.includes("queued") && !t.jidoka.marks.includes("paused") && (t.jidoka.stage === "execute" || t.jidoka.stage === "pr" || t.jidoka.stage === "merge");

export function summarize(tasks: Task[], boards: { id: string; name: string; maxParallel: number }[]): BoardSummary[] {
  return boards.map((b) => {
    const mine = tasks.filter((t) => t.board === b.id && t.status !== "done");
    const columns = new Map<string, { name: string; type: TrackerState; order: number; count: number }>();
    for (const t of mine) {
      if (!t.column) continue;
      const c = columns.get(t.column.name) ?? { ...t.column, count: 0 };
      columns.set(t.column.name, { ...c, order: Math.min(c.order, t.column.order), count: c.count + 1 });
    }
    const live = mine.filter((t) => t.jidoka?.stage != null);
    return {
      id: b.id,
      name: b.name,
      open: mine.length,
      columns: [...columns.values()].toSorted((x, y) => x.order - y.order).map(({ name, type, count }) => ({ name, type, count })),
      stages: Object.fromEntries(STAGES.map((s) => [s, live.filter((t) => t.jidoka!.stage === s && !t.jidoka!.marks.includes("queued")).length])) as Record<Stage, number>,
      inQueue: live.filter((t) => t.jidoka!.marks.includes("queued") && !t.jidoka!.marks.includes("paused")).length,
      places: { used: mine.filter(working).length, max: b.maxParallel },
      needs: mine.filter((t) => t.need !== null).length,
      delivered: mine.filter((t) => t.jidoka?.end === "delivered").length,
      without: mine.filter((t) => !t.jidoka || t.jidoka.end === "closed" || (t.jidoka.stage === null && t.jidoka.end === null)).length,
    };
  });
}

// The local day of a time: 2026-12-21.
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// The tickets each board finished on each of the last `days` days (today last), by the time the ticket last changed.
// ponytail: the tracker's last change stands for the day it was finished; a comment on a done ticket moves it. Ask the
// trackers for the completion time when that matters.
export function donePerDay(tasks: Task[], now: Date, days = 14): { day: string; counts: Record<string, number>; total: number }[] {
  const out = Array.from({ length: days }, (_, i) => ({ day: dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i))), counts: {} as Record<string, number>, total: 0 }));
  const at = new Map(out.map((d) => [d.day, d]));
  for (const t of tasks) {
    const d = t.status === "done" && t.board && t.updatedAt ? at.get(dayOf(t.updatedAt)) : undefined;
    if (!d) continue;
    d.counts[t.board!] = (d.counts[t.board!] ?? 0) + 1;
    d.total++;
  }
  return out;
}

export type BoardEvent = { at: Date; ticket: string; kind: "move" | "close" | "pause"; text: string };
const LINE = /^(\S+) applied board_(move|close|pause) (\S+)(?: (.*))?$/;

// What the scheduler did on the boards since the start of `now`'s day, newest first, from its log's text.
export function boardEvents(log: string, now: Date): BoardEvent[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return log
    .split("\n")
    .flatMap((line): BoardEvent[] => {
      const m = LINE.exec(line.trim());
      const at = m ? new Date(m[1].replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) : null;
      return m && at && at.getTime() >= start ? [{ at, ticket: m[3], kind: m[2] as BoardEvent["kind"], text: m[4] ?? "" }] : [];
    })
    .reverse();
}
