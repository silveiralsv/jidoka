// The work orders, read from the state files. A parent (a project, an epic, a ticket with children) holds its
// children; a single ticket, v2 or v1 (no `kind`), stands alone. Reads only.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cache } from "react";
import { waitOf, type Wait } from "../runner/decide";
import { repoAccounts } from "./accounts";
import { boardClientOf, listBoards } from "./boards";
import { fiveHourUsedOf, readLimits, weekUsedOf } from "./usage-limits";
import { workflowsRoot } from "./paths";
import { readPlans } from "./sources/plans";
import { readStates, stateByTicket, type State } from "./sources/states";
import { STATUSES, statusOf, type Status } from "./status";

export type WorkOrder = {
  id: string; // the folder name under the workflows root: unique (two folders can hold one ticket)
  ticket: string; // the frontmatter ticket, what a row shows
  title: string | null;
  url: string | null;
  status: Status;
  rawStatus: string; // the first word of `status:`; "" for a parent without a state file
  kind: "project" | "ticket";
  repo: string | null;
  client: string | null; // the account its Lead runs on (state `account`), else the one a new Lead would get
  children: WorkOrder[];
  progress: { done: number; total: number } | null; // a project's children done of children total
  pr: string | null;
  updatedAt: Date | null;
  asks: number; // the open asks of its own state file (a child's asks are the child's); 0 for a v1 file
  waitsApproval: boolean; // its raw status is waiting_approval (a v1 file too)
  waits: Wait | null; // why a ready single or child waits, as the scheduler decides it (runner/decide.ts waitOf)
};

// A parent without a state file is as active as its most active child, in this order; done when every child is.
const ACTIVE: Status[] = ["blocked", "running", "pr_open", "planning", "planned", "todo"];

const progressOf = (children: WorkOrder[]) => ({ done: children.filter((c) => c.status === "done").length, total: children.length });

// An old coordinator asks file (frontmatter `type: cto`) stays in the workflows root, as every state file does (never
// migrated or deleted): it is not a work order, and not a ticket.
export const isTicket = (s: State) => s.type !== "cto";

// One read per server request: the layout and the page share it (`cache` is a no-op outside React server rendering).
export const listWorkOrders = cache(async (): Promise<WorkOrder[]> => {
  const [files, repoClient, boards, limits] = await Promise.all([readStates(), repoAccounts(), listBoards(), readLimits()]);
  // A started work order is on its state file's `account`; before that, on the account the scheduler would start its
  // Lead on (runner/main.ts realCtx), not the one that ran the repo most.
  const clientOf = boardClientOf(repoClient, boards, weekUsedOf(limits), {}, fiveHourUsedOf(limits));
  const states = files.filter(isTicket);
  // A child's `parent:` names the state whose folder it is, else the state of that ticket (stateByTicket); with
  // neither, a parent made from its children, whose id and ticket are the `parent:` value.
  const byFolder = new Map(states.map((s) => [s.folder, s]));
  const byTicket = stateByTicket(states);
  const byParent = Map.groupBy(states.filter((s) => s.parent), (s) => (byFolder.get(s.parent!) ?? byTicket.get(s.parent!))?.folder ?? s.parent!);

  const build = (s: State): WorkOrder => {
    const children = (byParent.get(s.folder) ?? []).map(build);
    const project = s.shape === "parent" || children.length > 0;
    return {
      id: s.folder,
      ticket: s.ticket,
      title: s.title,
      url: s.url,
      status: statusOf(s.status),
      rawStatus: s.status,
      kind: project ? "project" : "ticket",
      repo: s.repo,
      client: s.account ?? clientOf(s.repo),
      children,
      progress: project ? progressOf(children) : null,
      pr: s.pr,
      updatedAt: s.updatedAt,
      asks: s.asks.length,
      waitsApproval: s.status === "waiting_approval",
      waits: waitOf(s, byTicket),
    };
  };

  const synthesized = [...byParent.keys()]
    .filter((id) => !byFolder.has(id))
    .map((id): WorkOrder => {
      const children = byParent.get(id)!.map(build);
      const repos = new Set(children.map((c) => c.repo));
      const repo = repos.size === 1 ? [...repos][0] : null;
      const last = Math.max(0, ...children.map((c) => c.updatedAt?.getTime() ?? 0));
      return {
        id,
        ticket: id,
        title: id,
        url: null,
        status: ACTIVE.find((st) => children.some((c) => c.status === st)) ?? "done",
        rawStatus: "",
        kind: "project",
        repo,
        client: clientOf(repo),
        children,
        progress: progressOf(children),
        pr: null,
        updatedAt: last ? new Date(last) : null,
        asks: 0,
        waitsApproval: false,
        waits: null,
      };
    });

  return [...states.filter((s) => !s.parent).map(build), ...synthesized];
});

