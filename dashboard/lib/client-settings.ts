// The one reader and writer of settings.json for the client model: `clients.<account>.{repos[], maxParallel,
// autoIntake, onPrOpen.skill}` (the post-PR skill of every repo of the client), and, read only, the older per-repo
// `repos.<basename>.onPrOpen.skill`; and the Settings page's view of each account, with its Linear and Shortcut tokens
// (lib/secrets.ts). A read never throws: a missing or broken file, or a value of the wrong type, gives the defaults. A
// write is refused on a broken file, which is never overwritten. No write tells any session: the scheduler and the
// Leads read the file.
import { statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { listAccounts, repoAccounts } from "./accounts";
import { canSend } from "./auth";
import { boardsFrom } from "./boards";
import { createLinear } from "./linear";
import { expandHome, skillsRoot, workflowsRoot } from "./paths";
import {
  linearTokenStatus,
  removeLinearToken,
  removeShortcutToken,
  setLinearToken,
  setShortcutToken,
  shortcutTokenStatus,
  type TokenStatus,
  type Tracker,
  type Workspace,
} from "./secrets";
import { createShortcut } from "./shortcut";
import { readStates } from "./sources/states";

export type Client = { repos: string[]; maxParallel: number; autoIntake: boolean; onPrOpen: string | null };
export type ClientSettings = {
  client: (account: string) => Client;
  repoClient: Map<string, string>; // normalized repo path -> account
  onPrOpen: (repo: string) => string | null; // the older per-repo value only
  postPrSkill: (account: string, repo: string) => string | null; // the skill a Lead of this account and repo runs
};
export type Skill = { name: string; description: string };
export type RequestHeaders = Headers | Record<string, string>;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
// Own keys only: `__proto__` or `constructor` is never a client or a repo.
export const own = (o: Obj, key: string): Obj => (Object.hasOwn(o, key) && isObj(o[key]) ? (o[key] as Obj) : {});

export const settingsFile = () => join(workflowsRoot(), "settings.json");

// `~/www/app` and `/Users/dev/www/app/` are the same repo.
export const normRepo = (repo: string) => expandHome(repo).replace(/\/+$/, "");

// The skill goes into the Lead's prompt: a plain or plugin skill name, nothing else.
const SKILL = /^[a-z0-9][a-z0-9:_-]*$/;
export const skillOf = (onPrOpen: Obj) => (typeof onPrOpen.skill === "string" && SKILL.test(onPrOpen.skill) ? onPrOpen.skill : null);
// The read rules a client and a board share: the strings of a list, and a parallel limit (a positive integer, else 3).
export const strings = (v: unknown) => (Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : []);
export const maxParallelOf = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 3);

// settings.json's object, for a read: {} when it is missing or not a JSON object.
export async function readSettings(): Promise<Obj> {
  let file: unknown = null;
  try {
    file = JSON.parse(await readFile(settingsFile(), "utf8"));
  } catch {}
  return isObj(file) ? file : {};
}

export const readClientSettings = async (): Promise<ClientSettings> => clientSettingsFrom(await readSettings());

// The client model of a parsed settings.json (anything that is not an object reads as {}).
export function clientSettingsFrom(file: unknown): ClientSettings {
  const root = isObj(file) ? file : {};
  const clients = own(root, "clients");
  const repos = own(root, "repos");

  const client = (account: string): Client => {
    const c = own(clients, account);
    return {
      repos: strings(c.repos),
      maxParallel: maxParallelOf(c.maxParallel),
      autoIntake: c.autoIntake === true,
      onPrOpen: skillOf(own(c, "onPrOpen")),
    };
  };
  const onPrOpen = (repo: string) => skillOf(own(own(repos, basename(repo)), "onPrOpen"));
  const repoClient = new Map<string, string>();
  for (const account of Object.keys(clients)) for (const r of client(account).repos) repoClient.set(normRepo(r), account);

  return {
    client,
    repoClient,
    onPrOpen,
    // The account's skill; only an account with no `onPrOpen` key at all falls back to the repo's older value.
    postPrSkill: (account, repo) => (Object.hasOwn(own(clients, account), "onPrOpen") ? client(account).onPrOpen : onPrOpen(repo)),
  };
}

// The repos a request may name: every client's, every state file's and every board's (its default and remembered
// repos), normalized. A request never names another folder.
export async function knownRepos(): Promise<string[]> {
  const [file, states] = await Promise.all([readSettings(), readStates()]);
  const boards = boardsFrom(file).flatMap((b) => [...b.defaultRepos, ...Object.values(b.repos)].map(normRepo));
  return [...new Set([...clientSettingsFrom(file).repoClient.keys(), ...states.flatMap((s) => (s.repo ? [normRepo(s.repo)] : [])), ...boards])];
}

