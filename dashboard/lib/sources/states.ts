// ~/claude-workflows/<TICKET>/state.md, parsed by the CTO board's parser (imported, never copied).
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseState as parseStateJs } from "../../../herdr/mods/cto-board/parse.js";
import { expandHome, workflowsRoot } from "../paths";

export type LogLine = { at: Date | null; text: string };

export type State = {
  ticket: string;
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
};

type Raw = Record<string, string | undefined> & { pr: string | null; updatedAt: Date | null; log: LogLine[]; url: string | null; title: string | null };
const parseState = parseStateJs as unknown as (text: string, ticket: string) => Raw;

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
const GATE_NO = /gate\s+(\w+)\s+said\s+no/gi;

export function toState(text: string, folder: string): State {
  const s = parseState(text, folder);
  const path = (v?: string) => (v ? expandHome(v.split(" ")[0]) : null);
  return {
    ticket: s.ticket ?? folder,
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
