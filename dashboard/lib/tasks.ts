// The user's tasks (RF1, RF2, RF12): every ticket assigned to the user in the trackers of each board (one source per
// board token), merged with the state file of its work order, and every live work order the trackers do not return.
// Each source is asked at most once a minute (RNF4); the state files are read on every call. Read-only: nothing here
// writes to a tracker (RNF3), and nothing returns a token's text (RNF2). The Tasks screen, the task page, the sidebar
// and planTask (lib/plan-task.ts) read it.
import type { Wait } from "../runner/decide";
import { readAlarms } from "./alarms";
import { boardOf, listBoards, scopeOf, type Board } from "./boards";
import { keptFor } from "./kept";
import { createLinear, LinearError, type LinearTask } from "./linear";
import { findPlan } from "./plan-match";
import { projectTicket } from "./plan-link";
import { boardToken, boardWorkspace, type Tracker } from "./secrets";
import { createShortcut, ShortcutError, type ShortcutTask } from "./shortcut";
import { readStates, stateByTicket, type State } from "./sources/states";
import { jidokaOf, stageOf, type Jidoka } from "./stage";
import { TASK_STATUSES, taskStatusOf, type TaskStatus, type TrackerState } from "./task-status";
import { getWorkOrder, isTicket, listWorkOrders, needOf, recordLabel, type Need, type PlanLabel, type WorkOrderDetail } from "./work-orders";

// The screens read work orders through tasks (plan T2): what they need of lib/work-orders.ts.
export { askRole, planLabelText, type Doc, type OpenAsk, type PlanLabel } from "./work-orders";

export type TaskDeps = {
  createLinear: (o: { token: string }) => { myTasks: (o?: { doneSince?: Date }) => Promise<LinearTask[]> };
  createShortcut: (o: { token: string }) => { myTasks: (o?: { doneSince?: Date }) => Promise<ShortcutTask[]> };
  now: () => number;
};
export type Source = { id: string /* "<tracker>:<workspace urlKey>" */; tracker: Tracker; workspace: string /* its name */; board: string; count: number };
export type TaskSecond =
  | { kind: "tracker"; state: string | null } // the tracker's state name
  | { kind: "work_order"; raw: string; pr: { number: number; url: string } | null; asks: number; score: number | null };
export type Task = {
  id: string; // the tracker's identifier, else the state file's ticket
  title: string;
  url: string | null;
  status: TaskStatus; // the type of its board's column; its own status only for a work order no tracker has
  // The column of its board, as the tracker names it; `order` places it among the board's columns. Null: no ticket.
  column: { name: string; type: TrackerState; order: number } | null;
  jidoka: Jidoka | null; // the stage and marks of its work order (lib/stage.ts); null without a work order
  source: string | null; // a Source id; null for a work order the trackers did not return
  board: string | null;
  account: string | null; // the account of its work order's repo
  parent: { id: string; title: string | null } | null; // the tracker ticket's parent ticket, project or epic
  planLabel: PlanLabel; // a tracker ticket with no work order: the open plan record of its parent, project or epic, else none
  paused: Date | null; // when the user paused its work order
  priority: number | null; // the tracker's, 1 the most urgent; null for none
  need: Need | null;
  waits: Wait | null;
  second: TaskSecond;
  updatedAt: Date | null;
  workOrder: string | null; // its state file's folder
  scope: string | null; // the team or project its repo is remembered for (boards.repos `<tracker>:<scope>`); null: no ticket
};
export type TaskFilter = { board?: string | "all"; statuses?: TaskStatus[]; sources?: string[]; needs?: boolean };
export type TaskList = { tasks: Task[]; sources: Source[]; errors: { board: string; source: string; kind: string }[]; syncedAt: Date | null };

const DEFAULTS: TaskDeps = { createLinear, createShortcut, now: Date.now };
const DONE_MS = 14 * 86_400_000; // a done task shows for 14 days (RF3)
const TRACKERS: Tracker[] = ["linear", "shortcut"];
const TYPE_ORDER: TrackerState[] = ["backlog", "todo", "started", "done"];

// A ticket of either tracker: Linear's carries its team and project, Shortcut's its epic.
type Ticket = {
  identifier: string;
  title: string;
  url: string;
  state: TrackerState;
  stateName: string | null;
  position?: number;
  parent: string | null;
  priority?: number | null;
  updatedAt: Date | null;
  team?: string;
  project?: string | null;
  epic?: string | null;
};
type Feed = Omit<Source, "count"> & { token: string };

