// Token usage from the Claude Code transcripts: <home>/projects/<project>/<session>.jsonl and
// <home>/projects/<project>/<session>/subagents/agent-*.jsonl, for every home in claudeHomes().
// Each file is streamed line by line and kept in memory until its mtime or size changes.
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { accountName, claudeHomes } from "../paths";
import { costOf } from "../pricing";

export type Role = "lead" | "cto" | "other";

export type UsageRow = {
  id: string; // message.id + requestId: one API response
  at: Date;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cost: number;
  agent: string; // attributionAgent, else the session role
  role: Role;
  skill: string | null;
  ticket: string | null;
  cwd: string | null;
  sessionId: string | null;
  account: string; // the account of the Claude home (lib/accounts.ts)
};

type Session = { role: Role; ticket: string | null };

const LEAD = /State file:\s*\S*claude-workflows\/([^/\s]+)\/state\.md/;
const CTO = /<command-name>\/(?:jidoka|cto)<\/command-name>/;

// The lines of a JSONL file that contain `marker`, streamed. Only those lines are decoded: the
// transcripts are mostly tool results, and skipping them by bytes is what keeps the first load fast.
export async function* linesWith(file: string, marker: string): AsyncGenerator<string> {
  const mark = Buffer.from(marker);
  const stream = createReadStream(file, { highWaterMark: 1 << 20 });
  let parts: Buffer[] = [];
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const nl = chunk.lastIndexOf(10);
      if (nl < 0) {
        parts.push(chunk);
        continue;
      }
      const buf = parts.length ? Buffer.concat([...parts, chunk]) : chunk;
      const end = buf.length - chunk.length + nl; // the last newline in buf
      for (let from = 0; ; ) {
        const hit = buf.indexOf(mark, from);
        if (hit < 0 || hit > end) break;
        const stop = buf.indexOf(10, hit);
        yield buf.toString("utf8", buf.lastIndexOf(10, hit) + 1, stop);
        from = stop + 1;
      }
      parts = end + 1 < buf.length ? [buf.subarray(end + 1)] : [];
    }
    const tail = Buffer.concat(parts);
    if (tail.includes(mark)) yield tail.toString("utf8");
  } finally {
    stream.destroy();
  }
}

// The role of a session, from its first user messages. The head of a file never changes, so it is kept by path.
const sessions = new Map<string, Session>();
async function sessionOf(file: string): Promise<Session> {
  const hit = sessions.get(file);
  if (hit) return hit;
  let found: Session | null = null;
  let seen = 0;
  let texts = 0;
  try {
    for await (const line of linesWith(file, '"type":"user"')) {
      if (++seen > 50) break;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const c = o?.type === "user" ? o.message?.content : null;
      const text =
        typeof c === "string"
          ? c
          : Array.isArray(c)
            ? c.filter((b: { type?: string }) => b?.type === "text").map((b: { text?: string }) => b.text ?? "").join("\n")
            : "";
      if (!text) continue;
      const lead = LEAD.exec(text);
      if (lead) found = { role: "lead", ticket: lead[1] };
      else if (CTO.test(text)) found = { role: "cto", ticket: null };
      else if (++texts >= 3) found = { role: "other", ticket: null };
      if (found) break;
    }
  } catch {
    // missing or unreadable: an unknown session
  }
  if (found) sessions.set(file, found);
  return found ?? { role: "other", ticket: null };
}

let parsed = 0;
let skippedLines = 0;
// How many JSONL files were parsed since the process started.
export const parseCount = () => parsed;

async function parseFile(file: string, session: Session, account: string): Promise<UsageRow[]> {
  parsed++;
  const rows = new Map<string, UsageRow>();
  for await (const line of linesWith(file, '"type":"assistant"')) {
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      skippedLines++;
      continue;
    }
    const m = o?.message;
    const u = m?.usage;
    if (o?.type !== "assistant" || !u || typeof m.model !== "string") continue;
    const at = new Date(o.timestamp);
    if (Number.isNaN(at.getTime())) continue;
    // A response is written once per content block: the same message.id + requestId.
    const id = m.id && o.requestId ? `${m.id}:${o.requestId}` : `${file}:${o.uuid ?? rows.size}`;
    const tokens = {
      input: u.input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      cacheWrite5m: u.cache_creation?.ephemeral_5m_input_tokens ?? 0,
      cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens ?? 0,
    };
    const prev = rows.get(id);
    rows.set(id, {
      id,
      at: prev?.at ?? at,
      model: m.model,
      ...tokens,
      cost: costOf(m.model, tokens),
      agent: o.attributionAgent || prev?.agent || session.role,
      role: session.role,
      skill: o.attributionSkill ?? prev?.skill ?? null,
      ticket: session.ticket,
      cwd: o.cwd ?? null,
      sessionId: o.sessionId ?? null,
      account,
    });
  }
  return [...rows.values()];
}

export const subdirs = async (dir: string) => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

// Every transcript: [file, its session file, its account].
async function transcripts(): Promise<[string, string, string][]> {
  const out: [string, string, string][] = [];
  for (const home of claudeHomes()) {
    const account = accountName(home);
    const projects = join(home, "projects");
    for (const project of await subdirs(projects)) {
      if (!project.isDirectory()) continue;
      const dir = join(projects, project.name);
      for (const e of await subdirs(dir)) {
        if (e.isFile() && e.name.endsWith(".jsonl")) out.push([join(dir, e.name), join(dir, e.name), account]);
        else if (e.isDirectory()) {
          for (const a of await subdirs(join(dir, e.name, "subagents"))) {
            if (a.isFile() && a.name.startsWith("agent-") && a.name.endsWith(".jsonl"))
              out.push([join(dir, e.name, "subagents", a.name), join(dir, `${e.name}.jsonl`), account]);
          }
        }
      }
    }
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

const files = new Map<string, { key: string; rows: UsageRow[] }>();

// All usage rows, one per API response. `since`: skip files not written since then.
export async function readUsage({ since }: { since?: Date } = {}): Promise<UsageRow[]> {
  const list = await transcripts();
  const before = skippedLines;
  const perFile: UsageRow[][] = new Array(list.length);
  let next = 0;
  // ponytail: 8 files at a time; raise it if the first load is disk-bound rather than CPU-bound.
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      const [file, sessionFile, account] = list[i];
      try {
        const st = await stat(file);
        if (since && st.mtimeMs < since.getTime()) {
          perFile[i] = [];
          continue;
        }
        const key = `${st.mtimeMs}:${st.size}`;
        const hit = files.get(file);
        if (hit?.key === key) {
          perFile[i] = hit.rows;
          continue;
        }
        const rows = await parseFile(file, await sessionOf(sessionFile), account);
        files.set(file, { key, rows });
        perFile[i] = rows;
      } catch {
        perFile[i] = [];
      }
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  if (skippedLines > before) console.warn(`[usage] skipped ${skippedLines - before} broken JSONL lines`);
  // A resumed session repeats earlier responses in a new file: each response counts once.
  const seen = new Set<string>();
  return perFile.flat().filter((r) => !seen.has(r.id) && seen.add(r.id));
}
