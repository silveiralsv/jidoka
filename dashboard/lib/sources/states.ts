// ~/claude-workflows/<TICKET>/state.md, parsed by the CTO board's parser (imported, never copied).
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseState as parseStateJs, parseTime as parseTimeJs } from "../../../herdr/mods/cto-board/parse.js";
import { expandHome, workflowsRoot } from "../paths";

export type LogLine = { at: Date | null; text: string };

export type Ask = { at: Date | null; text: string };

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
};

type Raw = Record<string, string | undefined> & { pr: string | null; updatedAt: Date | null; log: LogLine[]; url: string | null; title: string | null };
const parseState = parseStateJs as unknown as (text: string, ticket: string) => Raw;
const parseTime = parseTimeJs as unknown as (s: string) => Date | null;

// The open items of a CTO asks file: the bullets under "## Precisa de você" (pt-BR) or "## Needs you" (en).
// "<time> · deploy · approve ... · <link>" -> { at: <time>, text: "deploy · approve ... · <link>" }.
const ASKS = new Set(["Precisa de você", "Needs you"]);
function openAsks(text: string): Ask[] {
  const asks: Ask[] = [];
  let open = false;
  for (const l of text.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) open = ASKS.has(h[1]);
    else if (open && /^\s*- /.test(l)) {
      const b = l.replace(/^\s*- /, "").trim();
      const m = /^(\S+)\s+·\s+(.*)$/.exec(b);
      const at = m ? parseTime(m[1]) : null;
      asks.push(m && at ? { at, text: m[2] } : { at: null, text: b });
    }
  }
  return asks;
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
    asks: s.type === "cto" ? openAsks(text) : [],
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