const asked = keptFor<Ticket[]>(60_000);
const key = (id: string) => id.toUpperCase();
const time = (d: Date | null | undefined) => d?.getTime() ?? -Infinity;
const later = (a: Date | null | undefined, b: Date | null | undefined) => (time(a) >= time(b) ? (a ?? null) : (b ?? null));
const prOf = (url: string | null) => {
  const n = /\/pull\/(\d+)$/.exec(url ?? "")?.[1];
  return url && n ? { number: Number(n), url } : null;
};

// One source per board with a usable token and its workspace: boards in listBoards order, Linear before Shortcut.
async function feedsOf(boards: Board[]): Promise<Feed[]> {
  const feeds = await Promise.all(
    boards.flatMap((b) =>
      TRACKERS.map(async (tracker) => {
        const [token, ws] = await Promise.all([boardToken(b.id, tracker), boardWorkspace(b.id, tracker)]);
        return token && ws ? { id: `${tracker}:${ws.urlKey}`, tracker, workspace: ws.name, board: b.id, token } : null;
      }),
    ),
  );
  return feeds.filter((f) => f !== null);
}

// Every task of every board, filtered by board, status (any of), source (any of) and, with `needs`, what needs the user,
// all AND-ed; [], "all" and false are no filter. In status order, then the tasks that need the user, then newest first. A source that fails is one line in
// `errors` (its kind only) and its tickets are missing; the state files still give their tasks.
export async function listTasks(deps: Partial<TaskDeps> = {}, filter: TaskFilter = {}): Promise<TaskList> {
  const d = { ...DEFAULTS, ...deps };
  const boards = await listBoards();
  const now = d.now();
  const [feeds, files, list, alarms] = await Promise.all([feedsOf(boards), readStates(), listWorkOrders(), readAlarms(new Date(now))]);
  const alarmed = new Set(alarms.flatMap((a) => (a.ticket ? [key(a.ticket)] : [])));
  const doneSince = new Date(now - DONE_MS);

  const answers = await Promise.all(
    feeds.map((f) => {
      const client = f.tracker === "linear" ? d.createLinear({ token: f.token }) : d.createShortcut({ token: f.token });
      const entry = asked(`${f.board}\u0000${f.id}`, now, () => client.myTasks({ doneSince }));
      return entry.value.then(
        (tickets) => ({ feed: f, at: entry.at as number | null, tickets, kind: null }),
        (e) => ({ feed: f, at: null, tickets: [] as Ticket[], kind: e instanceof LinearError || e instanceof ShortcutError ? e.kind : "unavailable" }),
      );
    }),
  );

  // Each work order by its folder; the state of each ticket (two folders: the stateByTicket one), found by its ticket
  // or its folder, in any case. A plan record is never a row, even when a tracker returns its ticket.
  const orders = new Map(list.map((w) => [w.id, w]));
  const states = [...stateByTicket(files.filter(isTicket)).values()];
  const byTicket = new Map(states.map((s) => [key(s.ticket), s]));
  const byFolder = new Map(states.map((s) => [key(s.folder), s]));
  const stateOf = (id: string) => byTicket.get(key(id)) ?? byFolder.get(key(id));
  const ref = (id: string) => ({ id, title: stateOf(id)?.title ?? null });

  // A ticket seen through two boards' tokens is one row, on the first board.
  const rows: { ticket?: Ticket; feed?: Feed; state?: State }[] = [];
  const seen = new Set<string>();
  const used = new Set<State>();
  for (const { feed, tickets } of answers)
    for (const ticket of tickets) {
      if (seen.has(key(ticket.identifier))) continue;
      seen.add(key(ticket.identifier));
      const found = stateOf(ticket.identifier);
      if (found?.kind === "plan") continue;
      const state = found && !used.has(found) ? found : undefined;
      if (state) used.add(state);
      rows.push({ ticket, feed, state });
    }
  for (const state of states) if (!used.has(state) && state.kind !== "plan") rows.push({ state });

  // A cancelled task and a done one older than 14 days are hidden.
  const all = rows.flatMap(({ ticket, feed, state }): Task[] => {
    const status = taskStatusOf({ tracker: ticket?.state ?? null, raw: state ? state.status : null, name: ticket?.stateName });
    const updatedAt = later(ticket?.updatedAt, state?.updatedAt);
    if (!status || (status === "done" && time(updatedAt) < doneSince.getTime())) return [];
    const order = state && orders.get(state.folder);
    const account = order?.client ?? null;
    const id = ticket?.identifier ?? state!.ticket;
    const parent = ticket?.parent
      ? ref(ticket.parent)
      : ticket?.project
        ? { id: projectTicket(ticket.project), title: ticket.project }
        : ticket?.epic
          ? ref(ticket.epic)
          : null;
    const waits = order?.waits ?? null;
    // A done task needs nobody (AC7), and neither does an ended work order whose ticket is still open on the board.
    const need: Need | null = order && status !== "done" && !(state && stageOf(state.status).end) ? (needOf(order) ?? (alarmed.has(key(id)) || alarmed.has(key(order.ticket)) ? { reason: "alarm" } : null)) : null;
    const plan = !order && ticket ? findPlan({ parent: ticket.parent, project: ticket.project, epic: ticket.epic }, files) : null;
    return [
      {
        id,
        title: ticket?.title ?? state?.title ?? id,
        url: ticket?.url ?? state?.url ?? null,
        status,
        column: ticket?.stateName ? { name: ticket.stateName, type: ticket.state, order: TYPE_ORDER.indexOf(ticket.state) * 1e9 + (ticket.position ?? 0) } : null,
        jidoka: state ? jidokaOf({ raw: state.status, hasPr: !!state.pr, paused: !!order?.paused, needs: need !== null, withoutPlan: waits?.reason === "project_without_plan" }) : null,
        source: feed?.id ?? null,
        board: feed?.board ?? (account && boardOf(account, boards)?.id) ?? null,
        account,
        parent,
        planLabel: order?.planLabel ?? (plan ? recordLabel(plan) : { kind: "none" }),
        paused: order?.paused ?? null,
        priority: ticket?.priority ?? null,
        // A done task needs nobody (AC7); a scheduler alarm on its ticket, when nothing else, needs the user.
        need,
        waits,
        second: state
          ? { kind: "work_order", raw: state.status, pr: prOf(state.pr), asks: state.asks.length, score: state.score }
          : { kind: "tracker", state: ticket!.stateName },
        updatedAt,
        workOrder: state?.folder ?? null,
        scope: ticket ? scopeOf(ticket) : null,
      },
    ];
  });
  const rank = (t: Task) => TASK_STATUSES.indexOf(t.status);
  all.sort((a, b) => rank(a) - rank(b) || Number(b.need !== null) - Number(a.need !== null) || time(b.updatedAt) - time(a.updatedAt));

  const board = filter.board && filter.board !== "all" ? filter.board : null;
  const mine = board ? all.filter((t) => t.board === board) : all;
  const listed = answers.filter((a) => !board || a.feed.board === board);
  const tasks = mine.filter(
    (t) =>
      (!filter.statuses?.length || filter.statuses.includes(t.status)) &&
      (!filter.sources?.length || (t.source !== null && filter.sources.includes(t.source))) &&
      (!filter.needs || t.need !== null),
  );
  const times = listed.flatMap((a) => (a.at === null ? [] : [a.at]));
  return {
    tasks,
    sources: listed.map(({ feed: { id, tracker, workspace, board: b } }) => ({
      id,
      tracker,
      workspace,
      board: b,
      count: mine.filter((t) => t.source === id && t.board === b).length,
    })),
    errors: listed.flatMap((a) => (a.kind ? [{ board: a.feed.board, source: a.feed.id, kind: a.kind }] : [])),
    syncedAt: times.length ? new Date(Math.min(...times)) : null,
  };
}

// The six statuses in order, each with its tasks (in list order) and how many of them need the user.
export const groupTasks = (tasks: Task[]): { status: TaskStatus; tasks: Task[]; needs: number }[] =>
  TASK_STATUSES.map((status) => {
    const mine = tasks.filter((t) => t.status === status);
    return { status, tasks: mine, needs: mine.filter((t) => t.need !== null).length };
  });

// A task by its id, else by its work order's folder (an old /work-orders/<folder> link), in any case, as the unfiltered
// list has it, with its work order's detail (goal, plan, asks, score, the actions it allows); null for an unknown id.
export async function getTask(id: string, deps: Partial<TaskDeps> = {}): Promise<{ task: Task; detail: WorkOrderDetail | null } | null> {
  const { tasks } = await listTasks(deps);
  const task = tasks.find((t) => key(t.id) === key(id)) ?? tasks.find((t) => t.workOrder !== null && key(t.workOrder) === key(id));
  if (!task) return null;
  const detail = task.workOrder ? await getWorkOrder(task.workOrder) : null;
  return { task, detail };
}
