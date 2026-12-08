// The query every page shares: ?cto=<name>|all&days=14|30|90, and the Work orders filter ?status=<status>&client=<name>
// (?client=none: the work orders without a client).
import { STATUSES, type Status } from "./status";

export const PERIODS = [14, 30, 90] as const;

export type SearchParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function readQuery(sp: SearchParams) {
  const days = Number(one(sp.days));
  const status = one(sp.status);
  const client = one(sp.client);
  return {
    cto: one(sp.cto) || "all",
    days: (PERIODS as readonly number[]).includes(days) ? days : 14,
    status: (STATUSES as readonly string[]).includes(status) ? (status as Status) : ("all" as const),
    client: client === "none" ? null : client || "all", // "all", null (none) or an account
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

// `path` with the shared query (cto, days) and `extra`; defaults and empty values are left out.
export function href(path: string, query: { cto: string; days: number }, extra: Record<string, string | number | null | undefined> = {}) {
  const p = new URLSearchParams();
  if (query.cto !== "all") p.set("cto", query.cto);
  if (query.days !== 14) p.set("days", String(query.days));
  for (const [k, v] of Object.entries(extra)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

// The page as it is (`path` with every param of `sp`) with ?ask=<ref>: it opens the ask panel over the page.
// `key` "score": ?score=<ticket> opens the score panel of a work order.
export function askHref(path: string, sp: SearchParams, ref: string, key = "ask") {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const one of [v ?? []].flat()) p.append(k, one);
  p.set(key, ref);
  return `${path}?${p}`;
}
