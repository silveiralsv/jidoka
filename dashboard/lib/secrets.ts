// The only module that touches the Linear token file: JIDOKA_SECRETS, else ~/.config/jidoka/secrets.json, outside the
// repository and the workflows root. Shape: `{ "linear": { "<account>": "<token>" } }`. The folder is 0700, the file
// 0600, and a file that group or others can read is refused. Nothing here logs, and no error carries a token.
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { expandHome } from "./paths";

export type TokenStatus = { set: boolean; last4: string | null; problem: "broken" | "permissions" | null };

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

// The account's token, or why there is none. The mode is checked on the open file, so it is the file that is read.
async function read(account: string): Promise<{ token: string | null; problem: TokenStatus["problem"] }> {
  let fh;
  try {
    fh = await open(secretsFile(), "r");
  } catch (e) {
    return { token: null, problem: (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "broken" };
  }
  try {
    if ((await fh.stat()).mode & 0o077) return { token: null, problem: "permissions" };
    const { linear } = parse(await fh.readFile("utf8"));
    const v = Object.hasOwn(linear, account) ? linear[account] : undefined;
    if (v !== undefined && typeof v !== "string") return { token: null, problem: "broken" };
    return { token: v || null, problem: null };
  } catch {
    return { token: null, problem: "broken" };
  } finally {
    await fh.close();
  }
}

// ponytail: one write at a time in this process; another process writing the file at the same moment can still lose
// an update (add a lock file if a second writer appears).
let queue: Promise<unknown> = Promise.resolve();

// Reads the file (none = empty), changes its `linear` map, and writes it to a temp file with mode 0600 that is renamed
// over it: a reader sees the old file or the new one, and a wider mode is gone. A broken file is never overwritten.
function change(edit: (linear: Obj) => void, create: boolean): Promise<void> {
  const run = queue.then(async () => {
    const file = secretsFile();
    const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null && !create) return;
    const { root, linear } = parse(text ?? "{}");
    const next = { ...linear };
    edit(next);

    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tmp, `${JSON.stringify({ ...root, linear: next }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  });
  queue = run.catch(() => {});
  return run;
}

export async function setLinearToken(account: string, token: string): Promise<void> {
  if (!ACCOUNT.test(account)) throw new Error("invalid account name");
  const t = token.trim();
  if (!t) throw new Error("invalid token: empty");
  if (/[\s\u0000-\u001f\u007f]/.test(t)) throw new Error("invalid token: whitespace or control characters inside");
  if (t.length > 512) throw new Error("invalid token: more than 512 characters");
  await change((linear) => {
    linear[account] = t;
  }, true);
}

export async function removeLinearToken(account: string): Promise<void> {
  await change((linear) => {
    delete linear[account];
  }, false);
}

export async function linearToken(account: string): Promise<string | null> {
  return (await read(account)).token;
}

// The only view of a token a screen gets: set, and its last 4 characters when it has more than 4.
export async function linearTokenStatus(account: string): Promise<TokenStatus> {
  const { token, problem } = await read(account);
  return { set: !!token, last4: token && token.length > 4 ? token.slice(-4) : null, problem };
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
