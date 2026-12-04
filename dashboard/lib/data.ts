// The API module: the pages call only these functions. Each takes { cto, days, now } and returns
// objects ready for the screen. `cto` is a CTO name or "all".
import { basename } from "node:path";
import { extractConversation, forAsk } from "./conversation";
import { listPrs, type Pr } from "./sources/github";
import { listCtos, listTerminals, readScreen, type Cto } from "./sources/herdr";
import { readPlans } from "./sources/plans";
import { readStates, type State } from "./sources/states";
import { readUsage, type UsageRow } from "./sources/usage";
import { dayKey, period, periodDays } from "./period";

export type Query = { cto: string; days: number; now?: Date };
export type Bucket = { key: string; cost: number; tokens: number };

// waiting_approval: a work order's plan waits for your approval.
const WAITING = new Set(["plan_ready", "design_ready", "waiting_approval", "blocked"]);
// on_hold: the ticket waits for another person (a teammate, another team), not for you and not for a Lead.
export const IDLE = new Set(["", "done", "cancelled", "queued", "on_hold"]);

const obsidian = (path: string) => `obsidian://open?path=${encodeURIComponent(path)}`;

// The tickets, the CTO asks files, the live CTOs and the CTO name of each space: the live CTO's name,
// else the basename of the space's most common repo.
// A CTO asks file (frontmatter `type: cto`) names its space and has a Log, but it is not a ticket.
async function context() {
  const [files, herdr, terminals] = await Promise.all([readStates(), listCtos(), listTerminals()]);
  const states = files.filter((s) => s.type !== "cto");
  const asks = files.filter((s) => s.type === "cto");
  const live = new Map<string, Cto>(herdr.ctos.map((c) => [c.space, c]));
  const repos = new Map<string, Map<string, number>>();
  for (const s of files) {
    if (!s.space) continue;
    const counts = repos.get(s.space) ?? new Map<string, number>();
    if (s.repo) counts.set(basename(s.repo), (counts.get(basename(s.repo)) ?? 0) + 1);
    repos.set(s.space, counts);
  }
  const nameOf = new Map<string, string>();
  for (const [space, counts] of repos) {
    const common = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    nameOf.set(space, live.get(space)?.name ?? common ?? space);
  }
  const ctoOf = (s: State | undefined) => (s?.space ? (nameOf.get(s.space) ?? null) : null);
  const byTicket = new Map(states.map((s) => [s.ticket, s]));
  // The live terminals by name, with their session status (working, idle, done, blocked).
  const sessions = new Map(terminals.filter((t) => t.name).map((t) => [t.name!, t.status ?? null]));
  return { states, asks, herdr, live, nameOf, ctoOf, byTicket, sessions };
}

const inCto = (cto: string, name: string | null) => cto === "all" || name === cto;

// A CTO ask item by its ref: "<asks file ticket>:<id>" ("CTO-app-gama:a3"), or "<asks file ticket>:<index into the
// file's open items>" ("CTO-app-gama:0") for an item without id. An open item first (an id written twice: the first
// one), else an answered item with that id (`answered: true`). Null when none.
export async function findAsk(ref: string) {
  const m = /^(.+):(a\d+|\d+)$/.exec(ref);
  if (!m) return null;
  const file = (await readStates()).find((s) => s.type === "cto" && s.ticket === m[1]);
  if (!file) return null;
  const byId = m[2].startsWith("a");
  const open = byId ? file.asks.find((i) => i.id === m[2]) : file.asks[Number(m[2])];
  if (open) return { file, item: open, answered: false };
  const done = byId ? file.answered.find((i) => i.id === m[2]) : undefined;
  return done ? { file, item: done, answered: true } : null;
}

// The ref of an asks file's open item n: by its id, else by its position.
const refOf = (s: State, n: number) => `${s.ticket}:${s.asks[n].id ?? n}`;

// The Log lines of an asks file with an id: "needs_you a3: <text>" and "answered a3: <text>".
const LOG_ID = /^(needs_you|answered) (a\d+):\s*(.*)$/;
type Said = { at: Date | null; text: string };
// An asks file's ids in its Log: the first needs_you and the first answered line of each.
function logIds(s: State) {
  const ids = new Map<string, { needs?: Said; answered?: Said }>();
  for (const l of s.log) {
    const m = LOG_ID.exec(l.text);
    if (!m) continue;
    const e = ids.get(m[2]) ?? {};
    e[m[1] === "needs_you" ? "needs" : "answered"] ??= { at: l.at, text: m[3] };
    ids.set(m[2], e);
  }
  return ids;
}

