// The Log screen's data: what the line did, newest first. Two sources, read as they are: the `## Log` of every state
// file (what a Planner or a Lead wrote) and the scheduler's own log, <workflows>/.runner/runner.log (what it applied,
// and its errors). No model, no tracker.
import { open } from "node:fs/promises";
import { join } from "node:path";
import { workflowsRoot } from "./paths";
import { period } from "./period";
import { readStates, type State } from "./sources/states";
import { parseTime } from "./state-parse";

export const LOG_KINDS = ["all", "tasks", "scheduler", "alerts"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export type LogRow = {
  at: Date;
  text: string;
  source: "task" | "scheduler";
  ticket: string | null; // a scheduler line: the ticket it names, when a state file has it
  folder: string | null; // the ticket's state folder (its task page)
  title: string | null;
  alert: boolean; // an error of the scheduler; a line that starts with error, blocked, paused or fail
};

const ALERT = /^(error|blocked|paused|fail)/i;
const TAIL = 256 * 1024;

// The last 256 KB of the scheduler's log; "" when there is none.
// ponytail: a fixed tail, about 3000 lines. Read by period when the log of a busy week no longer fits.
export async function readRunnerLog(root = workflowsRoot()): Promise<string> {
  try {
    const file = await open(join(root, ".runner", "runner.log"), "r");
    try {
      const { size } = await file.stat();
      const length = Math.min(size, TAIL);
      const { buffer } = await file.read(Buffer.alloc(length), 0, length, size - length);
      return buffer.toString("utf8");
    } finally {
      await file.close();
    }
  } catch {
    return "";
  }
}

export function logRows({ states, runner, days, now, q = "", kind = "all" }: { states: State[]; runner: string; days: number; now: Date; q?: string; kind?: LogKind }): LogRow[] {
  const p = period(days, now);
  const byTicket = new Map(states.map((s) => [s.ticket.toLowerCase(), s]));
  const rows: LogRow[] = states.flatMap((s) =>
    s.log.flatMap((l) => (l.at ? [{ at: l.at, text: l.text, source: "task" as const, ticket: s.ticket, folder: s.folder, title: s.title, alert: ALERT.test(l.text) }] : [])),
  );
  for (const line of runner.split("\n")) {
    const space = line.indexOf(" ");
    const at = parseTime(line.slice(0, space));
    if (space < 0 || !at) continue; // a cut first line of the tail, or a stack trace
    const text = line.slice(space + 1).trim();
    const state = text.split(/[\s:]+/).map((w) => byTicket.get(w.toLowerCase())).find(Boolean) ?? null;
    rows.push({ at, text, source: "scheduler", ticket: state?.ticket ?? null, folder: state?.folder ?? null, title: state?.title ?? null, alert: ALERT.test(text) });
  }
  const needle = q.trim().toLowerCase();
  return rows
    .filter((r) => p.has(r.at))
    .filter((r) => kind === "all" || (kind === "alerts" ? r.alert : kind === "tasks" ? r.source === "task" : r.source === "scheduler"))
    .filter((r) => !needle || `${r.text} ${r.ticket ?? ""} ${r.title ?? ""}`.toLowerCase().includes(needle))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

export async function getLog(query: { days: number; now: Date; q?: string; kind?: LogKind }): Promise<LogRow[]> {
  const [states, runner] = await Promise.all([readStates(), readRunnerLog()]);
  return logRows({ states, runner, ...query });
}