function unquote(v: string): string {
  if (/^".*"$/.test(v)) {
    try {
      return JSON.parse(v) as string;
    } catch {
      return v.slice(1, -1);
    }
  }
  return /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v;
}

// The top-level keys of a SKILL.md frontmatter. A value may go on over indented lines (a plain scalar, or a `>` / `|`
// block): they join into one line. Surrounding quotes are removed.
function frontmatter(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let key: string | null = null;
  for (const line of /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1].split(/\r?\n/) ?? []) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1];
      out[key] = /^[>|][-+0-9]*$/.test(kv[2].trim()) ? "" : kv[2].trim();
    } else if (key && (line.trim() === "" || /^\s/.test(line))) out[key] = `${out[key]} ${line.trim()}`.trim();
    else key = null;
  }
  for (const k of Object.keys(out)) out[k] = unquote(out[k]);
  return out;
}

// Every <root>/<dir>/SKILL.md (a symlinked dir is followed; a broken one, or a dir without SKILL.md, is skipped),
// sorted by name. The name is the frontmatter `name`, else the dir name; the first of two equal names wins.
export async function readSkills(): Promise<Skill[]> {
  const root = skillsRoot();
  let dirs: string[];
  try {
    dirs = await readdir(root);
  } catch {
    return [];
  }
  const found = await Promise.all(
    dirs
      .filter((d) => !d.startsWith("."))
      .sort()
      .map(async (dir) => {
        try {
          const fm = frontmatter(await readFile(join(root, dir, "SKILL.md"), "utf8"));
          return { name: fm.name || dir, description: fm.description ?? "" };
        } catch {
          return null;
        }
      }),
  );
  const skills = new Map<string, Skill>();
  for (const s of found) if (s && !skills.has(s.name)) skills.set(s.name, s);
  return [...skills.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// Writes a temp file in the same dir, then renames it over `path`: a reader sees the old file or the new one.
export async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, text, { flag: "wx" });
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

// ---------- writes ----------

export type SaveError = "forbidden" | "unknown_account" | "bad_input" | "invalid_settings" | "unknown_skill";

// ponytail: one write at a time in this process (every settings.json write shares it); another process writing
// settings.json at the same moment can still lose an update (a lock file if a second writer appears).
let queue: Promise<unknown> = Promise.resolve();

// settings.json's object for a write: {} when there is none; null when it is broken (not JSON, not an object, or its
// `clients`, `repos` or `boards` there but not an object), which no write overwrites.
export async function settingsForWrite(): Promise<Obj | null> {
  let file: unknown = {};
  try {
    file = JSON.parse(await readFile(settingsFile(), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return null;
  }
  return isObj(file) && [file.clients, file.repos, file.boards].every((v) => v === undefined || isObj(v)) ? file : null;
}

// Reads settings.json (settingsForWrite), lets `edit` change it and writes it back; a broken file is invalid_settings
// and stays as it is.
export function updateSettings(edit: (file: Obj) => Obj): Promise<{ ok: true } | { error: "invalid_settings" }> {
  const run = queue.then(async () => {
    const file = await settingsForWrite();
    if (!file) return { error: "invalid_settings" as const };
    await writeAtomic(settingsFile(), `${JSON.stringify(edit(file), null, 2)}\n`);
    return { ok: true as const };
  });
  queue = run.catch(() => {});
  return run;
}

export const isAccount = async (account: unknown) => typeof account === "string" && (await listAccounts()).some((a) => a.name === account);

// The fields a client and a board share, checked: onPrOpen an installed skill or null (saved as `{ skill }`),
// maxParallel an integer 1..10, autoIntake a boolean. Only the given ones.
export async function sharedFields(input: { maxParallel?: unknown; autoIntake?: unknown; onPrOpen?: unknown }): Promise<{ fields: Obj } | { error: "bad_input" | "unknown_skill" }> {
  const fields: Obj = {};
  const { maxParallel: n, autoIntake, onPrOpen: skill } = input;
  if (skill !== undefined) {
    if (skill !== null && (typeof skill !== "string" || !(await readSkills()).some((s) => s.name === skill))) return { error: "unknown_skill" };
    fields.onPrOpen = { skill };
  }
  if (n !== undefined) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 10) return { error: "bad_input" };
    fields.maxParallel = n;
  }
  if (autoIntake !== undefined) {
    if (typeof autoIntake !== "boolean") return { error: "bad_input" };
    fields.autoIntake = autoIntake;
  }
  return { fields };
}

// An absolute or ~/ path of an existing folder, normalized; null for anything else (`/`, the home, a file). A repo the
// account already has may stay even when its folder is gone: removing or adding another one must not fail on it.
export function repoPath(v: unknown, saved: string[]): string | null {
  if (typeof v !== "string" || !(v.startsWith("/") || v.startsWith("~/"))) return null;
  const path = normRepo(v);
  if (!path || path === normRepo(homedir())) return null;
  if (saved.includes(path)) return path;
  try {
    return statSync(path).isDirectory() ? path : null;
  } catch {
    return null;
  }
}

// Changes only the given fields of `clients.<account>`; every other key of the file stays (`repos` too). `onPrOpen`: an
// installed skill, or null for none.
export async function saveClient(input: {
  account: string;
  maxParallel?: number;
  autoIntake?: boolean;
  repos?: string[];
  onPrOpen?: string | null;
  headers: RequestHeaders;
}): Promise<{ ok: true } | { error: SaveError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await isAccount(input.account))) return { error: "unknown_account" };
  const shared = await sharedFields(input);
  if ("error" in shared) return shared;
  const { fields } = shared;
  const { repos } = input;
  if (repos !== undefined) {
    if (!Array.isArray(repos) || repos.length > 30) return { error: "bad_input" };
    const saved = (await readClientSettings()).client(input.account).repos.map(normRepo);
    const paths = repos.map((r) => repoPath(r, saved));
    if (paths.some((p) => p === null)) return { error: "bad_input" };
    fields.repos = [...new Set(paths)];
  }
  if (!Object.keys(fields).length) return { error: "bad_input" };
  return updateSettings((file) => {
    const clients = own(file, "clients");
    return { ...file, clients: { ...clients, [input.account]: { ...own(clients, input.account), ...fields } } };
  });
}