// An ask item "<kind> · <what> · <where>"; with 2 parts there is no <where>.
export function splitAsk(item: string): { kind: string; text: string; where?: string } {
  const parts = item.split(" · ");
  if (parts.length === 1) return { kind: "", text: item };
  if (parts.length === 2) return { kind: parts[0], text: parts[1] };
  return { kind: parts[0], text: parts.slice(1, -1).join(" · "), where: parts.at(-1) };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// An answered ask whose item the CTO no longer keeps: an id whose needs_you and answered lines are both in the Log of
// its asks file. A needs_you line has no kind and no link: its whole text is the ask.
function logOnlyAsk(files: State[], ref: string) {
  const m = /^(.+):(a\d+)$/.exec(ref);
  const file = m ? files.find((s) => s.ticket === m[1]) : undefined;
  const said = m && file ? logIds(file).get(m[2]) : undefined;
  if (!m || !file || !said?.needs || !said.answered) return null;
  return { file, id: m[2], item: null, answered: true, kind: "", text: said.needs.text, where: undefined, at: said.needs.at, answer: said.answered };
}

// The ask panel: the ask (open, or answered with its answer), its why, its links (the <where> URL; the url, PR and
// parent project of the first ticket the text cites), the CTO's Herdr status, the talk on its screen (`hc read`) and
// the talk about it.
export async function getAsk({ ref }: { ref: string }) {
  const [found, ctx] = await Promise.all([findAsk(ref), context()]);
  // An answered item's answer: its "Resposta:" line, else the answered line of its id in the Log.
  const answerOf = (file: State, item: State["asks"][number]) => item.answer ?? (item.id ? logIds(file).get(item.id)?.answered : null) ?? null;
  const a = found
    ? {
        file: found.file,
        id: found.item.id,
        item: found.item,
        answered: found.answered,
        ...splitAsk(found.item.text),
        at: found.item.at,
        answer: found.answered ? answerOf(found.file, found.item) : null,
      }
    : logOnlyAsk(ctx.asks, ref);
  if (!a) return null;
  const { kind, text, where } = a;
  const url = where && /^https?:\/\//.test(where) ? where : undefined;
  const ticket = ctx.states.find((s) => new RegExp(`\\b${escape(s.ticket)}\\b`).test(text));
  const parent = ticket?.parent ? ctx.byTicket.get(ticket.parent) : undefined;
  // One key per URL: a <where> that is also the cited ticket's PR stays once, as pr.
  const links = Object.fromEntries(
    Object.entries({ pr: ticket?.pr, ticket: ticket?.url, project: parent?.url, where: url }).filter(
      ([, v], i, all) => v && all.findIndex(([, w]) => w === v) === i,
    ),
  ) as { where?: string; ticket?: string; pr?: string; project?: string };
  const live = a.file.space ? ctx.live.get(a.file.space) : undefined;
  const conversation = live ? await readScreen(live.address).then(extractConversation, () => []) : [];
  return {
    ref,
    cto: ctx.ctoOf(a.file),
    ctoAddress: live?.address ?? null,
    ask: { kind, text, at: a.at, ...(url ? { url } : {}) },
    links,
    herdr: { msg: live?.msg ?? null, state: live?.status ?? null },
    conversation,
    status: (a.answered ? "answered" : "open") as "open" | "answered",
    why: a.item?.why ?? null,
    recommendation: a.item?.recommendation ?? null,
    after: a.item?.after ?? null,
    answer: a.answer,
    // The talk about this ask only; null for an item without id (the panel shows the whole conversation).
    thread: a.id ? forAsk(conversation, a.id) : null,
  };
}

// One entry per space of the state.md files.
export async function getCtos() {
  const { nameOf, live } = await context();
  return [...nameOf].map(([space, name]) => ({
    name,
    space,
    address: live.get(space)?.address ?? null,
    status: live.get(space)?.status ?? null,
  }));
}

// For the header: the CTO names with data, and how many CTOs exist (with data or live in hc).
export async function getCtoSummary() {
  const { nameOf, herdr } = await context();
  const names = [...new Set(nameOf.values())].sort();
  const total = new Set([...names, ...herdr.ctos.map((c) => c.name)]).size;
  return { names, withData: names.length, total };
}

// A ticket's plan day: its first Log line that starts with plan_ready.
const planDay = (s: State) => s.log.find((l) => l.at && /^plan_ready/.test(l.text))?.at ?? null;

export async function getOverview({ cto, days, now = new Date() }: Query) {
  const ctx = await context();
  const p = period(days, now);
  const mine = ctx.states.filter((s) => inCto(cto, ctx.ctoOf(s)));

  const count = (list: State[]) => {
    const plans = list.filter((s) => p.has(planDay(s)));
    const auto = plans.filter((s) => s.auto);
    const stopped = plans.filter((s) => !s.auto && !s.parent);
    const delivered = list.filter((s) => s.status === "done" && p.has(s.updatedAt));
    const waiting = list.filter((s) => WAITING.has(s.status));
    return { auto, stopped, delivered, waiting };
  };
  const all = count(mine);
  // The open items of the CTO asks files that wait for you (status blocked), oldest first. `ref` opens the ask panel.
  const asks = ctx.asks
    .filter((a) => a.status === "blocked" && inCto(cto, ctx.ctoOf(a)))
    .flatMap((a) =>
      a.asks.map((i, n) => ({ cto: ctx.ctoOf(a), at: i.at ?? a.updatedAt, ticket: a.ticket, url: a.url, status: a.status, text: i.text, ref: refOf(a, n) })),
    )
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));

  // The open asks of the work orders (a Lead's or a Planner's hard block), oldest first. They open the work order page.
  const woAsks = mine
    .filter((s) => s.kind === "work_order")
    .flatMap((s) => s.asks.map((i, n) => ({ cto: ctx.ctoOf(s), at: i.at ?? s.updatedAt, ticket: s.ticket, url: s.url, status: s.status, text: i.text, ref: `${s.ticket}:${i.id ?? n}` })))
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));

  const series = periodDays(days, now).map((date) => ({ date, auto: 0, stopped: 0 }));
  const index = new Map(series.map((d, i) => [d.date, i]));
  for (const [list, field] of [
    [all.auto, "auto"],
    [all.stopped, "stopped"],
  ] as const) {
    for (const s of list) series[index.get(dayKey(planDay(s)!))!][field]++;
  }

  // Why a plan stopped: each "gate N said no", else no auto-intake mark.
  const reasons = new Map<string, number>();
  for (const s of all.stopped) for (const r of s.gates.length ? s.gates.map((g) => `gate ${g}`) : ["none"]) reasons.set(r, (reasons.get(r) ?? 0) + 1);

  const names = new Set([...mine.map((s) => ctx.ctoOf(s)), ...asks.map((a) => a.cto)].filter((n): n is string => !!n));
  const noData = cto === "all" ? ctx.herdr.ctos.filter((c) => !names.has(c.name)) : [];
  const liveByName = new Map(ctx.herdr.ctos.map((c) => [c.name, c]));
  const byCto = [
    ...[...names].sort().map((name) => {
      const list = mine.filter((s) => ctx.ctoOf(s) === name);
      const c = count(list);
      const tickets = [...c.waiting].sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
      const mineAsks = asks.filter((a) => a.cto === name);
      const mineWo = woAsks.filter((a) => a.cto === name);
      const waiting = c.waiting.length + mineAsks.length + mineWo.length;
      const leads = list.filter((s) => !IDLE.has(s.status)).length;
      return {
        cto: name,
        autoIntake: c.auto.length,
        stopped: c.stopped.length,
        delivered: c.delivered.length,
        waiting,
        leads,
        queue: list.filter((s) => s.status === "queued").length,
        prs: list.filter((s) => s.status === "pr_open").length,
        address: liveByName.get(name)?.address ?? null,
        msg: liveByName.get(name)?.msg ?? null,
        state: waiting ? "waiting" : leads ? "working" : "idle",
        // The CTO's asks first (`text` = the item), then the tickets.
        needsYou: [
          ...mineAsks.map((a) => ({ ticket: a.ticket, url: a.url, status: a.status, gates: [] as string[], text: a.text as string | null, ref: a.ref as string | null, workOrder: false })),
          ...mineWo.map((a) => ({ ticket: a.ticket, url: a.url, status: a.status, gates: [] as string[], text: a.text as string | null, ref: a.ref as string | null, workOrder: true })),
          ...tickets.map((s) => ({ ticket: s.ticket, url: s.url, status: s.status, gates: s.gates, text: null, ref: null, workOrder: s.kind === "work_order" })),
        ],
      };
    }),
    ...noData.map((c) => ({
      cto: c.name,
      autoIntake: 0,
      stopped: 0,
      delivered: 0,
      waiting: 0,
      leads: 0,
      queue: 0,
      prs: 0,
      address: c.address,
      msg: c.msg,
      state: "nodata",
      needsYou: [],
    })),
  ];

  const costs = await getCosts({ cto, days, now });
  const oldest = [...all.waiting.map((s) => s.updatedAt), ...asks.map((a) => a.at), ...woAsks.map((a) => a.at)]
    .map((d) => d?.getTime() ?? Infinity)
    .reduce((a, b) => Math.min(a, b), Infinity);
  return {
    autoIntake: all.auto.length,
    stopped: all.stopped.length,
    delivered: all.delivered.length,
    waiting: all.waiting.length + asks.length + woAsks.length,
    stoppedByGate: all.stopped.filter((s) => s.gates.length).length,
    waitingPlans: all.waiting.filter((s) => s.status !== "blocked").length,
    waitingBlocked: all.waiting.filter((s) => s.status === "blocked").length,
    waitingAsks: asks.length,
    waitingWorkOrderAsks: woAsks.length,
    oldestWaiting: Number.isFinite(oldest) ? new Date(oldest) : null,
    cost: costs.total.cost,
    costs,
    series,
    reasons: [...reasons].map(([key, n]) => ({ key, count: n })).sort((a, b) => b.count - a.count),
    byCto,
  };
}

