// The settings side of a board (RF6, RF7): settings.json `boards.<id> = { name, accounts: string[], autoIntake,
// maxParallel, onPrOpen: { skill }, repos: { "<source>:<scope>": "<path>" }, defaultRepos: string[], orgs: string[],
// home: string | null }`, next to the per-account `clients` (lib/client-settings.ts), with its file rules: a read never
// throws (a missing or broken file gives no board, a value of the wrong type its default), a write is the owner's only,
// keeps every other key, and is refused on a broken file, which is never overwritten. An account is in one board at
// most. A board's tokens are in the secrets file (lib/secrets.ts). The scheduler, the notifications, planTask and the
// Settings page read them.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  isAccount,
  isObj,
  maxParallelOf,
  own,
  readSettings,
  repoPath,
  settingsForWrite,
  sharedFields,
  skillOf,
  strings,
  updateSettings,
  type Obj,
  type RequestHeaders,
} from "./client-settings";
import { canSend } from "./auth";
import { removeBoardToken, type Tracker } from "./secrets";
import { STEPS, type Step } from "./board-columns";
import type { Run } from "./sources/run";

export type Board = {
  id: string;
  name: string;
  accounts: string[];
  autoIntake: boolean;
  accountFailover: boolean; // on unless settings.json says false: a session at its account's spend limit moves to the board's next account
  maxParallel: number;
  onPrOpen: string | null;
  repos: Record<string, string>; // "<source>:<scope>" -> the repo a ticket of that team or project is planned in
  defaultRepos: string[];
  // An org board (`home` set): its repos are the checkouts of `home` whose GitHub origin is one of `orgs` (reposOf), and
  // the Planner picks one per ticket; `repos` and `defaultRepos` are left aside. Without `home`: today's rules.
  orgs: string[];
  home: string | null;
  // Since when jidoka moves this board's tickets to the column of the work (runner/board.ts); left out: it never
  // writes to the tracker. settings.json `moveBoard: "<ISO time>"`.
  moveBoard?: Date;
  // The columns a team's tickets move to, by name, when the default choice (lib/board-columns.ts) is not the board's:
  // settings.json `columns: { "<team>": { "start", "review", "merged" } }`. Left out: none.
  columns?: Record<string, Partial<Record<Step, string>>>;
};
export type BoardError = "forbidden" | "bad_input" | "unknown_account" | "unknown_skill" | "unknown_board" | "account_taken" | "invalid_settings";
type Result = Promise<{ ok: true } | { error: BoardError }>;

const ID = /^[a-z0-9][a-z0-9-]*$/;
const ORG = /^[A-Za-z0-9][A-Za-z0-9-]*$/; // a GitHub organization or user name

