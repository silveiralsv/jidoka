// The only module that touches the tracker token file: JIDOKA_SECRETS, else ~/.config/jidoka/secrets.json, outside the
// repository and the workflows root. Shape, per tracker (`linear`, `shortcut`): `{ "<tracker>": { "<account>":
// "<token>" }, "<tracker>Workspace": { "<account>": { "name", "urlKey" } } }`, the workspace of each token; and per
// board, `{ "boards": { "<id>": { "<tracker>": { "token", "workspace": { "name", "urlKey" } } } } }`. A write of one
// tracker never changes the other's entries, a board write never changes the per-account maps, and the reverse. The
// folder is 0700, the file 0600, and a file that group or others can read is refused. Nothing here logs, and no error
// carries a token.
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
const BOARD = /^[a-z0-9][a-z0-9-]*$/; // the same rule as a board id of settings.json (lib/boards.ts)
const TRACKERS: readonly string[] = ["linear", "shortcut"];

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
// A value that is there must be an object: anything else breaks the file.
const objOr = (v: unknown): Obj | undefined => {
  if (v === undefined || isObj(v)) return v;
  throw new Error("the secrets file is broken");
};

type Entry = { token: string | null; workspace: Workspace | null; problem: TokenStatus["problem"] };

// The token and workspace `pick` takes from the file's object, or why there is none (`pick` throws on a broken entry).
// The mode is checked on the open file, so it is the file that is read.
async function load(pick: (root: Obj) => { token?: unknown; workspace?: unknown }): Promise<Entry> {
  const none = (problem: TokenStatus["problem"]) => ({ token: null, workspace: null, problem });
  let fh;
  try {
    fh = await open(secretsFile(), "r");
  } catch (e) {
    return none((e as NodeJS.ErrnoException).code === "ENOENT" ? null : "broken");
  }
  try {
    if ((await fh.stat()).mode & 0o077) return none("permissions");
    const { token, workspace } = pick(parse(await fh.readFile("utf8")));
    if (token !== undefined && typeof token !== "string") return none("broken");
    return { token: token || null, workspace: workspaceOf(workspace), problem: null };
  } catch {
    return none("broken");
  } finally {
    await fh.close();
  }
}

// The account's token and workspace.
const read = (tracker: Tracker, account: string) =>
  load((root) => ({ token: entry(root[tracker], account), workspace: entry(root[`${tracker}Workspace`], account) }));

// boards.<board>.<tracker>: a `boards`, board or tracker entry that is there but not an object breaks the file. A name
// that is not a board id (`__proto__`) is never a board.
const readBoard = (tracker: Tracker, board: string) =>
  load((root) => {
    const boards = objOr(entry(root, "boards"));
    const t = BOARD.test(board) ? objOr(entry(objOr(entry(boards, board)), tracker)) : undefined;
    return { token: t?.token, workspace: t?.workspace };
  });

// ponytail: one write at a time in this process; another process writing the file at the same moment can still lose
// an update (add a lock file if a second writer appears).
let queue: Promise<unknown> = Promise.resolve();