// A plan's badge: its ticket's state.md status when the ticket has one (plan.md goes stale), else the plan.md status.
function planState(ticketStatus: string | undefined, planStatus: string) {
  const s = ticketStatus ?? planStatus;
  if (s === "plan_ready" || s === "design_ready") return "waiting";
  if (s === "blocked") return "blocked";
  if (s === "done") return "done";
  if (s === "cancelled" || s === "closed") return "closed";
  if (["queued", "planning", "designing", "draft", ""].includes(s)) return "draft";
  return ticketStatus ? "approved" : planStatus; // past the plan gate: testing ... monitoring
}

export async function getPlans({ cto }: Pick<Query, "cto">) {
  const [ctx, vault] = await Promise.all([context(), readPlans()]);
  const names = new Set(ctx.nameOf.values());
  const plans = vault.plans
    .map((f) => {
      const s = f.ticket ? ctx.byTicket.get(f.ticket) : undefined;
      const children = ctx.states.filter((c) => f.ticket && c.parent === f.ticket);
      return {
        ticket: f.ticket ?? "", // "" for a project without a ticket
        title: f.title,
        kind: f.kind,
        status: f.status,
        repo: f.repo,
        cto: ctx.ctoOf(s) ?? (names.has(f.repo) ? f.repo : null),
        acs: f.acs,
        children: children.map((c) => c.ticket).sort(),
        childrenDone: children.filter((c) => c.status === "done").length,
        path: f.path,
        url: obsidian(f.path),
        goalUrl: obsidian(f.goalPath),
        updatedAt: f.updatedAt,
        ticketUrl: s?.url ?? null,
        state: planState(s?.status, f.status),
        auto: s?.auto ?? false,
        gates: s?.gates ?? [],
      };
    })
    .filter((p) => inCto(cto, p.cto))
    .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
  return { available: vault.available, plans };
}

