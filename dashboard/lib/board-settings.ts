// The Settings page per board (RF6, RF7; AC10, AC12): each board with its accounts' weekly limit left, its two sources
// (the token's last 4 characters and workspace, the tasks it brings), its rules and an org board's repos (reposOf);
// and the writers of a board's tokens: check a token with its tracker, store it, remove it, and create a board with its
// first token. A token is checked with the tracker before anything is written, and a workspace of a tracker belongs to
// one board. No result, log or error carries a token: only its last 4 characters.
import { listAccounts } from "./accounts";
import { canSend } from "./auth";
import { boardOf, createBoard, deleteBoard, listBoards, newBoardInput, reposOf, type BoardError } from "./boards";
import { readSkills, tokenOf, trackerError, type RequestHeaders, type Skill, type TokenError } from "./client-settings";
import { createLinear } from "./linear";
import { boardTokenStatus, boardWorkspace, removeBoardToken, setBoardToken, type TokenStatus, type Tracker, type Workspace } from "./secrets";
import { createShortcut } from "./shortcut";
import { execRun, type Run } from "./sources/run";
import { listTasks, type Source } from "./tasks";
import { readLimits, weekUsedOf, type AccountLimits } from "./usage-limits";

export type SourceView = { tracker: Tracker; workspace: string | null; last4: string | null; tasks: number | null; problem: TokenStatus["problem"] };
export type BoardView = {
  id: string;
  name: string;
  accounts: { name: string; weekFree: number | null }[]; // 100 - the week's used percent
  autoIntake: boolean;
  accountFailover: boolean;
  moveBoard: boolean; // jidoka moves the board's tickets as it works
  maxParallel: number;
  onPrOpen: string | null;
  sources: SourceView[]; // linear, then shortcut
  defaultRepos: string[];
  repos: Record<string, string>;
  orgs: string[];
  home: string | null;
  found: { name: string; path: string; org: string }[]; // reposOf: the org board's repos, read only
};

const TRACKERS: Tracker[] = ["linear", "shortcut"];
const isTracker = (v: unknown): v is Tracker => v === "linear" || v === "shortcut";

// Each board in listBoards order, the accounts of this machine in no board, and the installed skills. Reads only.
export async function getBoardSettings(
  deps: { listTasks?: () => Promise<{ sources: Source[] }>; readLimits?: () => Promise<AccountLimits[]>; run?: Run } = {},
): Promise<{ boards: BoardView[]; freeAccounts: string[]; skills: Skill[] }> {
  const [boards, accounts, skills, { sources }, limits] = await Promise.all([
    listBoards(),
    listAccounts(),
    readSkills(),
    (deps.listTasks ?? (() => listTasks()))(),
    (deps.readLimits ?? (() => readLimits()))(),
  ]);
  const used = weekUsedOf(limits);
  const view = async (b: (typeof boards)[number]): Promise<BoardView> => ({
    id: b.id,
    name: b.name,
    accounts: b.accounts.map((name) => {
      const u = used(name);
      return { name, weekFree: u === null ? null : 100 - u };
    }),
    autoIntake: b.autoIntake,
    accountFailover: b.accountFailover,
    moveBoard: !!b.moveBoard,
    maxParallel: b.maxParallel,
    onPrOpen: b.onPrOpen,
    sources: await Promise.all(
      TRACKERS.map(async (tracker) => {
        const { workspace, last4, problem } = await boardTokenStatus(b.id, tracker);
        const source = sources.find((s) => s.board === b.id && s.tracker === tracker);
        return { tracker, workspace, last4, tasks: source?.count ?? null, problem };
      }),
    ),
    defaultRepos: b.defaultRepos,
    repos: b.repos,
    orgs: b.orgs,
    home: b.home,
    found: await reposOf(b, { run: deps.run ?? execRun }),
  });
  return { boards: await Promise.all(boards.map(view)), freeAccounts: accounts.map((a) => a.name).filter((n) => !boardOf(n, boards)), skills };
}

type Client = { myTasks: () => Promise<unknown[]> };
export type TrackerDeps = {
  createLinear: (o: { token: string }) => Client & { viewer: () => Promise<{ workspace: Workspace }> };
  createShortcut: (o: { token: string }) => Client & { member: () => Promise<{ workspace: Workspace }> };
};
const DEFAULTS: TrackerDeps = { createLinear, createShortcut };
type SourceError = TokenError | "workspace_taken";