// Reads the file (none = empty), lets `edit` give its new object, and writes it to a temp file with mode 0600 that is
// renamed over it: a reader sees the old file or the new one, and a wider mode is gone. A broken file is never
// overwritten, and an `edit` that throws writes nothing. With no file and `create` false, nothing happens.
function rewrite(edit: (root: Obj) => Obj, create: boolean): Promise<void> {
  const run = queue.then(async () => {
    const file = secretsFile();
    const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null && !create) return;
    const out = edit(parse(text ?? "{}"));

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

// Changes the tracker's `<tracker>` and `<tracker>Workspace` maps. `<tracker>Workspace` is written only when the file
// had it or it gains an entry.
function change(tracker: Tracker, edit: (tokens: Obj, workspaces: Obj) => void, create: boolean): Promise<void> {
  return rewrite((root) => {
    const wsKey = `${tracker}Workspace`;
    const tokens = { ...(isObj(root[tracker]) ? root[tracker] : {}) };
    const workspaces = { ...(isObj(root[wsKey]) ? root[wsKey] : {}) };
    edit(tokens, workspaces);
    return { ...root, [tracker]: tokens, ...(wsKey in root || Object.keys(workspaces).length ? { [wsKey]: workspaces } : {}) };
  }, create);
}

// A token as it is stored: trimmed, at most 512 characters, no whitespace or control character inside. The messages are
// fixed: none carries the token.
function cleanToken(token: unknown): string {
  const t = typeof token === "string" ? token.trim() : "";
  if (!t) throw new Error("invalid token: empty");
  if (/[\s\u0000-\u001f\u007f]/.test(t)) throw new Error("invalid token: whitespace or control characters inside");
  if (t.length > 512) throw new Error("invalid token: more than 512 characters");
  return t;
}

// A workspace as it is stored: a name with no control character, a urlKey with no whitespace, `/` or control character.
function cleanWorkspace(w: unknown): Workspace {
  const ws = workspaceOf(w);
  if (!ws || !ws.name.trim() || /[\u0000-\u001f\u007f]/.test(ws.name) || !ws.urlKey || /[\s/\u0000-\u001f\u007f]/.test(ws.urlKey)) throw new Error("invalid workspace");
  return ws;
}

// The token, and the workspace the tracker said it belongs to. Without a workspace, the account's old one goes: a new
// token may belong to another workspace.
async function setToken(tracker: Tracker, account: string, token: string, workspace?: Workspace): Promise<void> {
  if (!ACCOUNT.test(account)) throw new Error("invalid account name");
  const t = cleanToken(token);
  const ws = workspace && cleanWorkspace(workspace);
  await change(
    tracker,
    (tokens, workspaces) => {
      tokens[account] = t;
      if (ws) workspaces[account] = ws;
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

// The workspace of a token; null with no usable token.
const workspaceFor = async (e: Promise<Entry>): Promise<Workspace | null> => {
  const { token, workspace } = await e;
  return token ? workspace : null;
};

// The only view of a token a screen gets: set, its last 4 characters when it has more than 4, and its workspace's name.
async function tokenStatus(e: Promise<Entry>): Promise<TokenStatus> {
  const { token, workspace, problem } = await e;
  return { set: !!token, last4: token && token.length > 4 ? token.slice(-4) : null, workspace: token ? (workspace?.name ?? null) : null, problem };
}

export const setLinearToken = (account: string, token: string, workspace?: Workspace) => setToken("linear", account, token, workspace);
export const removeLinearToken = (account: string) => removeToken("linear", account);
export const linearToken = async (account: string) => (await read("linear", account)).token;
export const linearWorkspace = (account: string) => workspaceFor(read("linear", account));
export const linearTokenStatus = (account: string) => tokenStatus(read("linear", account));

export const setShortcutToken = (account: string, token: string, workspace?: Workspace) => setToken("shortcut", account, token, workspace);
export const removeShortcutToken = (account: string) => removeToken("shortcut", account);
export const shortcutToken = async (account: string) => (await read("shortcut", account)).token;
export const shortcutWorkspace = (account: string) => workspaceFor(read("shortcut", account));
export const shortcutTokenStatus = (account: string) => tokenStatus(read("shortcut", account));

// ---------- boards ----------

// Changes `boards` with `edit`; `boards` is written only when the file had it or it gains an entry.
function changeBoards(edit: (boards: Obj, root: Obj) => void, create: boolean): Promise<void> {
  return rewrite((root) => {
    const boards = { ...objOr(entry(root, "boards")) };
    edit(boards, root);
    return { ...root, ...("boards" in root || Object.keys(boards).length ? { boards } : {}) };
  }, create);
}

// boards.<board>.<tracker> = { token, workspace }, every part checked first: a bad one throws and nothing is written.
function putBoardToken(boards: Obj, board: string, tracker: string, token: unknown, workspace: unknown) {
  if (!BOARD.test(board)) throw new Error("invalid board id");
  if (!TRACKERS.includes(tracker)) throw new Error("invalid tracker");
  const value = { token: cleanToken(token), workspace: cleanWorkspace(workspace) };
  boards[board] = { ...objOr(entry(boards, board)), [tracker]: value };
}

// The board's token of a tracker, with the workspace the tracker said it belongs to; it replaces the board's former one.
// Every argument is checked at run time (a server action may pass anything): a tracker other than linear or shortcut,
// or no workspace, throws.
export const setBoardToken = (board: string, tracker: Tracker | string, token: string, workspace: Workspace | undefined) =>
  changeBoards((boards) => putBoardToken(boards, board, tracker, token, workspace), true);

// Copies each account's token of a tracker, with its workspace, to a board, in one write: one that is missing or bad
// writes nothing. The tokens never leave this module (the board migration, lib/board-migrate.ts).
export const copyTokensToBoards = (items: { board: string; tracker: Tracker; account: string }[]) =>
  changeBoards((boards, root) => {
    for (const { board, tracker, account } of items)
      putBoardToken(boards, board, tracker, entry(root[tracker], account), entry(root[`${tracker}Workspace`], account));
  }, true);

// Removes the board's token of a tracker; a board left with no tracker is dropped. No file: nothing.
export const removeBoardToken = (board: string, tracker: Tracker) =>
  changeBoards((boards) => {
    const kept = { ...objOr(entry(boards, board)) };
    delete kept[tracker];
    if (Object.keys(kept).length) boards[board] = kept;
    else delete boards[board];
  }, false);

export const boardToken = async (board: string, tracker: Tracker) => (await readBoard(tracker, board)).token;
export const boardWorkspace = (board: string, tracker: Tracker) => workspaceFor(readBoard(tracker, board));
export const boardTokenStatus = (board: string, tracker: Tracker) => tokenStatus(readBoard(tracker, board));

// Why the whole file cannot be used, or null (no file is fine): what a job over every entry (the board migration)
// checks before it writes anything.
export async function secretsProblem(): Promise<TokenStatus["problem"]> {
  const pick = (root: Obj) => {
    objOr(entry(root, "boards"));
    return {};
  };
  return (await load(pick)).problem;
}

// A byte copy of the file next to it, `<file>.bak-<suffix>`, mode 0600, never over an existing one. No file: nothing.
export async function backupSecrets(suffix: string): Promise<void> {
  const file = secretsFile();
  const bytes = await readFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (bytes) await writeFile(`${file}.bak-${suffix}`, bytes, { flag: "wx", mode: 0o600 });
}

// The repository's bin folder: JIDOKA_BIN, else <cwd>/../bin, since the server and the scheduler both run in dashboard/.
// Not import.meta.url: a Next server bundle moves it.
const binDir = () => expandHome(process.env.JIDOKA_BIN || join(process.cwd(), "..", "bin"));

// The commands a session of this account runs at start to set its variables (openSession envFrom), from
// bin/jidoka-secret.mjs: LINEAR_API_KEY when the account has a usable Linear token, SHORTCUT_API_TOKEN when it has a
// usable Shortcut token. The token of the account's board (settings.json `boards`) goes first; a board with no token of
// a tracker leaves the account's own, as the script does. Never the token itself: a value would be in the hc command
// line, which herdr-core keeps and `ps` shows. No script at that path gives {}: a session without the variable beats a
// start command that points at nothing.
export async function sessionEnvFrom(account: string): Promise<Record<string, string[]>> {
  const script = join(binDir(), "jidoka-secret.mjs");
  const env: Record<string, string[]> = {};
  if (!existsSync(script)) return env;
  // Loaded here: lib/boards reads settings.json through lib/client-settings, which imports this module.
  const { boardOf, listBoards } = await import("./boards");
  const board = boardOf(account, await listBoards());
  const has = async (tracker: Tracker) => !!((board && (await boardToken(board.id, tracker))) || (await read(tracker, account)).token);
  if (await has("linear")) env.LINEAR_API_KEY = [process.execPath, script, "linear", account];
  if (await has("shortcut")) env.SHORTCUT_API_TOKEN = [process.execPath, script, "shortcut", account];
  return env;
}
