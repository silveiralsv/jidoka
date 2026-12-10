// The Log screen's data: what the line did, newest first. Two sources, read as they are: the `## Log` of every state
// file (what a Planner or a Lead wrote) and the scheduler's own log, <workflows>/.runner/runner.log (what it applied,
// and its errors). No model, no tracker.
import { open } from "node:fs/promises";
import { join } from "node:path";
import { boardOf, listBoards } from "./boards";
import { workflowsRoot } from "./paths";
import { period } from "./period";
import { readStates, type State } from "./sources/states";
import { parseTime } from "./state-parse";
import { listWorkOrders, type WorkOrder } from "./work-orders";

export const LOG_KINDS = ["all", "tasks", "scheduler", "you", "alerts"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export type LogRow = {
  at: Date;
  text: string;
  source: "task" | "scheduler";
  ticket: string | null; // a scheduler line: the ticket it names, when a state file has it
  folder: string | null; // the ticket's state folder (its task page)
  title: string | null;
  board: string | null; // the name of the ticket's board; null for a line of no ticket, or a ticket in no board
  type: LogType | null; // its badge; null for a line whose first word says nothing
  alert: boolean; // a red row: type blocked or error
};

// The badge of a line, from its first word ("round-2 tests accepted" counts as "tests"). A scheduler line is `error`
// or `scheduler`.
export type LogType = "question" | "answer" | "planning" | "running" | "verify" | "pr" | "done" | "blocked" | "error" | "scheduler";
const WORDS: Record<Exclude<LogType, "error" | "scheduler">, string> = {
  question: "needs_you plan_ready design_ready waiting_approval",
  answer: "answered approved auto-approved resumed",
  planning: "queued planning designing plan design",
  running: "implementing implementation tests testing lead diff",
  verify: "verifying verified verify re-verify reproduce verification verifier",
  pr: "pr_open pr review ci coderabbit pushed publishing trunk",
  done: "merged done closed",
  blocked: "blocked paused failed on_hold held",
};
const TYPE_OF = new Map(Object.entries(WORDS).flatMap(([type, words]) => words.split(" ").map((w) => [w, type as LogType])));
export function logType(text: string): LogType | null {
  const word = /^[a-z_-]+/i.exec(text.replace(/^round[- ]?\d+:?\s+/i, ""))?.[0].toLowerCase() ?? "";
  return TYPE_OF.get(word) ?? null;
}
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

export function logRows({ states, runner, days, now, q = "", kind = "all", boards = new Map() }: { states: State[]; runner: string; days: number; now: Date; q?: string; kind?: LogKind; boards?: Map<string, string> /* state folder -> board name */ }): LogRow[] {
  const p = period(days, now);
  const byTicket = new Map(states.map((s) => [s.ticket.toLowerCase(), s]));
  const rows: LogRow[] = states.flatMap((s) =>
    s.log.flatMap((l) => {
      if (!l.at) return [];
      const type = logType(l.text);
      return [{ at: l.at, text: l.text, source: "task" as const, ticket: s.ticket, folder: s.folder, title: s.title, board: boards.get(s.folder) ?? null, type, alert: type === "blocked" }];
    }),
  );
  // "you": a ticket with an open ask is one thing to do, so only its latest question line.
  const open = new Set(
    states.flatMap((s) => {
      const last = rows.filter((r) => r.folder === s.folder && r.type === "question").reduce<LogRow | null>((a, b) => (a && a.at > b.at ? a : b), null);
      return s.asks?.length && last ? [last] : [];
    }),
  );
  for (const line of runner.split("\n")) {
    const space = line.indexOf(" ");
    const at = parseTime(line.slice(0, space));
    if (space < 0 || !at) continue; // a cut first line of the tail, or a stack trace
    const text = line.slice(space + 1).trim();
    const error = text.startsWith("error");
    const state = text.split(/[\s:]+/).map((w) => byTicket.get(w.toLowerCase())).find(Boolean) ?? null;
    rows.push({ at, text, source: "scheduler", ticket: state?.ticket ?? null, folder: state?.folder ?? null, title: state?.title ?? null, board: (state && boards.get(state.folder)) ?? null, type: error ? "error" : "scheduler", alert: error });
  }
  const needle = q.trim().toLowerCase();
  return rows
    .filter((r) => p.has(r.at))
    .filter((r) => kind === "all" || (kind === "you" ? open.has(r) : kind === "alerts" ? r.alert : kind === "tasks" ? r.source === "task" : r.source === "scheduler"))
    .filter((r) => !needle || `${r.text} ${r.ticket ?? ""} ${r.title ?? ""} ${r.board ?? ""}`.toLowerCase().includes(needle))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

export async function getLog(query: { days: number; now: Date; q?: string; kind?: LogKind }): Promise<LogRow[]> {
  const [states, runner, tree, all] = await Promise.all([readStates(), readRunnerLog(), listWorkOrders(), listBoards()]);
  // A work order is on the board of its repo's account; a child with no repo, on its parent's.
  const boards = new Map<string, string>();
  const walk = (list: WorkOrder[], parent?: string) =>
    list.forEach((w) => {
      const name = (w.client && boardOf(w.client, all)?.name) || parent;
      if (name) boards.set(w.id, name);
      walk(w.children, name);
    });
  walk(tree);
  return logRows({ states, runner, boards, ...query });
}
