// The work orders, read from the state files. A parent (a project, an epic, a ticket with children) holds its
// children; a single ticket, v2 or v1 (no `kind`), stands alone. A CTO asks file is not a work order. Reads only.
import { repoAccounts } from "./accounts";
import { readStates, type State } from "./sources/states";
import { statusOf, type Status } from "./status";

export type WorkOrder = {
  id: string;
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

export async function listWorkOrders(): Promise<WorkOrder[]> {
  const [files, clientOf] = await Promise.all([readStates(), repoAccounts()]);
  const states = files.filter((s) => s.type !== "cto");
  const byParent = Map.groupBy(states.filter((s) => s.parent), (s) => s.parent!);

  const build = (s: State): WorkOrder => {
    const children = (byParent.get(s.ticket) ?? []).map(build);
    const project = s.shape === "parent" || children.length > 0;
    return {
      id: s.ticket,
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

  const ids = new Set(states.map((s) => s.ticket));
  const synthesized = [...byParent.keys()]
    .filter((id) => !ids.has(id))
    .map((id): WorkOrder => {
      const children = byParent.get(id)!.map(build);
      const repos = new Set(children.map((c) => c.repo));
      const repo = repos.size === 1 ? [...repos][0] : null;
      const last = Math.max(0, ...children.map((c) => c.updatedAt?.getTime() ?? 0));
      return {
        id,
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
}