export async function getPrs({ cto }: Pick<Query, "cto">) {
  const [ctx, gh] = await Promise.all([context(), listPrs()]);
  const prs = gh.prs
    .map((pr: Pr) => {
      // The ticket whose state.md `pr` is this PR, else one that names it.
      const s = ctx.states.find((x) => x.pr === pr.url) ?? ctx.states.find((x) => x.prs.includes(pr.url));
      return { ...pr, ticket: s?.ticket ?? null, cto: ctx.ctoOf(s), ticketUrl: s?.url ?? null, lead: s?.lead ?? null };
    })
    .filter((pr) => inCto(cto, pr.cto));
  return { available: gh.available, reason: gh.reason, prs };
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

export async function getCosts({ cto, days, now = new Date() }: Query) {
  const p = period(days, now);
  const [ctx, rows] = await Promise.all([context(), readUsage({ since: p.start })]);

  // A session without a ticket: its cwd is a state.md repo or worktree (or a folder inside one).
  const byPath = new Map<string, string>();
  for (const s of ctx.states) {
    const name = ctx.ctoOf(s);
    for (const path of [s.repo, s.worktree]) if (path && name && !byPath.has(path)) byPath.set(path, name);
  }
  const cwdCache = new Map<string, string | null>();
  const cwdCto = (cwd: string | null) => {
    if (!cwd) return null;
    if (!cwdCache.has(cwd)) {
      const hit = byPath.get(cwd) ?? [...byPath].filter(([path]) => cwd.startsWith(`${path}/`)).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
      cwdCache.set(cwd, hit ?? null);
    }
    return cwdCache.get(cwd)!;
  };
  const rowCto = (r: UsageRow) => {
    const s = r.ticket ? ctx.byTicket.get(r.ticket) : undefined;
    return s ? ctx.ctoOf(s) : cwdCto(r.cwd);
  };

  const plain = (key: string): Bucket => ({ key, cost: 0, tokens: 0 });
  const total = plain("total");
  const byAgent = buckets(plain);
  const byCto = buckets(plain);
  const bySkill = buckets(plain);
  const byModel = buckets(plain);
  const byTicket = buckets((key) => ({ ...plain(key), leadCost: 0, cto: null as string | null, url: ctx.byTicket.get(key)?.url ?? null }));
  const days_ = periodDays(days, now).map((date) => ({ date, cost: 0, tokens: 0, agents: {} as Record<string, number> }));
  const dayIndex = new Map(days_.map((d, i) => [d.date, i]));

  for (const r of rows) {
    if (!p.has(r.at)) continue;
    const name = rowCto(r);
    if (!inCto(cto, name)) continue;
    total.cost += r.cost;
    total.tokens += tokensOf(r);
    byAgent.add(r.agent, r);
    byCto.add(name ?? "", r);
    bySkill.add(r.skill, r);
    byModel.add(r.model, r);
    const t = byTicket.add(r.ticket, r);
    if (t) {
      t.cto = name;
      if (r.agent === "lead") t.leadCost += r.cost;
    }
    const d = days_[dayIndex.get(dayKey(r.at))!];
    d.cost += r.cost;
    d.tokens += tokensOf(r);
    d.agents[r.agent] = (d.agents[r.agent] ?? 0) + r.cost;
  }

  return {
    total: { cost: total.cost, tokens: total.tokens },
    byAgent: byAgent.list(),
    byCto: byCto.list(),
    bySkill: bySkill.list(),
    byModel: byModel.list(),
    byTicket: byTicket.list(),
    byDay: days_,
  };
}

// The Log stage of a line: its leading status word (any case), a word Leads use for it, a gate that
// said no, an approval, a status word after a ";" ("tests accepted; implementing"), or a status marker
// anywhere ("CTO: relayed plan_ready", "... MERGED"). Else null.
const STAGES = new Set([
  "queued", "planning", "designing", "design_ready", "plan_ready", "testing", "implementing", "verifying",
  "publishing", "pr_open", "monitoring", "promoting", "done", "blocked", "failed", "cancelled", "closed",
  "paused", "on_hold", "merged", "needs_you", "answered", // the last two: CTO asks file lines
]);
const ALIASES: Record<string, string> = {
  test: "testing",
  tests: "testing",
  implementation: "implementing",
  verify: "verifying",
  verified: "verifying",
  verification: "verifying",
  "re-verify": "verifying",
  publish: "publishing",
  pr: "pr_open",
  ci: "pr_open",
  review: "pr_open",
  merge: "merged",
  plan: "planning", // "plan interview round 2: ..."
  reproduce: "planning", // a bug is reproduced before its plan
  changes: "planning", // "CHANGES from Alex via CTO"
  tdd: "testing",
  implementer: "implementing",
  verifier: "verifying",
  pushed: "pr_open",
  coderabbit: "pr_open",
  trunk: "pr_open",
};
export function stageOf(line: string): string | null {
  const text = line.replace(/^round[- ]?\d+:?\s+/i, ""); // "round-2 tests accepted"
  const word = /^([a-z_-]+)/i.exec(text)?.[1].toLowerCase() ?? "";
  const lead = STAGES.has(word) ? word : ALIASES[word];
  if (lead) return lead;
  if (/gate\s+\w+\s+said\s+no/i.test(text)) return "gate";
  if (/approved/i.test(text)) return "approved";
  const later = [...text.matchAll(/;\s*([a-z_]+)/gi)].map((m) => m[1].toLowerCase()).find((w) => STAGES.has(w));
  return later ?? /\b(plan_ready|design_ready|pr_open|MERGED|BLOCKED|PAUSED|DONE|FAILED|CANCELLED)\b/.exec(text)?.[1].toLowerCase() ?? null;
}

export type LogKind = "all" | "you" | "gates" | "prs";
const KIND: Record<LogKind, (e: { stage: string | null; text: string; status: string; ask: AskState }, s: State) => boolean> = {
  all: () => true,
  // What needs you now: from a CTO asks file or a work order, its open asks; from a v1 ticket, its latest line while its
  // status waits for you (as Overview "waiting"; getLog keeps one line per ticket).
  you: (e, s) => (hasAsks(s) ? e.ask === "open" : WAITING.has(e.status)),
  gates: (e) => /\bgates?\b/i.test(e.text),
  prs: (e) => e.stage === "pr_open" || e.stage === "merged" || /\/pull\/\d+|\bmerg/i.test(e.text),
};

// A file whose needs_you lines are asks with ids: a CTO asks file or a work order.
const hasAsks = (s: State) => s.type === "cto" || s.kind === "work_order";

// Lowercase words of 3+ characters.
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9\u00e0-\u00ff]+/g) ?? []).filter((w) => w.length >= 3));