// `alarm`: a scheduler alarm on its ticket (lib/alarms.ts), set by listTasks when needOf gives nothing.
export type Need = { reason: "approve" } | { reason: "answer"; count: number } | { reason: "blocked" } | { reason: "alarm" };

// What one work order needs from the user, from its own state (a child's need is the child's), the first that holds: a
// plan to approve, its open asks, blocked. A parent without a state file (rawStatus "") is blocked only through a
// child: no need of its own. A row that only waits (`waits`) needs nobody.
export function needOf(w: WorkOrder): Need | null {
  if (w.waitsApproval) return { reason: "approve" };
  if (w.asks > 0) return { reason: "answer", count: w.asks };
  if (w.status === "blocked" && w.rawStatus !== "") return { reason: "blocked" };
  return null;
}

// How many work orders, top level and children, need the user. Each counts once.
export const needsYou = (list: WorkOrder[]): number => list.reduce((n, w) => n + Number(needOf(w) !== null) + needsYou(w.children), 0);
// A top-level row that needs the user, or has a child at any depth that does.
const needsYouIn = (w: WorkOrder): boolean => needOf(w) !== null || w.children.some(needsYouIn);

// What the user may do on a work order, from its state file. The work order page shows these buttons and
// lib/work-order-actions.ts refuses anything else. A v1 file (no `kind: work_order`) is read-only.
const v2 = (s: State) => s.kind === "work_order";
const isParent = (s: State) => v2(s) && s.shape === "parent";
// Approve, or ask for changes: a plan that waits for the user (a plan the user stopped waits again).
export const canApprove = (s: State) => v2(s) && s.status === "waiting_approval";
// Stop: an auto plan in its veto window, `planning` with a `veto window open` Log line. The line, else null.
export const vetoLine = (s: State) => (v2(s) && s.status === "planning" ? (s.log.findLast((l) => /\bveto window open\b/.test(l.text)) ?? null) : null);
// Resume: a parent on hold. Pause: a parent ready or running.
export const canResume = (s: State) => isParent(s) && s.status === "on_hold";
export const canPause = (s: State) => isParent(s) && (s.status === "ready" || s.status === "running");
// Who answers the asks of a work order in this raw status: its Planner while it plans, else its Lead.
export const askRole = (status: string): "planner" | "lead" => (["planning", "designing", "waiting_approval"].includes(status) ? "planner" : "lead");

export type Board = {
  counts: Record<Status | "all" | "needs_you", number>; // after the client filter, before the status filter; all: the seven statuses
  clients: { name: string | null; count: number }[]; // every row, before any filter
  groups: { client: string | null; rows: WorkOrder[] }[];
};

// The board order of the statuses in a group.
const ORDER: Status[] = ["blocked", "running", "pr_open", "planning", "planned", "todo", "done"];
// By name, null (no client) last.
const byClient = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b));
const newest = (w: WorkOrder) => w.updatedAt?.getTime() ?? -Infinity;

// The list of top-level work orders filtered by client (null: the ones without a client) and status ("needs_you": the
// rows that need the user, or have a child that does), grouped by client; in a group the rows that need the user
// first, then by status, then newest first.
export function boardOf(
  list: WorkOrder[],
  { status = "all", client = "all" }: { status?: Status | "all" | "needs_you"; client?: string | null } = {},
): Board {
  const clients = [...Map.groupBy(list, (w) => w.client)]
    .map(([name, rows]) => ({ name, count: rows.length }))
    .sort((a, b) => byClient(a.name, b.name));
  const mine = client === "all" ? list : list.filter((w) => w.client === client);
  const counts = { all: mine.length, needs_you: mine.filter(needsYouIn).length } as Board["counts"];
  for (const s of STATUSES) counts[s] = mine.filter((w) => w.status === s).length;
  const rows = status === "all" ? mine : mine.filter((w) => (status === "needs_you" ? needsYouIn(w) : w.status === status));
  const needFirst = (w: WorkOrder) => (needOf(w) ? 0 : 1);
  const groups = [...Map.groupBy(rows, (w) => w.client)]
    .sort(([a], [b]) => byClient(a, b))
    .map(([c, rs]) => ({
      client: c,
      rows: rs.toSorted((a, b) => needFirst(a) - needFirst(b) || ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || newest(b) - newest(a)),
    }));
  return { counts, clients, groups };
}

