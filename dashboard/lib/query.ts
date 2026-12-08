// The query every page shares: ?days=14|30|90 and the client filter ?client=<account> (?client=none: no client) of
// every list; the Work orders filter ?status=<status> (or needs_you); the Tasks filters ?status=<task statuses>,
// ?source=<source ids> and ?board=<board id> (AC6), each list comma-separated.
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

// `path` with the shared query (days, client, board), the Tasks filters (statuses, sources) on a /tasks link only, and
// `extra`; defaults and empty values are left out. An extra client "all" removes the query's client. The Tasks filters
// share `status` with the Work orders filter: a link of an old page never carries them.
export function href(
  path: string,
  query: { days: number; client?: string | null; statuses?: TaskStatus[]; sources?: string[]; board?: string },
  extra: Record<string, string | number | null | undefined> = {},
) {
  const p = new URLSearchParams();
  if (query.days !== 14) p.set("days", String(query.days));
  if (query.client !== undefined && query.client !== "all") p.set("client", query.client ?? "none");
  if (under(path, "/tasks")) {
    const statuses = TASK_STATUSES.filter((s) => query.statuses?.includes(s));
    if (statuses.length) p.set("status", statuses.join(","));
    if (query.sources?.length) p.set("source", query.sources.join(","));
  }
  if (query.board && query.board !== "all") p.set("board", query.board);
  for (const [k, v] of Object.entries(extra))
    if (k === "client" && v === "all") p.delete(k);
    else if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

// The page of a work order, by its id (the folder name).
export const workOrderHref = (id: string) => `/work-orders/${encodeURIComponent(id)}`;

const LISTS = ["/work-orders", "/chats", "/notifications", "/costs"];
const under = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

// Where a pick of `client` goes from `pathname`: a list page stays (its status on /work-orders only), a detail page goes
// to its list, Settings opens the account's tab, any other page goes to Work orders.
export function clientHref(pathname: string, query: { days: number; status?: Status | "all" | "needs_you"; client?: string | null }, client: string | null) {
  if (under(pathname, "/settings")) return client === null || client === "all" ? "/settings" : `/settings?account=${encodeURIComponent(client)}`;
  const list = LISTS.find((l) => under(pathname, l)) ?? "/work-orders";
  const status = pathname === "/work-orders" && query.status !== "all" ? query.status : null;
  return href(list, query, { status, client: client ?? "none" });
}
