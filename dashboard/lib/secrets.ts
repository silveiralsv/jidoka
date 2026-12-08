// The only module that touches the tracker token file: JIDOKA_SECRETS, else ~/.config/jidoka/secrets.json, outside the
// repository and the workflows root. Shape, per tracker (`linear`, `shortcut`): `{ "<tracker>": { "<account>":
// "<token>" }, "<tracker>Workspace": { "<account>": { "name", "urlKey" } } }`, the workspace of each token. A write of
// one tracker never changes the other's entries. The folder is 0700, the file 0600, and a file that group or others can
// read is refused. Nothing here logs, and no error carries a token.
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { expandHome } from "./paths";

export type TokenStatus = { set: boolean; last4: string | null; workspace: string | null; problem: "broken" | "permissions" | null };
export type Workspace = { name: string; urlKey: string };
export type Tracker = "linear" | "shortcut";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const ACCOUNT = /^[a-z0-9][a-z0-9_-]*$/;

export const secretsFile = () => expandHome(process.env.JIDOKA_SECRETS || join(homedir(), ".config", "jidoka", "secrets.json"));

// The file's object. Throws a fixed message: a JSON.parse error quotes the text, which holds tokens. A tracker map that
// is there but not an object breaks the whole file, for both trackers.
function parse(text: string): Obj {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    root = null;
  }
  if (!isObj(root) || (["linear", "shortcut"] as const).some((k) => root[k] !== undefined && !isObj(root[k]))) throw new Error("the secrets file is broken");
  return root;
}

// An own key only: `__proto__` or `constructor` is never an account.
const entry = (map: unknown, account: string) => (isObj(map) && Object.hasOwn(map, account) ? map[account] : undefined);
const workspaceOf = (v: unknown): Workspace | null =>
  isObj(v) && typeof v.name === "string" && typeof v.urlKey === "string" ? { name: v.name, urlKey: v.urlKey } : null;

// The account's token and workspace, or why there is none. The mode is checked on the open file, so it is the file
// that is read.
async function read(tracker: Tracker, account: string): Promise<{ token: string | null; workspace: Workspace | null; problem: TokenStatus["problem"] }> {
  const none = (problem: TokenStatus["problem"]) => ({ token: null, workspace: null, problem });
  let fh;
  try {
    fh = await open(secretsFile(), "r");
  } catch (e) {
    return none((e as NodeJS.ErrnoException).code === "ENOENT" ? null : "broken");
  }
  try {
    if ((await fh.stat()).mode & 0o077) return none("permissions");
    const root = parse(await fh.readFile("utf8"));
    const v = entry(root[tracker], account);
    if (v !== undefined && typeof v !== "string") return none("broken");
    return { token: v || null, workspace: workspaceOf(entry(root[`${tracker}Workspace`], account)), problem: null };
  } catch {
    return none("broken");
  } finally {
    await fh.close();
  }
}

// ponytail: one write at a time in this process; another process writing the file at the same moment can still lose
// an update (add a lock file if a second writer appears).
let queue: Promise<unknown> = Promise.resolve();

// Reads the file (none = empty), changes the tracker's `<tracker>` and `<tracker>Workspace` maps, and writes it to a temp
// file with mode 0600 that is renamed over it: a reader sees the old file or the new one, and a wider mode is gone. A
// broken file is never overwritten. `<tracker>Workspace` is written only when the file had it or it gains an entry.
function change(tracker: Tracker, edit: (tokens: Obj, workspaces: Obj) => void, create: boolean): Promise<void> {
  const run = queue.then(async () => {
    const file = secretsFile();
    const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null && !create) return;
    const root = parse(text ?? "{}");
    const wsKey = `${tracker}Workspace`;
    const tokens = { ...(isObj(root[tracker]) ? root[tracker] : {}) };
    const workspaces = { ...(isObj(root[wsKey]) ? root[wsKey] : {}) };
    edit(tokens, workspaces);
    const out = { ...root, [tracker]: tokens, ...(wsKey in root || Object.keys(workspaces).length ? { [wsKey]: workspaces } : {}) };

    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify(out, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  });
  queue = run.catch(() => {});
  return run;
}