// The state of an asks file's Log line. A needs_you line is "open" while its ask is open, "answered" once its item is
// under the answered section or the Log has the answered line of its id, else "history" (no link). An answered line
// with an id opens the same ask.
type AskState = "open" | "answered" | "history" | null;
type RowAsk = { id: string | null; ask: AskState; ref: string | null; answer: Said | null };
const NONE: RowAsk = { id: null, ask: null, ref: null, answer: null };
function askOf(s: State, ids: ReturnType<typeof logIds>, line: { at: Date; text: string }, stage: string | null): RowAsk {
  if (!hasAsks(s)) return NONE;
  const m = LOG_ID.exec(line.text);
  if (m) {
    const [, verb, id] = m;
    const said = ids.get(id);
    const done = s.answered.find((i) => i.id === id);
    const ref = `${s.ticket}:${id}`;
    if (verb === "answered") return { id, ask: null, ref: said?.needs || done ? ref : null, answer: null };
    if (s.asks.some((i) => i.id === id)) return { id, ask: "open", ref, answer: null };
    // The answer: the answered item's "Resposta:" line, else the answered line of the Log.
    const answer = done?.answer ?? said?.answered ?? null;
    if (done || answer) return { id, ask: "answered", ref, answer };
    return { id, ask: "history", ref: null, answer: null };
  }
  if (stage !== "needs_you") return NONE;
  const n = oldAsk(s, line);
  return n === null ? { ...NONE, ask: "history" } : { ...NONE, ask: "open", ref: refOf(s, n) };
}

// The open item without id that an older needs_you line (no id) is about: the item written at the same time. Else null.
// ponytail: a CTO often writes several items in one second; among those, the item that shares the most words with
// the line wins, and a line that shares fewer than 2 words with all of them gets no link. Only for items without id:
// an item with an id is matched by its id, never by words.
function oldAsk(s: State, line: { at: Date; text: string }) {
  const same = s.asks.flatMap((i, n) => (!i.id && i.at?.getTime() === line.at.getTime() ? [{ n, text: i.text }] : []));
  if (same.length <= 1) return same.length ? same[0].n : null;
  const mine = words(line.text.replace(/^needs_you:\s*/i, ""));
  const best = same
    .map((c) => ({ n: c.n, shared: [...words(c.text)].filter((w) => mine.has(w)).length }))
    .sort((a, b) => b.shared - a.shared)[0];
  return best.shared >= 2 ? best.n : null;
}