// The boards of a parsed settings.json, ordered by name. An entry that is not an object, has no name or whose id is not
// an id is skipped; own keys only, so `__proto__` is never a board. Values are kept as written.
export function boardsFrom(file: unknown): Board[] {
  const boards = own(isObj(file) ? file : {}, "boards");
  return Object.keys(boards)
    .flatMap((id) => {
      const b = boards[id];
      if (!ID.test(id) || !isObj(b) || typeof b.name !== "string" || !b.name) return [];
      const repos = isObj(b.repos) ? Object.entries(b.repos).filter((e): e is [string, string] => typeof e[1] === "string") : [];
      return [
        {
          id,
          name: b.name,
          accounts: strings(b.accounts),
          autoIntake: b.autoIntake === true,
          accountFailover: b.accountFailover !== false,
          maxParallel: maxParallelOf(b.maxParallel),
          onPrOpen: skillOf(own(b, "onPrOpen")),
          repos: Object.fromEntries(repos),
          defaultRepos: strings(b.defaultRepos),
          orgs: strings(b.orgs),
          home: typeof b.home === "string" ? b.home : null,
          ...(typeof b.moveBoard === "string" && !Number.isNaN(Date.parse(b.moveBoard)) ? { moveBoard: new Date(b.moveBoard) } : {}),
          ...(isObj(b.columns) ? { columns: columnsOf(b.columns) } : {}),
        },
      ];
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// `columns` as written, keeping only the three steps with a string name.
const columnsOf = (v: Obj): NonNullable<Board["columns"]> =>
  Object.fromEntries(
    Object.keys(v)
      .filter((team) => isObj(v[team]))
      .map((team) => [team, Object.fromEntries(STEPS.flatMap((step) => (typeof (v[team] as Obj)[step] === "string" ? [[step, (v[team] as Obj)[step] as string]] : [])))]),
  );

export const listBoards = async (): Promise<Board[]> => boardsFrom(await readSettings());

export const boardOf = (account: string, boards: Board[]): Board | null => boards.find((b) => b.accounts.includes(account)) ?? null;

// A board id from a name: accents dropped, lowercase, every run of other characters one `-`, none at the ends.
export const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// `base`, else `base-2`, `base-3`... the first id not taken.
export function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

// ---------- pure rules ----------

// The account a new ticket of the board goes to: the one with the most room in its tightest limit, the week or the 5
// hours (`weekUsed` and `fiveHourUsed` are the percent used; unknown counts as 0), a tie to the board's order. An
// account at 100% or more of its week is never picked. One with only its 5 hours full is picked last: its session
// waits for the reset and continues by itself (runner/failover.ts).
export function pickAccount(board: Board, weekUsed: (account: string) => number | null, fiveHourUsed: (account: string) => number | null = () => null): string | null {
  let best: string | null = null;
  let least = Infinity;
  for (const account of board.accounts) {
    const week = weekUsed(account) ?? 0;
    if (week >= 100) continue;
    const used = Math.max(week, fiveHourUsed(account) ?? 0);
    if (used < least) [best, least] = [account, used];
  }
  return best;
}

// The account a new Lead of a repo runs on. The repo's own account (`clientOf`) only says which board the repo is on:
// the Lead goes to that board's account with the most weekly limit left (pickAccount), the same rule as a new ticket.
// With every account of the board at its limit the repo's own account stays, so the work order waits on
// `account_limit`. A repo whose account is on no board keeps that account. A repo no account ran yet goes to the board
// whose found repos (`found`: reposOf per board id) list it.
export const boardClientOf =
  (clientOf: (repo: string | null) => string | null, boards: Board[], weekUsed: (account: string) => number | null, found: Record<string, { path: string }[]> = {}, fiveHourUsed?: (account: string) => number | null) =>
  (repo: string | null): string | null => {
    const own = clientOf(repo);
    const board = own ? boardOf(own, boards) : repo ? boards.find((b) => found[b.id]?.some((r) => r.path === repo)) : null;
    return board ? (pickAccount(board, weekUsed, fiveHourUsed) ?? own) : own;
  };

// GitHub's https and ssh origin forms; the owner is group 1.
const GITHUB = /^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+)\/[^/]+$/i;

// The repos of an org board: the direct subfolders of `home` that are main checkouts (a `.git` folder; a linked
// worktree has a `.git` file) whose GitHub origin owner is one of `orgs`, in any case; `org` is the board's spelling.
// Sorted by name. Model-free and read-only: one `git remote get-url origin` per checkout through `run`; a folder that
// fails is skipped. No home, no orgs or a missing home: [].
export async function reposOf(board: Board, deps: { run: Run }): Promise<{ name: string; path: string; org: string }[]> {
  const { home, orgs } = board;
  if (!home || !orgs.length) return [];
  const dirs = await readdir(home, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    dirs
      .filter((d) => d.isDirectory())
      .map(async (d) => {
        const path = join(home, d.name);
        if (!(await stat(join(path, ".git")).then((s) => s.isDirectory(), () => false))) return [];
        const origin = await deps.run("git", ["-C", path, "remote", "get-url", "origin"]).catch(() => "");
        const owner = GITHUB.exec(origin.trim())?.[1]?.toLowerCase();
        const org = orgs.find((o) => o.toLowerCase() === owner);
        return org ? [{ name: d.name, path, org }] : [];
      }),
  );
  return found.flat().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const repoKey = (source: Tracker, scope: string) => `${source}:${scope}`;

// The repo remembered for a team or project of the board, else the board's only default repo, else null.
export const repoFor = (board: Board, key: string): string | null =>
  Object.hasOwn(board.repos, key) ? board.repos[key] : board.defaultRepos.length === 1 ? board.defaultRepos[0] : null;

// The team or project a ticket's repo is remembered for: a Linear issue's team key, a Shortcut story's epic number
// (`sc-epic-7` -> "7"), else `*`.
export const scopeOf = (t: { team?: string; epic?: string | null }) => t.team ?? (t.epic ? t.epic.replace(/^sc-epic-/, "") : "*");

// ---------- writes ----------

// settings.json for a write and its boards, or invalid_settings.
async function current(): Promise<{ file: Obj; boards: Board[] } | { error: "invalid_settings" }> {
  const file = await settingsForWrite();
  return file ? { file, boards: boardsFrom(file) } : { error: "invalid_settings" };
}

// A non-empty list of accounts of this machine that no board of `others` has, without repeats.
async function accountsOf(v: unknown, others: Board[]): Promise<string[] | { error: BoardError }> {
  if (!Array.isArray(v) || !v.length) return { error: "bad_input" };
  for (const account of v) if (!(await isAccount(account))) return { error: "unknown_account" };
  if (v.some((account) => boardOf(account, others))) return { error: "account_taken" };
  return [...new Set(v as string[])];
}

// Changes boards.<id> with `edit`; every other key of the file stays.
const updateBoard = (id: string, edit: (board: Obj) => Obj) =>
  updateSettings((file) => {
    const boards = own(file, "boards");
    return { ...file, boards: { ...boards, [id]: edit(own(boards, id)) } };
  });

// The name and the accounts of a new board, checked as createBoard checks them; nothing is written.
export async function newBoardInput(input: { name: unknown; accounts: unknown }): Promise<{ name: string; accounts: string[] } | { error: BoardError }> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!slug(name)) return { error: "bad_input" };
  const read = await current();
  if ("error" in read) return read;
  const accounts = await accountsOf(input.accounts, read.boards);
  return "error" in accounts ? accounts : { name, accounts };
}

// A new board with the defaults; its id is the slug of the name, made unique.
export async function createBoard(input: { name: string; accounts: string[]; headers: RequestHeaders }): Promise<{ ok: true; id: string } | { error: BoardError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const checked = await newBoardInput(input);
  if ("error" in checked) return checked;
  const { name, accounts } = checked;
  let id = "";
  const saved = await updateSettings((file) => {
    const boards = own(file, "boards");
    id = uniqueId(slug(name), new Set(Object.keys(boards)));
    return { ...file, boards: { ...boards, [id]: { name, accounts, autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] } } };
  });
  return "error" in saved ? saved : { ok: true, id };
}

