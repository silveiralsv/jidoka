// The Planejar of a task (RF6, RF9; AC8, AC9): the one server path of the Tasks page's Plan button and its batch. The
// task is found again in the synced list by its id (never a title or URL from the browser) and planned on its board:
// on the account the user chose in the board, else the board's account with the most weekly limit left; in the repo
// the user chose (then remembered for the task's team or project), else the one the board remembers, else the
// board's only default repo, else the user is asked. An org board (with `home`) never asks and remembers nothing: the
// Planner picks the repo. A task whose parent already has a plan joins it, with no repo.
// A plan the user asked for always waits for approval (autoIntake false).
import { canSend } from "./auth";
import { listBoards, pickAccount, rememberRepo, repoFor, repoKey, type Board } from "./boards";
import { normRepo, repoPath, type RequestHeaders } from "./client-settings";
import { intakeDeps, joinOrPlan, joinParent, planWorkOrder, type IntakeInput, type IntakeResult, type JoinResult } from "./intake";
import type { Tracker } from "./secrets";
import { readStates, type State } from "./sources/states";
import { listTasks, type Task } from "./tasks";
import { fiveHourUsedOf, readLimits, weekUsedOf, type AccountLimits } from "./usage-limits";

export type PlanTaskDeps = {
  listTasks: () => Promise<{ tasks: Task[] }>;
  listBoards: () => Promise<Board[]>;
  readLimits: () => Promise<AccountLimits[]>;
  readStates: () => Promise<State[]>;
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
  joinParent: (input: IntakeInput, parent: State) => Promise<JoinResult>;
  rememberRepo: (input: { id: string; key: string; repo: string; headers: RequestHeaders }) => Promise<{ ok: true } | { error: string }>;
};

const DEFAULTS: PlanTaskDeps = {
  listTasks: () => listTasks(),
  listBoards,
  readLimits: () => readLimits(),
  readStates,
  // planTask hands over a board's repo or a folder it checked: planWorkOrder knows it even when no client has it yet.
  planWorkOrder: (input) => {
    const deps = intakeDeps();
    return planWorkOrder(input, { ...deps, knownRepos: async () => [...(await deps.knownRepos()), input.repo] });
  },
  joinParent: (input, parent) => joinParent(input, parent),
  rememberRepo,
};

export async function planTask(
  input: { id: string; account?: string; repo?: string; headers: RequestHeaders },
  deps: PlanTaskDeps = DEFAULTS,
): Promise<
  | IntakeResult
  | JoinResult
  | { needs: "repo"; options: string[] }
  | { error: "forbidden" | "not_found" | "exists" | "unknown_account" | "no_account" | "unknown_repo" }
> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const task = (await deps.listTasks()).tasks.find((t) => t.id === input.id);
  if (!task) return { error: "not_found" };
  if (task.workOrder) return { error: "exists" };
  const board = (await deps.listBoards()).find((b) => b.id === task.board);
  if (!board || !task.source || task.scope === null) return { error: "not_found" };

  if (input.account !== undefined && !board.accounts.includes(input.account)) return { error: "unknown_account" };
  const limits = input.account ? [] : await deps.readLimits();
  const account = input.account ?? pickAccount(board, weekUsedOf(limits), fiveHourUsedOf(limits));
  if (!account) return { error: "no_account" };

  // The repo: the user's (an existing folder, or one the board has), else the board's for the key, else a question.
  const key = repoKey(task.source.split(":")[0] as Tracker, task.scope);
  const options = [...new Set([...board.defaultRepos, ...Object.values(board.repos)].map(normRepo))];
  const chosen = board.home || input.repo === undefined ? null : repoPath(input.repo, options);
  const repo = board.home
    ? ""
    : input.repo !== undefined
      ? (chosen ?? { error: "unknown_repo" as const })
      : (repoFor(board, key) ?? { needs: "repo" as const, options });

  const plan = { ticket: task.id, title: task.title, url: task.url, account, request: `${task.title} ${task.url}`, autoIntake: false };
  const r = await joinOrPlan(plan, repo, { parent: task.parent?.id }, await deps.readStates(), deps);
  if (chosen && "address" in r) await deps.rememberRepo({ id: board.id, key, repo: chosen, headers: input.headers });
  return r;
}