export async function getLog({ cto, days, now = new Date(), q, kind = "all" }: Query & { q?: string; kind?: LogKind }) {
  const ctx = await context();
  const p = period(days, now);
  const needle = q?.trim().toLowerCase();
  const keep = KIND[kind] ?? KIND.all;
  return [...ctx.states, ...ctx.asks]
    .filter((s) => inCto(cto, ctx.ctoOf(s)))
    .flatMap((s) => {
      const ids = logIds(s);
      const rows = s.log
        .filter((l): l is { at: Date; text: string } => p.has(l.at))
        .map((l) => {
          const stage = stageOf(l.text);
          return { at: l.at, text: l.text, ticket: s.ticket, cto: ctx.ctoOf(s) ?? "", url: s.url, status: s.status, stage, workOrder: s.kind === "work_order", ...askOf(s, ids, l, stage) };
        })
        .filter((e) => keep(e, s));
      // A ticket that waits for you is one thing to do: only its latest line, so the count is the number of tickets.
      if (kind !== "you" || hasAsks(s) || rows.length < 2) return rows;
      return [rows.reduce((a, b) => (b.at >= a.at ? b : a))];
    })
    .filter((e) => !needle || e.text.toLowerCase().includes(needle) || e.ticket.toLowerCase().includes(needle))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

// ---- Work orders (jidoka v2): a state.md with `kind: work_order`, or a v1 state file shown read-only. ----

type Stage = "planning" | "approval" | "running" | "review" | "done";
// A status's stage on the detail; null for cancelled, failed and closed. An unknown status is running.
const STAGE: Record<string, Stage | null> = {
  queued: "planning",
  planning: "planning",
  designing: "planning",
  waiting_approval: "approval",
  plan_ready: "approval",
  design_ready: "approval",
  pr_open: "review",
  promoting: "review",
  monitoring: "review",
  done: "done",
  cancelled: null,
  failed: null,
  closed: null,
};
const stageOfStatus = (status: string): Stage | null => (status in STAGE ? STAGE[status] : "running");

// The statuses of a work order still with its Planner: an answer goes to the Planner, not to a Lead.
export const PLANNED = new Set(["planning", "designing", "waiting_approval"]);

export type Blast = "green" | "yellow" | "red";
export type Criterion = { key: string; points: number; text: string; blast: Blast | null };
export type Score = { value: number; blast: Blast | null; autoRuns: boolean; criteria: Criterion[] };

// The Planner's score: the frontmatter number and the "## Score" bullets, "<key> <points>: <text>"; the blast-radius
// text starts with its class, "green · ...". It runs on its own (auto-intake, with the veto window) at 8 or more, with
// a blast radius that is not red and no criterion at 0. Null without a number, and for a v1 file.
export function scoreOf(s: State): Score | null {
  if (s.kind !== "work_order" || s.score === null) return null;
  const criteria = s.scoreLines.flatMap((l): Criterion[] => {
    const m = /^([\w-]+)\s+(\d+):\s*(.*)$/.exec(l);
    if (!m) return [];
    const b = m[1] === "blast-radius" ? /^(green|yellow|red)\s*·\s*(.*)$/i.exec(m[3]) : null;
    return [{ key: m[1], points: Number(m[2]), text: b ? b[2] : m[3], blast: b ? (b[1].toLowerCase() as Blast) : null }];
  });
  const blast = criteria.find((c) => c.blast)?.blast ?? null;
  return { value: s.score, blast, autoRuns: s.score >= 8 && blast !== "red" && criteria.every((c) => c.points > 0), criteria };
}

// The seven steps of a work order: understand, prototype, plan (the Planner), tests, implement, verify, PR (the Lead).
// A status's step; a status off the path (blocked, on_hold) keeps the step of the latest Log line that names one.
// 7 is past the last step (done).
export const STEPS = ["understand", "prototype", "plan", "tests", "implement", "verify", "pr"] as const;
const STEP: Record<string, number> = {
  queued: 0, planning: 0, designing: 1, design_ready: 1, waiting_approval: 2, plan_ready: 2, ready: 3, testing: 3,
  implementing: 4, verifying: 5, publishing: 6, pr_open: 6, promoting: 6, monitoring: 6, done: 7,
};
// The step a Log line starts ("score 9: ..." closes the plan).
const LINE_STEP: Record<string, number> = { ...STEP, score: 2, ready: 2, done: 6 };
export const lineStep = (text: string): number | undefined => LINE_STEP[/^([a-z_]+)/i.exec(text)?.[1].toLowerCase() ?? ""];
const stepOf = (s: State) => STEP[s.status] ?? s.log.map((l) => lineStep(l.text)).findLast((n) => n !== undefined) ?? 0;

// What waits for the user in one state file: its open asks, a plan to approve, a PR to review.
const ownNeeds = (s: State) => s.asks.length + Number(s.status === "waiting_approval") + Number(s.status === "pr_open");
// The text after "held by CTO:" when the last Log line starts with it.
const heldOf = (s: State) => /^held by CTO:\s*(.*)$/i.exec(s.log.at(-1)?.text ?? "")?.[1].trim() ?? null;
// The kind of the first open ask ("deviation"), else the status.
const stateOf = (s: State) => (s.asks[0] ? splitAsk(s.asks[0].text).kind || s.status : s.status);
// A v1 state file (no kind) is a read-only single; `parent:` of v1 is a project, not a work order.
const shapeOf = (s: State) => (s.kind === "work_order" ? (s.shape ?? "single") : "single");
const childrenOf = (states: State[], s: State) =>
  s.kind === "work_order" && s.shape === "parent"
    ? states.filter((c) => c.kind === "work_order" && c.shape === "child" && c.parent === s.ticket).sort((a, b) => a.ticket.localeCompare(b.ticket))
    : [];

// The header fields of a detail.
function workOrderOf(s: State, children: State[], cto: string | null) {
  const counted = children.filter((c) => c.status !== "cancelled" && c.status !== "failed");
  const parent = shapeOf(s) === "parent";
  return {
    ticket: s.ticket,
    title: s.title,
    url: s.url,
    pr: s.pr,
    type: s.type, // the tracker kind: bug, feature, project
    shape: shapeOf(s) as "single" | "parent" | "child",
    status: s.status,
    stage: stageOfStatus(s.status),
    readOnly: s.kind !== "work_order",
    cto,
    repo: s.repo ? basename(s.repo) : null,
    updatedAt: s.updatedAt,
    last: s.log.at(-1) ?? null,
    step: stepOf(s),
    held: heldOf(s),
    needsYou: ownNeeds(s) + children.reduce((n, c) => n + ownNeeds(c), 0),
    score: scoreOf(s),
    progress: parent
      ? {
          done: counted.filter((c) => c.status === "done").length,
          total: counted.length,
          active: counted.filter((c) => c.status !== "done").map((c) => ({ ticket: c.ticket, status: c.status, state: stateOf(c), held: heldOf(c), lead: c.lead })),
        }
      : null,
  };
}

// ---- What runs now: every open single, child and v1 file in exactly one bucket, needs you > running > waiting. ----

type Ctx = Awaited<ReturnType<typeof context>>;

// A parent is a container: never an item of a bucket.
const isParent = (s: State) => s.kind === "work_order" && s.shape === "parent";
const CLOSED = new Set(["done", "cancelled", "failed", "closed"]);
// A plan that waits for your approval (plan_ready and design_ready: v1 files).
const APPROVAL = new Set(["waiting_approval", "plan_ready", "design_ready"]);
// The statuses with no phase in progress. Any other status (planning ... promoting) is a phase a session works in.
const AT_REST = new Set(["", "queued", "ready", "on_hold", "pr_open", "blocked", ...APPROVAL, ...CLOSED]);

// Why a work order waits, in the order they apply.
export const REASONS = ["project_on_hold", "on_hold", "dependency", "cto_held", "queue", "no_session"] as const;
export type Reason = { kind: (typeof REASONS)[number]; text?: string | null; ids?: string[] };
// One thing to do: answer an ask (`ref`, `askKind`, `text`), approve a plan, review a PR, unblock a work order (`text`).
export type Need = { ticket: string; kind: "pr" | "ask" | "approval" | "blocked"; text?: string | null; pr?: string | null; ref?: string; askKind?: string; readOnly?: boolean };
type Item = { ticket: string; title: string | null; parentTitle: string | null; repo: string | null };
export type Running = Item & { who: "lead" | "planner"; phase: string; sessionState: string | null; last: { at: Date | null; text: string } | null };
export type Waiting = Item & { reason: Reason; parent?: string | null };

const itemOf = (s: State, ctx: Ctx): Item => ({
  ticket: s.ticket,
  title: s.title,
  parentTitle: (s.parent && ctx.byTicket.get(s.parent)?.title) || null,
  repo: s.repo ? basename(s.repo) : null,
});

// The last Log line that mentions `word`, without its "<word>:" prefix (null text when nothing is left); null when none.
function said(s: State, word: string) {
  const l = s.log.findLast((x) => new RegExp(`\\b${word}\\b`, "i").test(x.text));
  return l ? { at: l.at, text: l.text.replace(new RegExp(`^${word}:?\\s*`, "i"), "").trim() || null } : null;
}

function needsOf(s: State): Need[] {
  const ticket = s.ticket;
  const needs: Need[] = s.asks.map((a, n) => {
    const { kind, text } = splitAsk(a.text);
    return { ticket, kind: "ask", ref: `${ticket}:${a.id ?? n}`, text, askKind: kind };
  });
  if (APPROVAL.has(s.status)) needs.push({ ticket, kind: "approval", readOnly: s.kind !== "work_order" });
  if (s.status === "pr_open") needs.push({ ticket, kind: "pr", pr: s.pr });
  if (s.status === "blocked") needs.push({ ticket, kind: "blocked", text: said(s, "blocked")?.text ?? s.log.at(-1)?.text ?? null });
  return needs;
}

// Its live terminal: the Planner's while it plans, else the Lead's, by exact name; its state is the `hc ls` status.
function sessionOf(s: State, ctx: Ctx) {
  if (s.planner && PLANNED.has(s.status) && ctx.sessions.has(s.planner)) return { who: "planner" as const, state: ctx.sessions.get(s.planner) ?? null };
  if (s.lead && ctx.sessions.has(s.lead)) return { who: "lead" as const, state: ctx.sessions.get(s.lead) ?? null };
  return null;
}

// Running: a live session with a phase in progress, or a working terminal.
function runOf(s: State, ctx: Ctx): Running | null {
  const session = sessionOf(s, ctx);
  if (!session || (AT_REST.has(s.status) && session.state !== "working")) return null;
  const l = s.log.at(-1);
  return { ...itemOf(s, ctx), who: session.who, phase: s.status, sessionState: session.state, last: l ? { at: l.at, text: l.text } : null };
}

// Why it waits: the first reason that applies. A child of a parent on hold waits for its parent.
function reasonOf(s: State, ctx: Ctx): Reason {
  const parent = s.parent ? ctx.byTicket.get(s.parent) : undefined;
  if (parent && isParent(parent) && parent.status === "on_hold") return { kind: "project_on_hold", text: said(parent, "on_hold")?.text ?? null };
  if (s.status === "on_hold") return { kind: "on_hold", text: said(s, "on_hold")?.text ?? null };
  const ids = s.dependsOn.filter((t) => ctx.byTicket.get(t)?.status !== "done");
  if (ids.length) return { kind: "dependency", ids };
  const held = heldOf(s);
  if (held !== null) return { kind: "cto_held", text: held };
  return { kind: AT_REST.has(s.status) ? "queue" : "no_session" };
}

type Place = { bucket: "needs"; needs: Need[] } | { bucket: "running"; item: Running } | { bucket: "waiting"; item: Waiting } | { bucket: "done" | "closed" };

// The bucket of one single, child or v1 file.
function placeOf(s: State, ctx: Ctx): Place {
  if (CLOSED.has(s.status)) return { bucket: s.status === "done" ? "done" : "closed" };
  const needs = needsOf(s);
  if (needs.length) return { bucket: "needs", needs };
  const run = runOf(s, ctx);
  return run ? { bucket: "running", item: run } : { bucket: "waiting", item: { ...itemOf(s, ctx), reason: reasonOf(s, ctx), parent: s.parent ?? null } };
}

const doneOf = (s: State, ctx: Ctx) => ({ ...itemOf(s, ctx), at: s.updatedAt });
const notDropped = (c: State) => c.status !== "cancelled" && c.status !== "failed";

// The Work orders board. `waiting.parents`: one row per parent on hold (its waiting children count in
// waitingByReason.project_on_hold, never as items). `done`: done in the period, newest first.
export async function getBoard({ cto, days, now = new Date() }: Query) {
  const ctx = await context();
  const p = period(days, now);
  const running: Running[] = [];
  const needsYou: Need[] = [];
  const items: Waiting[] = [];
  const done: ReturnType<typeof doneOf>[] = [];
  const waitingByReason = Object.fromEntries(REASONS.map((r) => [r, 0])) as Record<Reason["kind"], number>;
  const mine = ctx.states.filter((s) => inCto(cto, ctx.ctoOf(s))).sort((a, b) => a.ticket.localeCompare(b.ticket));
  for (const s of mine) {
    if (isParent(s)) {
      if (!CLOSED.has(s.status)) needsYou.push(...needsOf(s));
      continue;
    }
    const at = placeOf(s, ctx);
    if (at.bucket === "needs") needsYou.push(...at.needs);
    else if (at.bucket === "running") running.push(at.item);
    else if (at.bucket === "waiting") {
      waitingByReason[at.item.reason.kind]++;
      if (at.item.reason.kind !== "project_on_hold") items.push(at.item);
    } else if (at.bucket === "done" && p.has(s.updatedAt)) done.push(doneOf(s, ctx));
  }
  const parents = mine
    .filter((s) => isParent(s) && s.status === "on_hold")
    .map((s) => {
      const kids = childrenOf(ctx.states, s).filter(notDropped);
      const hold = said(s, "on_hold");
      return {
        ticket: s.ticket,
        title: s.title,
        readyChildren: kids.filter((c) => c.status === "ready").length,
        done: kids.filter((c) => c.status === "done").length,
        total: kids.length,
        since: hold?.at ?? null,
        reason: { kind: "project_on_hold" as const, text: hold?.text ?? null },
      };
    });
  done.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  // One block per open parent: its children are shown inside it on the board. parentOf: child ticket -> parent.
  const parentOf: Record<string, string> = {};
  for (const s of mine) if (s.parent && !isParent(s)) parentOf[s.ticket] = s.parent;
  const blocks = mine
    .filter((s) => isParent(s) && !CLOSED.has(s.status))
    .map((s) => {
      const kids = childrenOf(ctx.states, s).filter(notDropped);
      const hold = s.status === "on_hold" ? said(s, "on_hold") : null;
      return {
        ticket: s.ticket,
        title: s.title,
        repo: s.repo ? basename(s.repo) : null,
        onHold: s.status === "on_hold",
        since: hold?.at ?? null,
        holdText: hold?.text ?? null,
        done: kids.filter((c) => c.status === "done").length,
        total: kids.length,
        paused: s.status === "on_hold" ? kids.filter((c) => !CLOSED.has(c.status)).length : 0,
      };
    });
  const today = dayKey(now);
  return {
    counts: {
      running: running.length,
      needsYou: needsYou.length,
      waiting: Object.values(waitingByReason).reduce((a, n) => a + n, 0),
      done: done.length,
      doneToday: done.filter((d) => d.at && dayKey(d.at) === today).length,
      waitingByReason,
    },
    running,
    needsYou,
    waiting: { parents, items },
    blocks,
    parentOf,
    doneCount: done.length,
    done,
  };
}

// The first waiting child (by ticket) that depends on no other waiting child, else the first one; null when none.
function nextOf(waiting: Waiting[], ctx: Ctx) {
  const ids = new Set(waiting.map((w) => w.ticket));
  const w = waiting.find((x) => !(ctx.byTicket.get(x.ticket)?.dependsOn ?? []).some((t) => ids.has(t))) ?? waiting[0];
  return w ? { ticket: w.ticket, reason: w.reason } : null;
}

// What runs now in one work order. A single, child or v1 file: its own bucket (`run`, `needs`, `now.reason`). A
// parent: its children by bucket (`groups`, its own Planner's session and needs included); it needs you when any of
// them does, else runs when any runs, else waits (done when closed), and `next` names the child to start next.
function nowOf(s: State, children: State[], ctx: Ctx) {
  if (!isParent(s)) {
    const at = placeOf(s, ctx);
    const state = ({ needs: "needs_you", running: "running", waiting: "waiting", done: "done", closed: "done" } as const)[at.bucket];
    return {
      now: { state, reason: at.bucket === "waiting" ? at.item.reason : null, next: null },
      run: at.bucket === "running" ? at.item : null,
      needs: at.bucket === "needs" ? at.needs : [],
      groups: null,
    };
  }
  const kids = children.map((c) => placeOf(c, ctx));
  const own = CLOSED.has(s.status) ? null : runOf(s, ctx);
  const groups = {
    running: [...(own ? [own] : []), ...kids.flatMap((k) => (k.bucket === "running" ? [k.item] : []))],
    needsYou: [...(CLOSED.has(s.status) ? [] : needsOf(s)), ...kids.flatMap((k) => (k.bucket === "needs" ? k.needs : []))],
    waiting: kids.flatMap((k) => (k.bucket === "waiting" ? [k.item] : [])),
    done: children.filter((c) => c.status === "done").map((c) => doneOf(c, ctx)),
  };
  const state = groups.needsYou.length ? "needs_you" : groups.running.length ? "running" : CLOSED.has(s.status) ? "done" : "waiting";
  const reason: Reason | null = s.status === "on_hold" ? { kind: "project_on_hold", text: said(s, "on_hold")?.text ?? null } : null;
  return { now: { state, reason, next: nextOf(groups.waiting, ctx) }, run: null, needs: groups.needsYou, groups };
}

// One work order: its header fields, the links (ticket, PR, goal.md and plan.md of the vault plan for its ticket), the
// planned files, its asks and its children's (open and answered), the children, and the Log of both, newest first.
// Null for an unknown ticket and for a CTO asks file.
export async function getWorkOrder({ ticket }: { ticket: string }) {
  const [ctx, vault] = await Promise.all([context(), readPlans()]);
  const s = ctx.byTicket.get(ticket);
  if (!s) return null;
  const children = childrenOf(ctx.states, s);
  const plan = vault.plans.find((f) => f.ticket === ticket);
  const asks = [s, ...children].flatMap((f) =>
    [...f.asks.map((i) => ({ i, open: true })), ...f.answered.map((i) => ({ i, open: false }))].map(({ i, open }, n) => {
      const { kind, text, where } = splitAsk(i.text);
      return {
        ref: `${f.ticket}:${i.id ?? n}`,
        owner: f.ticket,
        ownerTitle: f.title,
        id: i.id,
        kind,
        text,
        where: where ?? null,
        status: (open ? "open" : "answered") as "open" | "answered",
        at: i.at,
        why: i.why,
        recommendation: i.recommendation,
        after: i.after,
        answer: open ? null : i.answer,
        // Who gets the answer: the Planner while the work order is planned, else its Lead.
        to: PLANNED.has(f.status) ? ("planner" as const) : ("lead" as const),
      };
    }),
  );
  const log = [s, ...children]
    .flatMap((f) => f.log.map((l) => ({ at: l.at, ticket: f.ticket, text: l.text })))
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  return {
    ...workOrderOf(s, children, ctx.ctoOf(s)),
    ...nowOf(s, children, ctx),
    // When the parent went on hold: its last on_hold Log line.
    heldSince: isParent(s) && s.status === "on_hold" ? (said(s, "on_hold")?.at ?? null) : null,
    parent: s.parent,
    parentTitle: s.parent ? (ctx.byTicket.get(s.parent)?.title ?? null) : null,
    dependsOn: s.dependsOn,
    planner: s.planner,
    lead: s.lead,
    links: { url: s.url, pr: s.pr, goal: plan ? obsidian(plan.goalPath) : null, plan: plan ? obsidian(plan.path) : null },
    plannedFiles: s.plannedFiles,
    asks,
    children: children.map((c) => ({
      ticket: c.ticket,
      title: c.title,
      url: c.url,
      pr: c.pr,
      status: c.status,
      state: stateOf(c),
      lead: c.lead,
      dependsOn: c.dependsOn,
      held: heldOf(c),
      needsYou: ownNeeds(c),
    })),
    log,
  };
}
