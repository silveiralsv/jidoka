// The only module that touches the Linear token file: JIDOKA_SECRETS, else ~/.config/jidoka/secrets.json, outside the
// repository and the workflows root. Shape: `{ "linear": { "<account>": "<token>" }, "linearWorkspace": { "<account>":
// { "name", "urlKey" } } }`, the workspace of each token. The folder is 0700, the file 0600, and a file that group or
// others can read is refused. Nothing here logs, and no error carries a token.
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { expandHome } from "./paths";

export type TokenStatus = { set: boolean; last4: string | null; workspace: string | null; problem: "broken" | "permissions" | null };
export type Workspace = { name: string; urlKey: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const ACCOUNT = /^[a-z0-9][a-z0-9_-]*$/;

export const secretsFile = () => expandHome(process.env.JIDOKA_SECRETS || join(homedir(), ".config", "jidoka", "secrets.json"));

// The file's object and its `linear` map. Throws a fixed message: a JSON.parse error quotes the text, which holds tokens.
function parse(text: string): { root: Obj; linear: Obj } {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    root = null;
  }
  const linear = isObj(root) ? (root.linear === undefined ? {} : root.linear) : null;
  if (!isObj(root) || !isObj(linear)) throw new Error("the secrets file is broken");
  return { root, linear };
}

// An own key only: `__proto__` or `constructor` is never an account.
const entry = (map: unknown, account: string) => (isObj(map) && Object.hasOwn(map, account) ? map[account] : undefined);
const workspaceOf = (v: unknown): Workspace | null =>
  isObj(v) && typeof v.name === "string" && typeof v.urlKey === "string" ? { name: v.name, urlKey: v.urlKey } : null;

// The account's token and workspace, or why there is none. The mode is checked on the open file, so it is the file
// that is read.
async function read(account: string): Promise<{ token: string | null; workspace: Workspace | null; problem: TokenStatus["problem"] }> {
  const none = (problem: TokenStatus["problem"]) => ({ token: null, workspace: null, problem });
  let fh;
  try {
    fh = await open(secretsFile(), "r");
  } catch (e) {
    return none((e as NodeJS.ErrnoException).code === "ENOENT" ? null : "broken");
  }
  try {
    if ((await fh.stat()).mode & 0o077) return none("permissions");
    const { root, linear } = parse(await fh.readFile("utf8"));
    const v = entry(linear, account);
    if (v !== undefined && typeof v !== "string") return none("broken");
    return { token: v || null, workspace: workspaceOf(entry(root.linearWorkspace, account)), problem: null };
  } catch {
    return none("broken");
  } finally {
    await fh.close();
  }
}

// ponytail: one write at a time in this process; another process writing the file at the same moment can still lose
// an update (add a lock file if a second writer appears).
let queue: Promise<unknown> = Promise.resolve();

// Reads the file (none = empty), changes its `linear` and `linearWorkspace` maps, and writes it to a temp file with mode
// 0600 that is renamed over it: a reader sees the old file or the new one, and a wider mode is gone. A broken file is
// never overwritten. `linearWorkspace` is written only when the file had it or it gains an entry.
function change(edit: (linear: Obj, workspaces: Obj) => void, create: boolean): Promise<void> {
  const run = queue.then(async () => {
    const file = secretsFile();
    const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null && !create) return;
    const { root, linear } = parse(text ?? "{}");
    const next = { ...linear };
    const workspaces = { ...(isObj(root.linearWorkspace) ? root.linearWorkspace : {}) };
    edit(next, workspaces);
    const out = { ...root, linear: next, ...("linearWorkspace" in root || Object.keys(workspaces).length ? { linearWorkspace: workspaces } : {}) };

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

// The token, and the workspace Linear said it belongs to. Without a workspace, the account's old one goes: a new token
// may belong to another workspace.
export async function setLinearToken(account: string, token: string, workspace?: Workspace): Promise<void> {
  if (!ACCOUNT.test(account)) throw new Error("invalid account name");
  const t = token.trim();
  if (!t) throw new Error("invalid token: empty");
  if (/[\s\u0000-\u001f\u007f]/.test(t)) throw new Error("invalid token: whitespace or control characters inside");
  if (t.length > 512) throw new Error("invalid token: more than 512 characters");
  if (workspace && (!workspace.name?.trim() || /[\u0000-\u001f\u007f]/.test(workspace.name) || !workspace.urlKey || /[\s/\u0000-\u001f\u007f]/.test(workspace.urlKey)))
    throw new Error("invalid workspace");
  await change((linear, workspaces) => {
    linear[account] = t;
    if (workspace) workspaces[account] = { name: workspace.name, urlKey: workspace.urlKey };
    else delete workspaces[account];
  }, true);
}

export async function removeLinearToken(account: string): Promise<void> {
  await change((linear, workspaces) => {
    delete linear[account];
    delete workspaces[account];
  }, false);
}

export async function linearToken(account: string): Promise<string | null> {
  return (await read(account)).token;
}

// The workspace of the account's token; null with no usable token.
export async function linearWorkspace(account: string): Promise<Workspace | null> {
  const { token, workspace } = await read(account);
  return token ? workspace : null;
}

// The only view of a token a screen gets: set, its last 4 characters when it has more than 4, and its workspace's name.
export async function linearTokenStatus(account: string): Promise<TokenStatus> {
  const { token, workspace, problem } = await read(account);
  return { set: !!token, last4: token && token.length > 4 ? token.slice(-4) : null, workspace: token ? (workspace?.name ?? null) : null, problem };
}

// The repository's bin folder: JIDOKA_BIN, else <cwd>/../bin, since the server and the scheduler both run in dashboard/.
// Not import.meta.url: a Next server bundle moves it.
const binDir = () => expandHome(process.env.JIDOKA_BIN || join(process.cwd(), "..", "bin"));

// The commands a session of this account runs at start to set its variables (openSession envFrom): LINEAR_API_KEY from
// bin/jidoka-secret.mjs when the account has a usable token. Never the token itself: a value would be in the hc command
// line, which herdr-core keeps and `ps` shows. No script at that path gives {}: a session without the variable beats a
// start command that points at nothing.
export async function sessionEnvFrom(account: string): Promise<Record<string, string[]>> {
  const script = join(binDir(), "jidoka-secret.mjs");
  if (!existsSync(script) || !(await linearToken(account))) return {};
  return { LINEAR_API_KEY: [process.execPath, script, "linear", account] };
}
