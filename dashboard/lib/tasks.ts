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
import { projectTicket } from "./plan-link";
import { boardToken, boardWorkspace, type Tracker } from "./secrets";
import { createShortcut, ShortcutError, type ShortcutTask } from "./shortcut";
import { readStates, stateByTicket, type State } from "./sources/states";
import { TASK_STATUSES, taskStatusOf, type TaskStatus, type TrackerState } from "./task-status";
import { canPause, canResume, getWorkOrder, isTicket, listWorkOrders, needOf, type Need, type WorkOrder, type WorkOrderDetail } from "./work-orders";

// The screens read work orders through tasks (plan T2): what they need of lib/work-orders.ts.
export { askRole, type Doc, type OpenAsk } from "./work-orders";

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
  status: TaskStatus;
  source: string | null; // a Source id; null for a work order the trackers did not return
  board: string | null;
  account: string | null; // the account of its work order's repo
  parent: { id: string; title: string | null } | null; // a parent ticket, project or epic; a row when a task of the list has its id and a `project`
  project: Project | null; // a parent work order: one row, its children under it (lib/task-view.ts nest)
  need: Need | null;
  waits: Wait | null;
  second: TaskSecond;
  updatedAt: Date | null;
  workOrder: string | null; // its state file's folder
  scope: string | null; // the team or project its repo is remembered for (boards.repos `<tracker>:<scope>`); null: no ticket
};
// A project's children, each once: the ones of the work order tree and the listed tickets under it (a ticket of the
// tracker's project with no work order yet). Done, active (running, blocked, in review) and waiting (the rest); whether
// the owner can resume or pause it.
export type Project = { total: number; done: number; active: number; waiting: number; paused: boolean; pausable: boolean };
export type TaskFilter = { board?: string | "all"; statuses?: TaskStatus[]; sources?: string[]; needs?: boolean };
export type TaskList = { tasks: Task[]; sources: Source[]; errors: { board: string; source: string; kind: string }[]; syncedAt: Date | null };

const DEFAULTS: TaskDeps = { createLinear, createShortcut, now: Date.now };
const DONE_MS = 14 * 86_400_000; // a done task shows for 14 days (RF3)
const TRACKERS: Tracker[] = ["linear", "shortcut"];

