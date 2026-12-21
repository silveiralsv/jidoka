// The board step of a pass, model-free: the board always wins, and jidoka keeps the board's column in step with its
// work.
//
// The board wins (always on, read-only on the tracker):
// - a ticket the board finished (a done column) ends its work order as `done`; a ticket the board closed (canceled,
//   archived) or gave to another person ends it as `cancelled`. The scheduler's own rules then close its sessions.
//   "Gave to another person" needs the ticket to have been the user's while the work order lived (`board_mine: yes`,
//   written here the first time the task list shows it): a ticket planned from its link was never the user's.
// - a ticket jidoka had moved forward that a person moved back to a backlog or todo column pauses its work order.
//
// Jidoka moves the board (only for a board with `moveBoard`, lib/boards.ts): when a Lead starts, the ticket goes to the
// board's in-progress column; when the pull request opens, to its review column; when the work order is done with a
// pull request, to the column after review (lib/board-columns.ts). Forward only, and each step once per work order
// (`board_moved:` in the state file): a person who moves the ticket is never undone.
//
// Every action reads its ticket from the tracker right before it (never from the minute-old task list), and a tracker
// that does not answer changes nothing. A work order with no ticket in a tracker is left alone.
import { join } from "node:path";
import { isForward, STEPS, targetsOf, type Column, type ColumnType, type Step } from "../lib/board-columns";
import type { Board } from "../lib/boards";
import { stateByTicket, type State } from "../lib/sources/states";
import { stageOf } from "../lib/stage";
import { stamp, type StateChange } from "../lib/state-write";
import type { Task } from "../lib/tasks";
import { isTicket } from "../lib/work-orders";

export type Found = { ref: string; identifier: string; team: string; column: string; type: ColumnType; mine: boolean };
export type Tracker = { lookup: (ids: string[]) => Promise<Found[]>; columns: (team: string) => Promise<Column[]>; move: (ref: string, column: string) => Promise<void> };
export type BoardAction =
  | { type: "board_close"; ticket: string; status: "done" | "cancelled"; why: "done" | "canceled" | "reassigned"; column: string }
  | { type: "board_pause"; ticket: string; column: string }
  | { type: "board_move"; ticket: string; step: Step; from: string; to: string }
  | { type: "board_at"; ticket: string; step: Step; column: string }; // already there or further: only the step is recorded

export type BoardDeps = {
  workflows: string;
  now: Date;
  dryRun?: boolean;
  readStates: () => Promise<State[]>;
  listBoards: () => Promise<Board[]>;
  // The task list (lib/tasks.ts listTasks): which board a work order is on, and the column the board last showed.
  listTasks: () => Promise<{ tasks: Task[]; errors: { board: string }[] }>;
  // The tracker of a ticket on a board (`sc-<n>`: Shortcut, else Linear); null: the board has no token for it.
  tracker: (board: string, ticket: string) => Promise<Tracker | null>;
  updateState: (file: string, change: StateChange, now: Date) => Promise<void>;
  log?: (line: string) => void;
};

// A ticket that needed no action is not asked again for this long: a work order with no ticket, or one the task list
// cannot see, would cost a request on every pass.
const QUIET_MS = 15 * 60_000;
const quiet = new Map<string, number>();
export const forget = () => quiet.clear();

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0];

// The step a work order's status asks of the board; null: none (planning, queued, stopped, closed).
export function stepOf(s: State): Step | null {
  const j = stageOf(s.status, !!s.pr);
  if (j.end === "delivered") return s.pr ? "merged" : null;
  if (j.end || j.marks.length) return null;
  return j.stage === "execute" ? "start" : j.stage === "pr" || j.stage === "merge" ? "review" : null;
}

// Why a work order is looked at in this pass, from the state files and the task list alone; null: nothing to do.
function reasonToAsk(s: State, task: Task | undefined, board: Board): "gone" | "done" | "back" | "move" | null {
  const ended = stageOf(s.status).end !== null;
  const moved = s.boardMoved ?? [];
  if (!ended) {
    if (!task?.column) return "gone"; // the trackers did not return it: closed, given away, or no ticket at all
    if (task.column.type === "done") return "done";
    if (moved.length && !s.paused && (task.column.type === "backlog" || task.column.type === "todo") && stepOf(s)) return "back";
  }
  const step = stepOf(s);
  if (!step || !board.moveBoard || moved.includes(step)) return null;
  // A work order that ended before the board was turned on never moves its ticket.
  if (step === "merged" && !((s.updatedAt?.getTime() ?? 0) >= board.moveBoard.getTime())) return null;
  return "move";
}

// What to do with one work order, given its ticket as the tracker has it now. Pure.
export function actionFor(s: State, found: Found, columns: Column[] | null, board: Board): BoardAction | null {
  const ticket = s.ticket;
  const ended = stageOf(s.status).end !== null;
  if (!ended) {
    if (found.type === "done") return { type: "board_close", ticket, status: "done", why: "done", column: found.column };
    if (found.type === "canceled") return { type: "board_close", ticket, status: "cancelled", why: "canceled", column: found.column };
    if (!found.mine && s.boardMine) return { type: "board_close", ticket, status: "cancelled", why: "reassigned", column: found.column };
  }
  const step = stepOf(s);
  const moved = s.boardMoved ?? [];
  if (!ended && moved.length && !s.paused && step && (found.type === "backlog" || found.type === "todo")) return { type: "board_pause", ticket, column: found.column };
  if (!step || !columns || !board.moveBoard || moved.includes(step) || !found.mine) return null;
  const to = targetsOf(columns, board.columns?.[found.team])[step];
  if (!to) return null;
  return isForward(columns, found.column, to) ? { type: "board_move", ticket, step, from: found.column, to: to.name } : { type: "board_at", ticket, step, column: found.column };
}

