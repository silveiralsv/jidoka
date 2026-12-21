// ~/claude-workflows/<TICKET>/state.md, parsed by lib/state-parse.ts.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expandHome, workflowsRoot } from "../paths";
import { parseState, parseTime, type LogLine } from "../state-parse";

// `id`: "a3" when the item has one (the field after its time); `why`, `recommendation`, `after`: its sub-bullets;
// `answer`: the "Resposta:" / "Answer:" sub-bullet of an answered item, "<time> · <text>".
export type Ask = {
  at: Date | null;
  text: string;
  id: string | null;
  why: string | null;
  recommendation: string | null;
  after: string | null;
  answer: { at: Date | null; text: string } | null;
};

export type State = {
  ticket: string;
  folder: string; // the folder under the workflows root; two folders can hold one ticket (a v1 next to a v2)
  type: string | null; // the frontmatter `type`; an old coordinator asks file has one and is not a ticket
  kind: string | null; // "work_order" for a jidoka v2 work order, "plan" for a plan record; null for a v1 state file
  plan: string | null; // a work order's plan record id (`plan:`); null for none
  paused: Date | null; // when the user paused the work order; null for none
  pauseSent?: Date | null; // when the scheduler sent PAUSE to its live Lead (`pause_sent:`); null for none
  approved?: Date | null; // a plan record's approval time
  closed?: Date | null; // a plan record's closing time; null while open
  dependsOn: string[]; // a work order's `depends_on` tickets; [] for none
  stack?: boolean; // `stack: true` on the work order: do not wait for a dependency's pull request to merge
  planner: string | null; // the Planner's terminal name
  score: number | null; // the Planner's score, 0-10; null for none
  scoreLines: string[]; // the bullets of "## Score": "<criterion> <points>: <text>"
  plannedFiles: string[]; // the bullets of "## Planned files"
  title: string | null;
  url: string | null;
  status: string;
  auto: boolean;
  space: string | null;
  repo: string | null;
  worktree: string | null;
  lead: string | null;
  account: string | null; // the account its Lead runs on, written at start_lead and at an account failover; null before
  pr: string | null;
  // The pull request of this round of work: the frontmatter `pr:` only. `pr` also finds an older URL in the Log.
  prField?: string | null;
  boardMoved?: string[]; // the steps jidoka already took its ticket through on the board (`board_moved:`, runner/board.ts)
  boardMine?: boolean; // the tracker showed the ticket as the user's while the work order lived (`board_mine: yes`)
  prs: string[]; // every PR URL the file names
  gates: string[]; // "4" for "gate 4 said no"
  updatedAt: Date | null;
  log: LogLine[];
  asks: Ask[]; // the open items of a work order; [] for a v1 ticket
  answered: Ask[]; // their answered items (the last ones the file keeps); [] for a v1 ticket
};

// The items of a work order's asks: the top-level bullets under "## Precisa de você" / "## Needs you" (open) and
// "## Respondidos" / "## Answered" (answered). "<time> · a3 · deploy · approve ... · <link>" ->
// { at: <time>, id: "a3", text: "deploy · approve ... · <link>" }; the id may be missing (older items). Its indented
// sub-bullets "Por quê:" / "Why:", "Recomendação:" / "Recommendation:", "Depois da resposta:" / "After your answer:"
// and, on an answered item, "Resposta:" / "Answer:" fill why, recommendation, after and answer.
const SECTIONS: Record<string, "asks" | "answered"> = { "Precisa de você": "asks", "Needs you": "asks", Respondidos: "answered", Answered: "answered" };
const SUB: Record<string, "why" | "recommendation" | "after" | "answer"> = {
  "Por quê": "why",
  Why: "why",
  Recomendação: "recommendation",
  Recommendation: "recommendation",
  "Depois da resposta": "after",
  "After your answer": "after",
  Resposta: "answer",
  Answer: "answer",
};
// "<time> · <text>" -> { at, text }; without a time, the whole text.
function timed(b: string) {
  const m = /^(\S+)\s+·\s+(.*)$/.exec(b);
  const at = m ? parseTime(m[1]) : null;
  return { at, text: m && at ? m[2] : b };
}
function asksOf(text: string) {
  const items = { asks: [] as Ask[], answered: [] as Ask[] };
  let list: Ask[] | null = null;
  for (const l of text.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) list = SECTIONS[h[1]] ? items[SECTIONS[h[1]]] : null;
    else if (list && l.startsWith("- ")) {
      const { at, text: rest } = timed(l.slice(2).trim());
      const id = /^(a\d+) · (.*)$/.exec(rest);
      list.push({ at, text: id ? id[2] : rest, id: id?.[1] ?? null, why: null, recommendation: null, after: null, answer: null });
    } else if (list?.length) {
      const sub = /^\s+- ([^:]+):(.*)$/.exec(l);
      const key = sub && SUB[sub[1].trim()];
      const value = sub?.[2].trim();
      if (!key || !value) continue;
      const item = list[list.length - 1];
      if (key === "answer") item.answer = timed(value);
      else item[key] = value;
    }
  }
  return items;
}

