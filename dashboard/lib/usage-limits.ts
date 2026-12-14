// The week and 5h limits of each account and the context of each session, from the files the status line command
// (bin/jidoka-statusline.mjs) writes: <workflows root>/.usage/<account>/<session>.json. Reads only.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { listAccounts } from "./accounts";
import { workflowsRoot } from "./paths";
import { cached } from "./sources/cached";

export type Window = { used: number; resetsAt: Date | null };
export type AccountLimits = { account: string; week: Window | null; fiveHour: Window | null; at: Date | null; stale: boolean };
export type SessionUsage = { account: string; context: number | null; transcript: string | null; terminal: string | null; at: Date };
export type TerminalSession = { account: string; session: string; transcript: string | null; configDir: string | null };

type RawWindow = { used: number; resetsAt: number | null };
type Entry = {
  account: string;
  session: string;
  at: number;
  transcript: string | null;
  terminal: string | null;
  configDir: string | null;
  context: number | null;
  week: RawWindow | null;
  fiveHour: RawWindow | null;
};

// No write for 5 min: the values may be old (AC13 allows at most 5 min of delay).
const STALE_MS = 5 * 60_000;
// The session ids the status line command accepts as file names.
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const rawWindow = (v: unknown): RawWindow | null => {
  const used = num((v as RawWindow | null)?.used);
  return used === null ? null : { used, resetsAt: num((v as RawWindow).resetsAt) };
};

// One file; throws (so it is skipped) when it is not JSON or has no numeric `at`.
function parse(text: string, account: string, session: string): Entry {
  const j = JSON.parse(text);
  const at = num(j?.at);
  if (at === null) throw new Error("no at");
  return {
    account,
    session,
    at,
    transcript: str(j.transcript),
    terminal: str(j.terminal),
    configDir: str(j.configDir),
    context: num(j.context),
    week: rawWindow(j.week),
    fiveHour: rawWindow(j.fiveHour),
  };
}

const usageDir = () => join(workflowsRoot(), ".usage");
const read = (account: string, session: string) =>
  cached(join(usageDir(), account, `${session}.json`), (text) => parse(text, account, session));

// The valid files of one account, newest `at` first.
// ponytail: every file is stat'ed on each call and files are never pruned; prune old sessions if .usage grows large.
async function entries(account: string): Promise<Entry[]> {
  let names: string[];
  try {
    names = await readdir(join(usageDir(), account));
  } catch {
    return [];
  }
  const sessions = names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).filter((s) => SAFE_ID.test(s));
  const found = await Promise.all(sessions.map((s) => read(account, s)));
  return found.filter((e): e is Entry => e !== null).sort((a, b) => b.at - a.at);
}

// A window whose reset time has passed was emptied by the reset: used 0, until a session writes the new values.
const windowAt = (w: RawWindow, now: number): Window => ({
  used: w.resetsAt !== null && w.resetsAt < now ? 0 : w.used,
  resetsAt: w.resetsAt === null ? null : new Date(w.resetsAt),
});

// One entry per account, sorted by name. Each window comes from the newest file that has it (a fresh session has no
// windows before its first reply); `at` and `stale` come from the newest file.
export async function readLimits(now = new Date()): Promise<AccountLimits[]> {
  const t = now.getTime();
  return Promise.all(
    (await listAccounts()).map(async ({ name }) => {
      const files = await entries(name);
      const newest = files[0];
      const pick = (k: "week" | "fiveHour") => {
        const w = files.find((f) => f[k])?.[k];
        return w ? windowAt(w, t) : null;
      };
      return {
        account: name,
        week: pick("week"),
        fiveHour: pick("fiveHour"),
        at: newest ? new Date(newest.at) : null,
        stale: !newest || t - newest.at > STALE_MS,
      };
    }),
  );
}

// The week use of each account in %, as a function: null for an account with no week window.
export function weekUsedOf(limits: AccountLimits[]): (account: string) => number | null {
  const week = new Map(limits.map((l) => [l.account, l.week?.used ?? null]));
  return (account) => week.get(account) ?? null;
}

// The same for the 5-hour window.
export function fiveHourUsedOf(limits: AccountLimits[]): (account: string) => number | null {
  const five = new Map(limits.map((l) => [l.account, l.fiveHour?.used ?? null]));
  return (account) => five.get(account) ?? null;
}

// The context of a session, from whichever account folder has its file.
export async function sessionUsage(sessionId: string): Promise<SessionUsage | null> {
  if (!SAFE_ID.test(sessionId)) return null;
  for (const { name } of await listAccounts()) {
    const e = await read(name, sessionId);
    if (e) return { account: name, context: e.context, transcript: e.transcript, terminal: e.terminal, at: new Date(e.at) };
  }
  return null;
}

// The session a Herdr terminal runs now: the newest file with that terminal, across accounts (/clear starts a new
// session in the same terminal).
export async function sessionOfTerminal(address: string): Promise<TerminalSession | null> {
  const all = (await Promise.all((await listAccounts()).map(({ name }) => entries(name)))).flat();
  const hit = all.filter((e) => e.terminal === address).sort((a, b) => b.at - a.at)[0];
  return hit ? { account: hit.account, session: hit.session, transcript: hit.transcript, configDir: hit.configDir } : null;
}