// One pass. Returns the actions it took (in a dry run: would take) and one error line per ticket that failed
// (`<action> <ticket>: <reason>`), which the alarms read.
export async function boardPass(deps: BoardDeps): Promise<{ actions: BoardAction[]; errors: string[] }> {
  const [files, boards, list] = await Promise.all([deps.readStates(), deps.listBoards(), deps.listTasks()]);
  const failed = new Set(list.errors.map((e) => e.board)); // a tracker that did not answer: its board is left alone
  const byOrder = new Map(list.tasks.flatMap((t) => (t.workOrder ? [[t.workOrder, t] as const] : [])));
  const now = deps.now.getTime();
  const actions: BoardAction[] = [];
  const errors: string[] = [];

  // The work orders to ask the trackers about, per board.
  const ask = new Map<string, State[]>();
  for (const s of stateByTicket(files.filter((f) => isTicket(f) && f.kind !== "plan")).values()) {
    const task = byOrder.get(s.folder);
    // A done work order older than the task list's 14 days has no task: it is past every rule here.
    const board = boards.find((b) => b.id === task?.board);
    if (!board || failed.has(board.id)) continue;
    // The trackers return only the user's tickets: one of them is the user's now.
    if (task?.source && !s.boardMine && stageOf(s.status).end === null && !deps.dryRun)
      await deps.updateState(join(deps.workflows, s.folder, "state.md"), { fields: { board_mine: "yes" }, keepUpdated: true }, deps.now).catch((e) => errors.push(`board ${s.ticket}: ${firstLine(e)}`));
    if (!reasonToAsk(s, task, board)) continue;
    if (now - (quiet.get(s.ticket) ?? -Infinity) < QUIET_MS) continue;
    ask.set(board.id, [...(ask.get(board.id) ?? []), s]);
  }

  for (const [id, states] of ask) {
    const board = boards.find((b) => b.id === id)!;
    // One lookup per tracker of the board.
    const found = new Map<string, { at: Found; tracker: Tracker }>();
    const groups = Map.groupBy(states, (s) => (/^sc-\d+$/i.test(s.ticket) ? "shortcut" : "linear"));
    let down = false;
    for (const group of groups.values()) {
      try {
        const tracker = await deps.tracker(id, group[0].ticket);
        if (!tracker) continue;
        for (const at of await tracker.lookup(group.map((s) => s.ticket))) found.set(at.identifier.toUpperCase(), { at, tracker });
      } catch (e) {
        down = true;
        errors.push(`board ${id}: ${firstLine(e)}`);
      }
    }
    if (down) continue;

    const columns = new Map<string, Column[]>();
    for (const s of states) {
      const hit = found.get(s.ticket.toUpperCase());
      // No ticket in the tracker: a work order of its own. It is not asked again for a while.
      if (!hit) {
        quiet.set(s.ticket, now);
        continue;
      }
      const file = join(deps.workflows, s.folder, "state.md");
      let action: BoardAction | null = null;
      try {
        const wantsMove = !!stepOf(s) && !!board.moveBoard;
        if (wantsMove && !columns.has(hit.at.team)) columns.set(hit.at.team, await hit.tracker.columns(hit.at.team));
        action = actionFor(s, hit.at, columns.get(hit.at.team) ?? null, board);
        if (!action) {
          quiet.set(s.ticket, now);
          continue;
        }
        if (deps.dryRun) {
          actions.push(action);
          continue;
        }
        const taken = [...new Set([...(s.boardMoved ?? []), ...("step" in action ? STEPS.slice(0, STEPS.indexOf(action.step) + 1) : [])])].join(",");
        if (action.type === "board_close") {
          const why = action.why === "done" ? `the board moved the ticket to ${action.column}` : action.why === "canceled" ? `the board closed the ticket (${action.column})` : "the ticket is assigned to another person";
          await deps.updateState(file, { fields: { status: action.status }, log: `${action.status}: ${why}` }, deps.now);
        } else if (action.type === "board_pause") {
          await deps.updateState(file, { fields: { paused: stamp(deps.now) }, log: `paused: the board moved the ticket back to ${action.column}`, keepUpdated: true }, deps.now);
        } else if (action.type === "board_move") {
          const name = action.to;
          const to = columns.get(hit.at.team)!.find((c) => c.name === name)!;
          await hit.tracker.move(hit.at.ref, to.ref);
          await deps.updateState(file, { fields: { board_moved: taken }, log: `board: ${action.from} -> ${action.to}`, keepUpdated: true }, deps.now);
        } else {
          await deps.updateState(file, { fields: { board_moved: taken }, keepUpdated: true }, deps.now);
        }
        actions.push(action);
        deps.log?.(`applied ${action.type} ${s.ticket}${action.type === "board_move" ? ` ${action.from} -> ${action.to}` : action.type === "board_close" ? ` ${action.why}` : ""}`);
      } catch (e) {
        errors.push(`${action?.type ?? "board"} ${s.ticket}: ${firstLine(e)}`);
      }
    }
  }
  for (const e of errors) deps.log?.(`error ${e}`);
  return { actions, errors };
}
