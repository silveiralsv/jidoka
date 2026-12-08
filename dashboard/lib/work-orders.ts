// The work orders, read from the state files. A parent (a project, an epic, a ticket with children) holds its
// children; a single ticket, v2 or v1 (no `kind`), stands alone. A CTO asks file is not a work order. Reads only.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cache } from "react";
import { repoAccounts } from "./accounts";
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
  client: string | null; // the account of its repo
  children: WorkOrder[];
  progress: { done: number; total: number } | null; // a project's children done of children total
  pr: string | null;
  updatedAt: Date | null;
};

// A parent without a state file is as active as its most active child, in this order; done when every child is.
const ACTIVE: Status[] = ["blocked", "running", "pr_open", "planned", "todo"];

const progressOf = (children: WorkOrder[]) => ({ done: children.filter((c) => c.status === "done").length, total: children.length });

// One read per server request: the layout and the page share it (`cache` is a no-op outside React server rendering).
export const listWorkOrders = cache(async (): Promise<WorkOrder[]> => {
  const [files, clientOf] = await Promise.all([readStates(), repoAccounts()]);
  const states = files.filter((s) => s.type !== "cto");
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
      client: clientOf(s.repo),
      children,
      progress: project ? progressOf(children) : null,
      pr: s.pr,
      updatedAt: s.updatedAt,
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
      };
    });

  return [...states.filter((s) => !s.parent).map(build), ...synthesized];
});

export type Board = {
  counts: Record<Status | "all", number>; // after the client filter, before the status filter
  clients: { name: string | null; count: number }[]; // every row, before any filter
  groups: { client: string | null; rows: WorkOrder[] }[];
};

// The board order of the statuses in a group.
const ORDER: Status[] = ["blocked", "running", "pr_open", "planned", "todo", "done"];
// By name, null (no client) last.
const byClient = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b));
const newest = (w: WorkOrder) => w.updatedAt?.getTime() ?? -Infinity;

// The list of top-level work orders filtered by client (null: the ones without a client) and status, grouped by
// client; in a group by status, then newest first.
export function boardOf(list: WorkOrder[], { status = "all", client = "all" }: { status?: Status | "all"; client?: string | null } = {}): Board {
  const clients = [...Map.groupBy(list, (w) => w.client)]
    .map(([name, rows]) => ({ name, count: rows.length }))
    .sort((a, b) => byClient(a.name, b.name));
  const mine = client === "all" ? list : list.filter((w) => w.client === client);
  const counts = { all: mine.length } as Board["counts"];
  for (const s of STATUSES) counts[s] = mine.filter((w) => w.status === s).length;
  const rows = status === "all" ? mine : mine.filter((w) => w.status === status);
  const groups = [...Map.groupBy(rows, (w) => w.client)]
    .sort(([a], [b]) => byClient(a, b))
    .map(([c, rs]) => ({ client: c, rows: rs.toSorted((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || newest(b) - newest(a)) }));
  return { counts, clients, groups };
}

export type Doc = { path: string; markdown: string }; // markdown: the file without its frontmatter
export type WorkOrderDetail = {
  workOrder: WorkOrder;
  parent: { id: string; title: string | null } | null;
  goal: Doc | null;
  plan: Doc | null;
  paperUrl: string | null;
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
  const own = await docsOf(workOrder);
  const docs = !own.goal && !own.plan && parent ? await docsOf(parent) : own;
  return { workOrder, parent: parent && { id: parent.id, title: parent.title }, ...docs };
}
