// The Costs page's numbers: what the transcripts of the period cost, by agent, space, skill, model, ticket and day.
// Reads the state files and the transcripts only; no terminal is read. `client`: only the usage of that account ("all":
// every account; null: nothing, as every usage row has an account).
import { basename } from "node:path";
import { matchesClient } from "./clients";
import { dayKey, period, periodDays } from "./period";
import { readStates, type State } from "./sources/states";
import { readUsage, type UsageRow } from "./sources/usage";
import { isTicket } from "./work-orders";

type Bucket = { key: string; cost: number; tokens: number };

// The name of each Herdr space: the basename of the most common repo of its state files, else the space id.
function spaceNames(files: State[]) {
  const repos = new Map<string, Map<string, number>>();
  for (const s of files) {
    if (!s.space) continue;
    const counts = repos.get(s.space) ?? new Map<string, number>();
    if (s.repo) counts.set(basename(s.repo), (counts.get(basename(s.repo)) ?? 0) + 1);
    repos.set(s.space, counts);
  }
  const names = new Map<string, string>();
  for (const [space, counts] of repos) names.set(space, [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? space);
  return (s: State | undefined) => (s?.space ? (names.get(s.space) ?? null) : null);
}

const tokensOf = (r: UsageRow) => r.input + r.output + r.cacheRead + r.cacheWrite5m + r.cacheWrite1h;

function buckets<T extends Bucket>(make: (key: string) => T) {
  const map = new Map<string, T>();
  return {
    add(key: string | null, r: UsageRow) {
      if (key === null) return null;
      const b = map.get(key) ?? make(key);
      b.cost += r.cost;
      b.tokens += tokensOf(r);
      map.set(key, b);
      return b;
    },
    list: () => [...map.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens),
  };
}

// How a usage row maps to a Herdr space: by its ticket's state file, else by its cwd (a state.md repo or worktree, or a
// folder inside one).
function spaces(files: State[]) {
  const states = files.filter(isTicket);
  const spaceOf = spaceNames(files);
  const byTicketState = new Map(states.map((s) => [s.ticket, s]));
  const byPath = new Map<string, string>();
  for (const s of states) {
    const name = spaceOf(s);
    for (const path of [s.repo, s.worktree]) if (path && name && !byPath.has(path)) byPath.set(path, name);
  }
  const cwdCache = new Map<string, string | null>();
  const cwdSpace = (cwd: string | null) => {
    if (!cwd) return null;
    if (!cwdCache.has(cwd)) {
      const hit = byPath.get(cwd) ?? [...byPath].filter(([path]) => cwd.startsWith(`${path}/`)).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
      cwdCache.set(cwd, hit ?? null);
    }
    return cwdCache.get(cwd)!;
  };
  const rowSpace = (r: UsageRow) => {
    const s = r.ticket ? byTicketState.get(r.ticket) : undefined;
    return s ? spaceOf(s) : cwdSpace(r.cwd);
  };
  return { byTicketState, rowSpace };
}

export type WeekAgent = { key: string; current: number; previous: number; currentTickets: number; previousTickets: number };

// Each agent's cost in the last 7 days and in the 7 days before them. `project`: only the rows of that space ("all":
// every row). `projects` lists the spaces with usage in the 14 days, whatever `project` is.
export async function getWeekly({ now = new Date(), client = "all", project = "all" }: { now?: Date; client?: string | null; project?: string }) {
  const p = period(14, now);
  const week = period(7, now).start;
  const [files, rows] = await Promise.all([readStates(), readUsage({ since: p.start })]);
  const { rowSpace } = spaces(files);
  const projects = new Set<string>();
  const agents = new Map<string, WeekAgent & { tickets: [Set<string>, Set<string>] }>();
  for (const r of rows) {
    if (!p.has(r.at) || !matchesClient(r.account, client)) continue;
    const name = rowSpace(r);
    if (name) projects.add(name);
    if (project !== "all" && name !== project) continue;
    const a = agents.get(r.agent) ?? { key: r.agent, current: 0, previous: 0, currentTickets: 0, previousTickets: 0, tickets: [new Set<string>(), new Set<string>()] };
    const now7 = r.at >= week;
    a[now7 ? "current" : "previous"] += r.cost;
    if (r.ticket) a.tickets[now7 ? 0 : 1].add(r.ticket);
    agents.set(r.agent, a);
  }
  return {
    projects: [...projects].sort(),
    agents: [...agents.values()]
      .map(({ tickets, ...a }) => ({ ...a, currentTickets: tickets[0].size, previousTickets: tickets[1].size }))
      .sort((a, b) => Math.max(b.current, b.previous) - Math.max(a.current, a.previous)),
  };
}

export async function getCosts({ days, now = new Date(), client = "all" }: { days: number; now?: Date; client?: string | null }) {
  const p = period(days, now);
  const [files, rows] = await Promise.all([readStates(), readUsage({ since: p.start })]);
  const { byTicketState, rowSpace } = spaces(files);

  const plain = (key: string): Bucket => ({ key, cost: 0, tokens: 0 });
  const total = plain("total");
  const byAgent = buckets(plain);
  const bySpace = buckets(plain);
  const bySkill = buckets(plain);
  const byModel = buckets(plain);
  const byTicket = buckets((key) => ({ ...plain(key), leadCost: 0, space: null as string | null, url: byTicketState.get(key)?.url ?? null }));
  const byDay = periodDays(days, now).map((date) => ({ date, cost: 0, tokens: 0 }));
  const dayIndex = new Map(byDay.map((d, i) => [d.date, i]));

  for (const r of rows) {
    if (!p.has(r.at) || !matchesClient(r.account, client)) continue;
    const name = rowSpace(r);
    total.cost += r.cost;
    total.tokens += tokensOf(r);
    byAgent.add(r.agent, r);
    bySpace.add(name ?? "", r);
    bySkill.add(r.skill, r);
    byModel.add(r.model, r);
    const t = byTicket.add(r.ticket, r);
    if (t) {
      t.space = name;
      if (r.agent === "lead") t.leadCost += r.cost;
    }
    const d = byDay[dayIndex.get(dayKey(r.at))!];
    d.cost += r.cost;
    d.tokens += tokensOf(r);
  }

  return {
    total: { cost: total.cost, tokens: total.tokens },
    byAgent: byAgent.list(),
    bySpace: bySpace.list(),
    bySkill: bySkill.list(),
    byModel: byModel.list(),
    byTicket: byTicket.list(),
    byDay,
  };
}
