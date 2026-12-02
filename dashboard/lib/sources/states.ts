// ~/claude-workflows/<TICKET>/state.md, parsed by the CTO board's parser (imported, never copied).
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseState as parseStateJs, parseTime as parseTimeJs } from "../../../herdr/mods/cto-board/parse.js";
import { expandHome, workflowsRoot } from "../paths";

export type LogLine = { at: Date | null; text: string };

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
  type: string | null; // "cto" for a CTO asks file, which is not a ticket
  title: string | null;
  url: string | null;
  status: string;
  auto: boolean;
  parent: string | null;
  space: string | null;
  repo: string | null;
  worktree: string | null;
  lead: string | null;
  pr: string | null;
  prs: string[]; // every PR URL the file names
  gates: string[]; // "4" for "gate 4 said no"
  updatedAt: Date | null;
  log: LogLine[];
  asks: Ask[]; // a CTO asks file's open items; [] for a ticket
  answered: Ask[]; // a CTO asks file's answered items (the last ones the CTO keeps); [] for a ticket
};

type Raw = Record<string, string | undefined> & { pr: string | null; updatedAt: Date | null; log: LogLine[]; url: string | null; title: string | null };
const parseState = parseStateJs as unknown as (text: string, ticket: string) => Raw;
const parseTime = parseTimeJs as unknown as (s: string) => Date | null;

// The items of a CTO asks file: the top-level bullets under "## Precisa de você" / "## Needs you" (open) and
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

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
const GATE_NO = /gate\s+(\w+)\s+said\s+no/gi;

export function toState(text: string, folder: string): State {
  const s = parseState(text, folder);
  const path = (v?: string) => (v ? expandHome(v.split(" ")[0]) : null);
  return {
    ticket: s.ticket ?? folder,
    type: s.type || null,
    title: s.title || null,
    url: s.url,
    status: (s.status ?? "").split(" ")[0],
    auto: s.auto === "true",
    parent: s.parent || null,
    space: s.space || null,
    repo: path(s.repo),
    worktree: path(s.worktree),
    lead: s.lead || null,
    pr: s.pr,
    prs: [...new Set(text.match(PR_URL) ?? [])],
    gates: [...new Set([...text.matchAll(GATE_NO)].map((m) => m[1]))],
    updatedAt: s.updatedAt,
    log: s.log,
    ...(s.type === "cto" ? asksOf(text) : { asks: [], answered: [] }),
  };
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