// The token's workspace as its tracker says it (Linear viewer(), Shortcut member()), unless another board than `board`
// already holds that workspace of that tracker; and the client that asked, for the task count.
async function check(tracker: Tracker, token: string, board: string | null, deps: Partial<TrackerDeps>): Promise<{ workspace: Workspace; client: Client } | { error: SourceError }> {
  const d = { ...DEFAULTS, ...deps };
  let found: { workspace: Workspace; client: Client };
  try {
    if (tracker === "linear") {
      const client = d.createLinear({ token });
      found = { workspace: (await client.viewer()).workspace, client };
    } else {
      const client = d.createShortcut({ token });
      found = { workspace: (await client.member()).workspace, client };
    }
  } catch (e) {
    return { error: trackerError(tracker, token, e) };
  }
  for (const other of await listBoards())
    if (other.id !== board && (await boardWorkspace(other.id, tracker))?.urlKey === found.workspace.urlKey) return { error: "workspace_taken" };
  return found;
}

// How many tasks the token brings (every state); null when the tracker does not answer, which fails nothing.
const countOf = (client: Client) => client.myTasks().then((l) => l.length, () => null);
const last4Of = (token: string) => (token.length > 4 ? token.slice(-4) : null);

type Checked = { ok: true; workspace: string; last4: string | null; tasks: number | null };

// The Novo board dialog's step 2: what the token is (its workspace, its tasks) before the board exists. Nothing is
// written.
export async function checkBoardToken(input: { tracker: unknown; token: unknown; headers: RequestHeaders }, deps: Partial<TrackerDeps> = {}): Promise<Checked | { error: "forbidden" | "bad_input" | SourceError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const token = tokenOf(input.token);
  if (!isTracker(input.tracker) || !token) return { error: "bad_input" };
  const found = await check(input.tracker, token, null, deps);
  if ("error" in found) return found;
  return { ok: true, workspace: found.workspace.name, last4: last4Of(token), tasks: await countOf(found.client) };
}

// A board's token of a tracker: checked with the tracker, then stored with its workspace (it replaces the board's
// former one). Nothing is stored on an error, and nothing is logged.
export async function saveBoardSource(
  input: { board: string; tracker: unknown; token: unknown; headers: RequestHeaders },
  deps: Partial<TrackerDeps> = {},
): Promise<Checked | { error: "forbidden" | "unknown_board" | "bad_input" | SourceError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await listBoards()).some((b) => b.id === input.board)) return { error: "unknown_board" };
  const token = tokenOf(input.token);
  if (!isTracker(input.tracker) || !token) return { error: "bad_input" };
  const found = await check(input.tracker, token, input.board, deps);
  if ("error" in found) return found;
  try {
    await setBoardToken(input.board, input.tracker, token, found.workspace);
  } catch {
    return { error: "secrets_file" };
  }
  return { ok: true, workspace: found.workspace.name, last4: last4Of(token), tasks: await countOf(found.client) };
}

// Removes the board's token of one tracker.
export async function removeBoardSource(input: { board: string; tracker: unknown; headers: RequestHeaders }): Promise<{ ok: true } | { error: "forbidden" | "unknown_board" | "bad_input" | "secrets_file" }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await listBoards()).some((b) => b.id === input.board)) return { error: "unknown_board" };
  if (!isTracker(input.tracker)) return { error: "bad_input" };
  try {
    await removeBoardToken(input.board, input.tracker);
  } catch {
    return { error: "secrets_file" };
  }
  return { ok: true };
}

// Novo board (AC10): the name and the accounts first, then the token with its tracker, before anything is written;
// then the board and its token. When the token cannot be stored, the new board is removed again. No tracker and no
// token: a board with no source.
export async function createBoardWithSource(
  input: { name: unknown; tracker?: unknown; token?: unknown; accounts: unknown; headers: RequestHeaders },
  deps: Partial<TrackerDeps> = {},
): Promise<{ ok: true; id: string; workspace: string | null; last4: string | null; tasks: number | null } | { error: BoardError | SourceError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const checked = await newBoardInput(input);
  if ("error" in checked) return checked;
  const bare = input.tracker === undefined && input.token === undefined;
  const token = tokenOf(input.token);
  if (!bare && (!isTracker(input.tracker) || !token)) return { error: "bad_input" };
  const found = bare ? null : await check(input.tracker as Tracker, token!, null, deps);
  if (found && "error" in found) return found;
  const created = await createBoard({ ...checked, headers: input.headers });
  if ("error" in created) return created;
  if (!found) return { ok: true, id: created.id, workspace: null, last4: null, tasks: null };
  try {
    await setBoardToken(created.id, input.tracker as Tracker, token!, found.workspace);
  } catch {
    await deleteBoard({ id: created.id, headers: input.headers });
    return { error: "secrets_file" };
  }
  return { ok: true, id: created.id, workspace: found.workspace.name, last4: last4Of(token!), tasks: await countOf(found.client) };
}