export type TokenError =
  | "forbidden"
  | "unknown_account"
  | "bad_input"
  | "linear_auth"
  | "linear_unavailable"
  | "shortcut_auth"
  | "shortcut_v4_token"
  | "shortcut_unavailable"
  | "secrets_file";
type TokenInput = { account: string; token: string; headers: RequestHeaders };
type Saved = { ok: true; workspace: string; last4: string | null } | { error: TokenError };

const STORE = {
  linear: { set: setLinearToken, remove: removeLinearToken, status: linearTokenStatus },
  shortcut: { set: setShortcutToken, remove: removeShortcutToken, status: shortcutTokenStatus },
};

// A token as the trackers take it: a string, trimmed, 1 to 512 characters, no whitespace or control character inside;
// null for anything else. The board writers (lib/board-settings.ts) share it.
export function tokenOf(v: unknown): string | null {
  const token = typeof v === "string" ? v.trim() : "";
  return !token || token.length > 512 || /[\s\u0000-\u001f\u007f]/.test(token) ? null : token;
}

// What a tracker's refusal of `token` means. Shortcut: only a 401 for a token that starts with `sct_` says it is a v4
// token, which the v3 API this uses does not take; the token's shape is never checked otherwise. The error is known by
// its name, not its class: a second copy of lib/linear.ts (a reloaded module) has a class of its own.
export function trackerError(tracker: Tracker, token: string, e: unknown): TokenError {
  const auth = e instanceof Error && e.name === (tracker === "linear" ? "LinearError" : "ShortcutError") && (e as { kind?: unknown }).kind === "auth";
  if (tracker === "linear") return auth ? "linear_auth" : "linear_unavailable";
  if (!auth) return "shortcut_unavailable";
  return token.startsWith("sct_") ? "shortcut_v4_token" : "shortcut_auth";
}

// The owner, the account and the token's shape first; then `check` asks the tracker for the token's workspace, and only
// a token it accepts is stored with it. The result carries the workspace's name and the last 4 characters, never the token.
async function saveToken(tracker: Tracker, input: TokenInput, check: (token: string) => Promise<Workspace | { error: TokenError }>): Promise<Saved> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await isAccount(input.account))) return { error: "unknown_account" };
  const token = tokenOf(input.token);
  if (!token) return { error: "bad_input" };
  const workspace = await check(token);
  if ("error" in workspace) return workspace;
  try {
    await STORE[tracker].set(input.account, token, workspace);
  } catch {
    return { error: "secrets_file" };
  }
  return { ok: true, workspace: workspace.name, last4: (await STORE[tracker].status(input.account)).last4 };
}