export type Doc = { path: string; markdown: string }; // markdown: the file without its frontmatter
// An open ask of the work order's own state: "<kind> · <text>" when its item starts with one word and ` · `, else the
// whole item is the text (kind null). The text keeps a trailing link; only the answer sent drops it.
export type OpenAsk = { id: string; kind: string | null; text: string; why: string | null; recommendation: string | null; after: string | null; at: Date | null };
export type WorkOrderDetail = {
  workOrder: WorkOrder;
  parent: { id: string; title: string | null } | null;
  goal: Doc | null;
  plan: Doc | null;
  paperUrl: string | null;
  asks: OpenAsk[]; // in file order; an item without id cannot be answered here and is left out
  score: { value: number; lines: string[] } | null; // the Planner's score and the bullets of "## Score"
  rawStatus: string; // "" for a parent without a state file
  paused: boolean; // a parent on hold: Retomar
  approvable: boolean; // Aprovar e executar, Pedir mudanças
  veto: { until: Date | null } | null; // an auto plan in its veto window: Parar
  pausable: boolean; // Pausar
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const PAPER = /https:\/\/app\.paper\.design\/[^\s)"'<>\]]+/;

const read = async (path: string) => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
};

// goal.md and plan.md of <workflows root>/<folder> (a file or a symlink into the vault); when that folder has neither,
// the vault folder whose plan.md has `ticket: <ticket>`. The Paper link: the goal's frontmatter `url:`, else design.md.
async function docsOf({ id, ticket }: WorkOrder) {
  const dir = join(workflowsRoot(), id);
  let paths = { goal: join(dir, "goal.md"), plan: join(dir, "plan.md") };
  let [goal, plan] = await Promise.all([read(paths.goal), read(paths.plan)]);
  if (goal === null && plan === null) {
    const hit = (await readPlans()).plans.find((p) => p.ticket === ticket);
    if (hit) {
      paths = { goal: hit.goalPath, plan: hit.path };
      [goal, plan] = await Promise.all([read(paths.goal), read(paths.plan)]);
    }
  }
  const doc = (path: string, text: string | null): Doc | null => (text === null ? null : { path, markdown: text.replace(FRONTMATTER, "") });
  const url = /^url:(.*)$/m.exec(FRONTMATTER.exec(goal ?? "")?.[1] ?? "")?.[1] ?? "";
  const paperUrl = PAPER.exec(url)?.[0] ?? PAPER.exec((await read(join(dir, "design.md"))) ?? "")?.[0] ?? null;
  return { goal: doc(paths.goal, goal), plan: doc(paths.plan, plan), paperUrl };
}

// A work order at any depth by its id (the folder name), with its documents; a child without its own goal and plan
// shows its parent's. null for an unknown id, and for an id that could leave the workflows root (nothing is read then).
export async function getWorkOrder(id: string): Promise<WorkOrderDetail | null> {
  if (!id || id === "." || id === ".." || /[/\\]/.test(id)) return null;
  type Hit = { workOrder: WorkOrder; parent: WorkOrder | null };
  const find = (list: WorkOrder[], parent: WorkOrder | null): Hit | null => {
    for (const w of list) {
      const hit = w.id === id ? { workOrder: w, parent } : find(w.children, w);
      if (hit) return hit;
    }
    return null;
  };
  const hit = find(await listWorkOrders(), null);
  if (!hit) return null;
  const { workOrder, parent } = hit;
  const [own, states] = await Promise.all([docsOf(workOrder), readStates()]);
  const docs = !own.goal && !own.plan && parent ? await docsOf(parent) : own;
  // A parent without a state file has none here.
  const s = states.find((x) => x.folder === workOrder.id && isTicket(x));
  const veto = s && vetoLine(s);
  return {
    workOrder,
    parent: parent && { id: parent.id, title: parent.title },
    ...docs,
    asks: (s?.asks ?? []).flatMap(({ id, text, why, recommendation, after, at }) => {
      if (!id) return [];
      const k = /^([\w-]+) · (.*)$/.exec(text);
      return [{ id, kind: k?.[1] ?? null, text: k?.[2] ?? text, why, recommendation, after, at }];
    }),
    score: s?.score != null ? { value: s.score, lines: s.scoreLines } : null,
    rawStatus: workOrder.rawStatus,
    paused: !!s && canResume(s),
    approvable: !!s && canApprove(s),
    veto: veto ? { until: parseUntil(veto.text) } : null,
    pausable: !!s && canPause(s),
  };
}

// "veto window open until 2026-12-01T18:00:00-0300" -> that time; null without one.
function parseUntil(text: string) {
  const d = new Date(/\buntil\s+(\S+)/.exec(text)?.[1] ?? "");
  return Number.isNaN(d.getTime()) ? null : d;
}
