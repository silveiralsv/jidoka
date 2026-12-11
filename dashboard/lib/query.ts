// The query every page shares: ?days=14|30|90 and the client filter ?client=<account> (?client=none: no client) of
// Chats, Costs and Notificações; the old Work orders filter ?status=<status> (or needs_you), read for the redirect of
// an old link; the Tasks filters ?status=<task statuses>, ?source=<source ids>, ?board=<board id> (AC6) and ?needs=1
// (AC7, "Só o que precisa de você"), each list comma-separated.
import { STATUSES, type Status } from "./status";
import { TASK_STATUSES, type TaskStatus } from "./task-status";

export const PERIODS = [14, 30, 90] as const;

export type SearchParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function readQuery(sp: SearchParams) {
  const days = Number(one(sp.days));
  const status = one(sp.status);
  const client = one(sp.client);
  const statuses = status.split(",");
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : 14,
    status: (STATUSES as readonly string[]).includes(status) || status === "needs_you" ? (status as Status | "needs_you") : ("all" as const),
    client: client === "none" ? null : client || "all", // "all", null (none) or an account
    statuses: TASK_STATUSES.filter((s) => statuses.includes(s)), // [] is every status
    sources: [...new Set(one(sp.source).split(",").filter(Boolean))], // [] is every source
    board: one(sp.board) || "all",
    needs: one(sp.needs) === "1",
    q: one(sp.q),
    get: (key: string) => one(sp[key]),
  };
}

export type Tab = "goal" | "plan" | "tickets" | "chat";

// The ?tab of the work order page: goal, plan and chat always, tickets for a project; anything else is plan when there
// is a plan or no goal, else goal.
export function readTab(value: string, { project, hasPlan, hasGoal }: { project: boolean; hasPlan: boolean; hasGoal: boolean }): Tab {
  if (value === "goal" || value === "plan" || value === "chat" || (value === "tickets" && project)) return value;
  return hasPlan || !hasGoal ? "plan" : "goal";
}

export type LinkQuery = { days: number; client?: string | null; statuses?: TaskStatus[]; sources?: string[]; board?: string; needs?: boolean };

// `path` with the shared query (days, client, board), the Tasks filters (statuses, sources, needs) on a /tasks link
// only (the list and a task page), and `extra`; defaults and empty values are left out. An extra client "all" removes
// the query's client.
export function href(
  path: string,
  query: LinkQuery,
  extra: Record<string, string | number | null | undefined> = {},
) {
  const p = new URLSearchParams();
  if (query.days !== 14) p.set("days", String(query.days));
  if (query.client !== undefined && query.client !== "all") p.set("client", query.client ?? "none");
  if (under(path, "/tasks")) {
    const statuses = TASK_STATUSES.filter((s) => query.statuses?.includes(s));
    if (statuses.length) p.set("status", statuses.join(","));
    if (query.sources?.length) p.set("source", query.sources.join(","));
    if (query.needs) p.set("needs", "1");
  }
  if (query.board && query.board !== "all") p.set("board", query.board);
  for (const [k, v] of Object.entries(extra))
    if (k === "client" && v === "all") p.delete(k);
    else if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

// The page of a task, by its id (a work order's folder opens its task too).
export const taskHref = (id: string) => `/tasks/${encodeURIComponent(id)}`;

// Where an old link goes: `/` and /work-orders (id null) to /tasks, /work-orders/<id> to /tasks/<id>, with every query
// key kept (the first of a list; empty ones dropped). The old Work orders tab `status=needs_you` is `needs=1`.
export function tasksRedirect(id: string | null, sp: SearchParams): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const value = one(v);
    if (k === "status" && value === "needs_you") p.set("needs", "1");
    else if (value) p.set(k, value);
  }
  const path = id === null ? "/tasks" : taskHref(id);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

const LISTS = ["/work-orders", "/chats", "/notifications", "/costs"];
const under = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

// Where a board of the sidebar ("all" or a board id) goes from `pathname`: /tasks (or a task page) to /tasks with its
// statuses and needs (a source belongs to a board: the sources go); a list of Chats, Notificações or Costs (or a chat
// page) to that list; Settings to the board's tab; any other page to /tasks. `days` stays.
export function boardHref(pathname: string, query: LinkQuery, board: string) {
  if (under(pathname, "/settings")) return board === "all" ? "/settings" : `/settings?board=${encodeURIComponent(board)}`;
  const list = ["/chats", "/notifications", "/costs"].find((l) => under(pathname, l));
  if (list) return href(list, { days: query.days, board });
  const tasks = under(pathname, "/tasks");
  return href("/tasks", { days: query.days, board, ...(tasks ? { statuses: query.statuses, needs: query.needs } : {}) });
}

// Where a pick of `client` goes from `pathname`: a list page stays (its status on /work-orders only), a detail page goes
// to its list, Settings opens the account's tab, any other page goes to Work orders.
export function clientHref(pathname: string, query: { days: number; status?: Status | "all" | "needs_you"; client?: string | null }, client: string | null) {
  if (under(pathname, "/settings")) return client === null || client === "all" ? "/settings" : `/settings?account=${encodeURIComponent(client)}`;
  const list = LISTS.find((l) => under(pathname, l)) ?? "/work-orders";
  const status = pathname === "/work-orders" && query.status !== "all" ? query.status : null;
  return href(list, query, { status, client: client ?? "none" });
}