// The token, and the workspace the tracker said it belongs to. Without a workspace, the account's old one goes: a new
// token may belong to another workspace.
async function setToken(tracker: Tracker, account: string, token: string, workspace?: Workspace): Promise<void> {
  if (!ACCOUNT.test(account)) throw new Error("invalid account name");
  const t = token.trim();
  if (!t) throw new Error("invalid token: empty");
  if (/[\s\u0000-\u001f\u007f]/.test(t)) throw new Error("invalid token: whitespace or control characters inside");
  if (t.length > 512) throw new Error("invalid token: more than 512 characters");
  if (workspace && (!workspace.name?.trim() || /[\u0000-\u001f\u007f]/.test(workspace.name) || !workspace.urlKey || /[\s/\u0000-\u001f\u007f]/.test(workspace.urlKey)))
    throw new Error("invalid workspace");
  await change(
    tracker,
    (tokens, workspaces) => {
      tokens[account] = t;
      if (workspace) workspaces[account] = { name: workspace.name, urlKey: workspace.urlKey };
      else delete workspaces[account];
    },
    true,
  );
}

async function removeToken(tracker: Tracker, account: string): Promise<void> {
  await change(
    tracker,
    (tokens, workspaces) => {
      delete tokens[account];
      delete workspaces[account];
    },
    false,
  );
}

// The workspace of the account's token; null with no usable token.
async function workspaceFor(tracker: Tracker, account: string): Promise<Workspace | null> {
  const { token, workspace } = await read(tracker, account);
  return token ? workspace : null;
}

// The only view of a token a screen gets: set, its last 4 characters when it has more than 4, and its workspace's name.
async function tokenStatus(tracker: Tracker, account: string): Promise<TokenStatus> {
  const { token, workspace, problem } = await read(tracker, account);
  return { set: !!token, last4: token && token.length > 4 ? token.slice(-4) : null, workspace: token ? (workspace?.name ?? null) : null, problem };
}

export const setLinearToken = (account: string, token: string, workspace?: Workspace) => setToken("linear", account, token, workspace);
export const removeLinearToken = (account: string) => removeToken("linear", account);
export const linearToken = async (account: string) => (await read("linear", account)).token;
export const linearWorkspace = (account: string) => workspaceFor("linear", account);
export const linearTokenStatus = (account: string) => tokenStatus("linear", account);

export const setShortcutToken = (account: string, token: string, workspace?: Workspace) => setToken("shortcut", account, token, workspace);
export const removeShortcutToken = (account: string) => removeToken("shortcut", account);
export const shortcutToken = async (account: string) => (await read("shortcut", account)).token;
export const shortcutWorkspace = (account: string) => workspaceFor("shortcut", account);
export const shortcutTokenStatus = (account: string) => tokenStatus("shortcut", account);

// The repository's bin folder: JIDOKA_BIN, else <cwd>/../bin, since the server and the scheduler both run in dashboard/.
// Not import.meta.url: a Next server bundle moves it.
const binDir = () => expandHome(process.env.JIDOKA_BIN || join(process.cwd(), "..", "bin"));

// The commands a session of this account runs at start to set its variables (openSession envFrom), from
// bin/jidoka-secret.mjs: LINEAR_API_KEY when the account has a usable Linear token, SHORTCUT_API_TOKEN when it has a
// usable Shortcut token. Never the token itself: a value would be in the hc command line, which herdr-core keeps and
// `ps` shows. No script at that path gives {}: a session without the variable beats a start command that points at nothing.
export async function sessionEnvFrom(account: string): Promise<Record<string, string[]>> {
  const script = join(binDir(), "jidoka-secret.mjs");
  const env: Record<string, string[]> = {};
  if (!existsSync(script)) return env;
  if (await linearToken(account)) env.LINEAR_API_KEY = [process.execPath, script, "linear", account];
  if (await shortcutToken(account)) env.SHORTCUT_API_TOKEN = [process.execPath, script, "shortcut", account];
  return env;
}