async function clearToken(tracker: Tracker, input: { account: string; headers: RequestHeaders }): Promise<{ ok: true } | { error: TokenError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await isAccount(input.account))) return { error: "unknown_account" };
  try {
    await STORE[tracker].remove(input.account);
  } catch {
    return { error: "secrets_file" };
  }
  return { ok: true };
}

// Checks the token with Linear (viewer) before it is stored with its workspace.
export const saveLinearToken = (input: TokenInput, deps: { createLinear: typeof createLinear } = { createLinear }) =>
  saveToken("linear", input, async (token) => {
    try {
      return (await deps.createLinear({ token }).viewer()).workspace;
    } catch (e) {
      return { error: trackerError("linear", token, e) };
    }
  });

// Checks the token with Shortcut (member) before it is stored with its workspace.
export const saveShortcutToken = (input: TokenInput, deps: { createShortcut: typeof createShortcut } = { createShortcut }) =>
  saveToken("shortcut", input, async (token) => {
    try {
      return (await deps.createShortcut({ token }).member()).workspace;
    } catch (e) {
      return { error: trackerError("shortcut", token, e) };
    }
  });

export const clearLinearToken = (input: { account: string; headers: RequestHeaders }) => clearToken("linear", input);
export const clearShortcutToken = (input: { account: string; headers: RequestHeaders }) => clearToken("shortcut", input);

// ---------- the Settings page ----------

// The repo a ticket of the account is planned in when nobody picks one (the Planejar of an assigned ticket): its first
// saved repo, else its only known repo (the repos of the state files that belong to the account). Null when it has
// none, or several and none saved: the Settings page saves one.
export async function intakeRepo(account: string): Promise<string | null> {
  const [settings, clientOf, states] = await Promise.all([readClientSettings(), repoAccounts(), readStates()]);
  const saved = settings.client(account).repos[0];
  if (saved) return normRepo(saved);
  const known = [...new Set(states.flatMap((s) => (s.repo ? [normRepo(s.repo)] : [])))].filter((r) => clientOf(r) === account);
  return known.length === 1 ? known[0] : null;
}

export type AccountSettings = {
  name: string;
  maxParallel: number;
  autoIntake: boolean;
  repos: { path: string; name: string }[];
  saved: string[]; // the repos of its settings entry: the ones a save can remove
  intakeRepo: string | null; // where auto intake and Planejar plan: the first saved repo, else the only repo (intakeRepo)
  // The saved skill (kept even when it is not installed any more); `legacy`: the repos still on an older per-repo value,
  // only while nothing is saved for the account.
  onPrOpen: { skill: string | null; legacy: { repo: string; skill: string }[] };
  linear: TokenStatus;
  shortcut: TokenStatus;
};

// Per account of this machine (listAccounts order): its settings, the repos it runs (its settings repos, then the state
// files' repos repoAccounts gives it), its post-PR skill, and its tokens' status; and the installed skills.
// Reads only.
export async function getClientSettings(): Promise<{ accounts: AccountSettings[]; skills: Skill[] }> {
  const [accounts, settings, clientOf, states, skills] = await Promise.all([listAccounts(), readClientSettings(), repoAccounts(), readStates(), readSkills()]);
  const stateRepos = [...new Set(states.flatMap((s) => (s.repo ? [normRepo(s.repo)] : [])))].sort();
  return {
    accounts: await Promise.all(
      accounts.map(async ({ name }) => {
        const c = settings.client(name);
        const saved = [...new Set(c.repos.map(normRepo))];
        const paths = [...new Set([...saved, ...stateRepos.filter((r) => clientOf(r) === name)])];
        return {
          name,
          maxParallel: c.maxParallel,
          autoIntake: c.autoIntake,
          repos: paths.map((path) => ({ path, name: basename(path) })),
          saved,
          intakeRepo: saved[0] ?? (paths.length === 1 ? paths[0] : null),
          onPrOpen: {
            skill: c.onPrOpen,
            // With no skill saved, postPrSkill is the repo's older value only when the account has no `onPrOpen` key.
            legacy: c.onPrOpen ? [] : paths.flatMap((path) => {
              const skill = settings.postPrSkill(name, path);
              return skill ? [{ repo: basename(path), skill }] : [];
            }),
          },
          linear: await linearTokenStatus(name),
          shortcut: await shortcutTokenStatus(name),
        };
      }),
    ),
    skills,
  };
}