// Changes only the given fields of boards.<id>; a rename keeps the id.
export async function saveBoard(input: {
  id: string;
  name?: string;
  accounts?: string[];
  autoIntake?: boolean;
  accountFailover?: boolean;
  moveBoard?: boolean; // on: jidoka moves the board's tickets from now on
  maxParallel?: number;
  onPrOpen?: string | null;
  orgs?: string[];
  home?: string | null;
  headers: RequestHeaders;
}): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const read = await current();
  if ("error" in read) return read;
  if (!read.boards.some((b) => b.id === input.id)) return { error: "unknown_board" };
  const shared = await sharedFields(input);
  if ("error" in shared) return shared;
  const { fields } = shared;
  if (input.accountFailover !== undefined) {
    if (typeof input.accountFailover !== "boolean") return { error: "bad_input" };
    fields.accountFailover = input.accountFailover;
  }
  if (input.moveBoard !== undefined) {
    if (typeof input.moveBoard !== "boolean") return { error: "bad_input" };
    // The time it was turned on stays while it is on: a pull request merged before it never moves its ticket.
    const before = read.boards.find((b) => b.id === input.id)?.moveBoard;
    fields.moveBoard = input.moveBoard ? (before ?? new Date()).toISOString() : false;
  }
  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) return { error: "bad_input" };
    fields.name = name;
  }
  if (input.accounts !== undefined) {
    const accounts = await accountsOf(
      input.accounts,
      read.boards.filter((b) => b.id !== input.id),
    );
    if ("error" in accounts) return accounts;
    fields.accounts = accounts;
  }
  // `orgs`: GitHub names, [] allowed. `home`: an existing folder that is not the home itself (repoPath), or null: the
  // board is no org board any more.
  if (input.orgs !== undefined) {
    if (!Array.isArray(input.orgs) || !input.orgs.every((o) => typeof o === "string" && ORG.test(o))) return { error: "bad_input" };
    fields.orgs = input.orgs;
  }
  if (input.home !== undefined) {
    const home = input.home === null ? null : repoPath(input.home, []);
    if (input.home !== null && !home) return { error: "bad_input" };
    fields.home = home;
  }
  if (!Object.keys(fields).length) return { error: "bad_input" };
  return updateBoard(input.id, (board) => ({ ...board, ...fields }));
}

// Removes boards.<id> (its accounts are free again), then its tokens from the secrets file. The board stays removed
// when the tokens cannot be: `warning` says so.
export async function deleteBoard(input: { id: string; headers: RequestHeaders }): Promise<{ ok: true; warning?: "secrets_file" } | { error: BoardError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const read = await current();
  if ("error" in read) return read;
  if (!read.boards.some((b) => b.id === input.id)) return { error: "unknown_board" };
  const saved = await updateSettings((file) => {
    const boards = { ...own(file, "boards") };
    delete boards[input.id];
    return { ...file, boards };
  });
  if ("error" in saved) return saved;
  try {
    await removeBoardToken(input.id, "linear");
    await removeBoardToken(input.id, "shortcut");
  } catch {
    return { ok: true, warning: "secrets_file" };
  }
  return { ok: true };
}

// Remembers the repo of a team or project of the board: boards.<id>.repos[key], with the same repo rule as a client's
// (an existing folder, absolute or ~/, not / or the home).
export async function rememberRepo(input: { id: string; key: string; repo: string; headers: RequestHeaders }): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (typeof input.key !== "string" || !/^(linear|shortcut):.+$/.test(input.key)) return { error: "bad_input" };
  const path = repoPath(input.repo, []);
  if (!path) return { error: "bad_input" };
  const read = await current();
  if ("error" in read) return read;
  if (!read.boards.some((b) => b.id === input.id)) return { error: "unknown_board" };
  return updateBoard(input.id, (board) => ({ ...board, repos: { ...own(board, "repos"), [input.key]: path } }));
}

// Forgets the repo remembered for a team or project of the board: the next Planejar of that key asks again.
export async function forgetRepo(input: { id: string; key: string; headers: RequestHeaders }): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (typeof input.key !== "string" || !input.key) return { error: "bad_input" };
  const read = await current();
  if ("error" in read) return read;
  if (!read.boards.some((b) => b.id === input.id)) return { error: "unknown_board" };
  return updateBoard(input.id, (board) => {
    const repos = { ...own(board, "repos") };
    delete repos[input.key];
    return { ...board, repos };
  });
}