// A ticket of either tracker: Linear's carries its team and project, Shortcut's its epic.
type Ticket = {
  identifier: string;
  title: string;
  url: string;
  state: TrackerState;
  stateName: string | null;
  parent: string | null;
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
  const [feeds, files, tree, alarms] = await Promise.all([feedsOf(boards), readStates(), listWorkOrders(), readAlarms(new Date(now))]);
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

  // Each work order with the one it is a child of; the state of each ticket (two folders: the stateByTicket one),
  // found by its ticket or its folder, in any case.
  const orders = new Map<string, { w: WorkOrder; parent: WorkOrder | null }>();
  const walk = (list: WorkOrder[], parent: WorkOrder | null) => list.forEach((w) => (orders.set(w.id, { w, parent }), walk(w.children, w)));
  walk(tree, null);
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
      const state = found && !used.has(found) ? found : undefined;
      if (state) used.add(state);
      rows.push({ ticket, feed, state });
    }
  for (const state of states) if (!used.has(state)) rows.push({ state });

  // A parent work order is one row, a project: it owns the plan and the finish line, and its children are the work
  // under it. A project whose plan is approved (it runs, or it is paused) is in progress: Planning is a plan in the
  // making. A cancelled task and a done one older than 14 days are hidden.
  const treeKids = new Map<string, Map<string, 0 | 1 | 2>>(); // each project's children of the work order tree: done, active, waiting
  const all = rows.flatMap(({ ticket, feed, state }): Task[] => {
    const isProject = state?.shape === "parent";
    const own = taskStatusOf({ tracker: ticket?.state ?? null, raw: state ? state.status : null, name: ticket?.stateName });
    const status = isProject && own === "planning" && (canResume(state) || canPause(state)) ? "in_progress" : own;
    const updatedAt = later(ticket?.updatedAt, state?.updatedAt);
    if (!status || (status === "done" && time(updatedAt) < doneSince.getTime())) return [];
    const order = state && orders.get(state.folder);
    const account = order?.w.client ?? null;
    const id = ticket?.identifier ?? state!.ticket;
    if (isProject) treeKids.set(key(id), new Map((order?.w.children ?? []).map((c) => [key(c.ticket), c.status === "done" ? 0 : ["running", "blocked", "pr_open"].includes(c.status) ? 1 : 2])));
    const parent = order?.parent
      ? ref(order.parent.ticket)
      : ticket?.parent
        ? ref(ticket.parent)
        : ticket?.project
          ? { id: projectTicket(ticket.project), title: ticket.project }
          : ticket?.epic
            ? ref(ticket.epic)
            : null;
    return [
      {
        id,
        title: ticket?.title ?? state?.title ?? id,
        url: ticket?.url ?? state?.url ?? null,
        status,
        source: feed?.id ?? null,
        board: feed?.board ?? (account && boardOf(account, boards)?.id) ?? null,
        account,
        parent,
        project: isProject ? { total: 0, done: 0, active: 0, waiting: 0, paused: canResume(state), pausable: canPause(state) } : null, // counted below
        // A done task needs nobody (AC7); a scheduler alarm on its ticket, when nothing else, needs the user.
        need: order && status !== "done" ? (needOf(order.w) ?? (alarmed.has(key(id)) || alarmed.has(key(order.w.ticket)) ? { reason: "alarm" } : null)) : null,
        waits: order?.w.waits ?? null,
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

  // A project has no ticket of a tracker, as a rule: it takes the source, board and account of its first child.
  const kidsOf = Map.groupBy(
    all.filter((t) => t.parent && !t.project),
    (t) => key(t.parent!.id),
  );
  for (const p of all) {
    if (!p.project) continue;
    const listed = kidsOf.get(key(p.id)) ?? [];
    const first = listed[0];
    if (first) Object.assign(p, { source: p.source ?? first.source, board: p.board ?? first.board, account: p.account ?? first.account });
    const kinds = treeKids.get(key(p.id)) ?? new Map<string, 0 | 1 | 2>();
    for (const k of listed) kinds.set(key(k.id), k.status === "done" ? 0 : k.status === "in_progress" || k.status === "in_review" ? 1 : 2);
    const n = (kind: number) => [...kinds.values()].filter((x) => x === kind).length;
    Object.assign(p.project, { total: kinds.size, done: n(0), active: n(1), waiting: n(2) });
  }

  const board = filter.board && filter.board !== "all" ? filter.board : null;
  const mine = board ? all.filter((t) => t.board === board) : all;
  // A child follows its project through the status and source filters (the project is the row); `needs` keeps a
  // project that needs the user or has a child that does, and of its children only those that do.
  const projects = new Map(mine.filter((t) => t.project).map((t) => [key(t.id), t]));
  const passes = (t: Task) =>
    (!filter.statuses?.length || filter.statuses.includes(t.status)) && (!filter.sources?.length || (t.source !== null && filter.sources.includes(t.source)));
  const listed = answers.filter((a) => !board || a.feed.board === board);
  const tasks = mine.filter((t) => {
    const project = t.parent && !t.project ? projects.get(key(t.parent.id)) : undefined;
    if (project) return passes(project) && (!filter.needs || t.need !== null);
    return passes(t) && (!filter.needs || t.need !== null || (t.project !== null && (kidsOf.get(key(t.id)) ?? []).some((k) => k.need !== null)));
  });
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
// list has it, with its work order's detail (goal, plan, asks, score, the actions it allows) and its parent work
// order's (a project paused or running: the task page resumes or pauses it); null for an unknown id.
export async function getTask(
  id: string,
  deps: Partial<TaskDeps> = {},
): Promise<{ task: Task; detail: WorkOrderDetail | null; parent: WorkOrderDetail | null } | null> {
  const { tasks } = await listTasks(deps);
  const task = tasks.find((t) => key(t.id) === key(id)) ?? tasks.find((t) => t.workOrder !== null && key(t.workOrder) === key(id));
  if (!task) return null;
  const detail = task.workOrder ? await getWorkOrder(task.workOrder) : null;
  return { task, detail, parent: detail?.parent ? await getWorkOrder(detail.parent.id) : null };
}