// The top-level bullets under "## <name>".
function bullets(text: string, name: string) {
  const out: string[] = [];
  let inside = false;
  for (const l of text.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) inside = h[1] === name;
    else if (inside && l.startsWith("- ")) out.push(l.slice(2).trim());
  }
  return out;
}

// A frontmatter value where "none" means nothing.
const some = (v?: string) => (v && v !== "none" ? v : null);

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
const GATE_NO = /gate\s+(\w+)\s+said\s+no/gi;

export function toState(text: string, folder: string): State {
  const s = parseState(text, folder);
  const path = (v?: string | null) => (v ? expandHome(v.split(" ")[0]) : null);
  const score = Number(s.score);
  return {
    ticket: s.ticket ?? folder,
    folder,
    type: s.type || null,
    kind: s.kind || null,
    plan: some(s.plan),
    paused: parseTime(some(s.paused)),
    pauseSent: parseTime(some(s.pause_sent)),
    ...(s.kind === "plan" ? { approved: parseTime(some(s.approved)), closed: parseTime(some(s.closed)) } : {}),
    dependsOn: some(s.depends_on)?.split(/[\s,]+/).filter(Boolean) ?? [],
    stack: s.stack === "true",
    planner: some(s.planner),
    score: some(s.score) && Number.isFinite(score) ? score : null,
    scoreLines: bullets(text, "Score"),
    plannedFiles: bullets(text, "Planned files"),
    title: s.title || null,
    url: s.url,
    status: (s.status ?? "").split(" ")[0],
    auto: s.auto === "true",
    space: s.space || null,
    repo: path(some(s.repo)), // `none`: an org board's work order before its Planner picks the repo
    worktree: path(s.worktree),
    lead: some(s.lead),
    account: some(s.account),
    pr: s.pr,
    prField: s.prField,
    boardMoved: some(s.board_moved)?.split(/[\s,]+/).filter(Boolean) ?? [],
    boardMine: s.board_mine === "yes",
    prs: [...new Set(text.match(PR_URL) ?? [])],
    gates: [...new Set([...text.matchAll(GATE_NO)].map((m) => m[1]))],
    updatedAt: s.updatedAt,
    log: s.log,
    ...(s.kind === "work_order" ? asksOf(text) : { asks: [], answered: [] }),
  };
}

// The state of each ticket. When two folders hold one ticket, the folder named like the ticket wins, else the first
// folder by name.
export function stateByTicket(states: State[]): Map<string, State> {
  const out = new Map<string, State>();
  for (const s of states.toSorted((a, b) => a.folder.localeCompare(b.folder)))
    if (!out.has(s.ticket) || s.folder === s.ticket) out.set(s.ticket, s);
  return out;
}

// Parsed files by path; a file is read again only when its mtime or size changes.
const cache = new Map<string, { key: string; state: State }>();

export async function readStates(): Promise<State[]> {
  const root = workflowsRoot();
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }
  const states = await Promise.all(
    entries.map(async (folder) => {
      const file = join(root, folder, "state.md");
      try {
        const st = await stat(file);
        const key = `${st.mtimeMs}:${st.size}`;
        const hit = cache.get(file);
        if (hit?.key === key) return hit.state;
        const state = toState(await readFile(file, "utf8"), folder);
        cache.set(file, { key, state });
        return state;
      } catch {
        return null; // not a ticket folder
      }
    }),
  );
  return states.filter((s): s is State => s !== null);
}
