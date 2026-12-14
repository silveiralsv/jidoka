// Today's per-account configuration becomes boards (RF8): the accounts whose tokens share a tracker workspace become
// one board named after it, with the token of the first account; an account with no token but with settings or known
// repos becomes a board named after it, with no source. Its auto intake, parallel limit, post-PR skill and repos go with
// it. Nothing is deleted (`clients`, `repos` and the per-account token maps stay), both files are backed up before the
// first write, and a second run changes nothing. No token text leaves lib/secrets.ts: the report names workspaces only.
import { copyFile, constants } from "node:fs/promises";
import { listAccounts, repoAccounts } from "./accounts";
import { canSend } from "./auth";
import { boardOf, boardsFrom, slug, uniqueId, type Board } from "./boards";
import { clientSettingsFrom, isObj, normRepo, own, settingsFile, settingsForWrite, updateSettings, type RequestHeaders } from "./client-settings";
import {
  backupSecrets,
  copyTokensToBoards,
  linearTokenStatus,
  linearWorkspace,
  secretsProblem,
  shortcutTokenStatus,
  shortcutWorkspace,
  type Tracker,
  type Workspace,
} from "./secrets";
import { readStates } from "./sources/states";

export type MigrationInput = {
  accounts: string[]; // listAccounts order
  settings: unknown; // the parsed settings.json
  workspaces: Record<string, { linear?: Workspace; shortcut?: Workspace }>; // the workspace of each usable token
  knownRepos: Record<string, string[]>; // the repos of each account's state files
};
export type MigrationReport = {
  created: { id: string; name: string; accounts: string[]; sources: { tracker: Tracker; workspace: string }[] }[];
  skipped: string[]; // already in a board, or nothing to carry
  notCarried?: { account: string; tracker: Tracker }[]; // a token with no saved workspace; only when there is one
};
export type MigrationPlan = { boards: Omit<Board, "accountFailover" | "orgs" | "home">[]; tokens: { board: string; tracker: Tracker; account: string }[]; report: MigrationReport };

const TRACKERS = ["linear", "shortcut"] as const;
const ownOf = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

// The boards to create, the tokens to copy to them, and the report. Pure.
export function planMigration(input: MigrationInput): MigrationPlan {
  const root = isObj(input.settings) ? input.settings : {};
  const settings = clientSettingsFrom(root);
  const clients = own(root, "clients");
  const existing = boardsFrom(root);
  const taken = new Set(Object.keys(own(root, "boards")));
  const at = (account: string) => input.accounts.indexOf(account);
  const ws = (account: string, tracker: Tracker) => ownOf(input.workspaces, account)?.[tracker];
  const keys = (account: string) => TRACKERS.flatMap((t) => (ws(account, t) ? [`${t}:${ws(account, t)!.urlKey}`] : []));

  // Accounts that share a workspace of one tracker are one board, transitively; in accounts order, as the boards.
  let groups: string[][] = [];
  for (const account of input.accounts) {
    if (boardOf(account, existing)) continue;
    const mine = keys(account);
    const joined = groups.filter((g) => g.some((other) => keys(other).some((k) => mine.includes(k))));
    groups = [...groups.filter((g) => !joined.includes(g)), [...joined.flat(), account].sort((a, b) => at(a) - at(b))];
  }
  groups.sort((a, b) => at(a[0]) - at(b[0]));

  const plan: MigrationPlan = { boards: [], tokens: [], report: { created: [], skipped: [] } };
  for (const accounts of groups) {
    // Per tracker, the first account's workspace and token; another workspace of that tracker stays with its account.
    const sources = TRACKERS.flatMap((tracker) => {
      const account = accounts.find((a) => ws(a, tracker));
      return account ? [{ tracker, account, workspace: ws(account, tracker)! }] : [];
    });
    const first = accounts[0];
    if (!sources.length && !isObj(ownOf(clients, first)) && !ownOf(input.knownRepos, first)?.length) continue;
    const name = sources[0]?.workspace.name ?? first;
    const id = uniqueId(slug(name) || slug(first), taken);
    taken.add(id);
    const client = accounts.map((a) => settings.client(a));
    const defaultRepos = [...new Set([...client.flatMap((c) => c.repos), ...accounts.flatMap((a) => ownOf(input.knownRepos, a) ?? [])].map(normRepo))];
    // The highest limit an account set; an account on the default does not raise it.
    const explicit = client.flatMap((c, i) => (own(clients, accounts[i]).maxParallel === c.maxParallel ? [c.maxParallel] : []));
    const legacy = new Set(defaultRepos.flatMap((r) => settings.onPrOpen(r) ?? []));
    plan.boards.push({
      id,
      name,
      accounts,
      autoIntake: client.some((c) => c.autoIntake),
      maxParallel: explicit.length ? Math.max(...explicit) : 3,
      onPrOpen: client.find((c) => c.onPrOpen)?.onPrOpen ?? (legacy.size === 1 ? [...legacy][0] : null),
      repos: {},
      defaultRepos,
    });
    plan.tokens.push(...sources.map(({ tracker, account }) => ({ board: id, tracker, account })));
    plan.report.created.push({ id, name, accounts, sources: sources.map(({ tracker, workspace }) => ({ tracker, workspace: workspace.name })) });
  }
  const placed = new Set(plan.boards.flatMap((b) => b.accounts));
  plan.report.skipped = input.accounts.filter((a) => !placed.has(a));
  return plan;
}

const STATUS = { linear: linearTokenStatus, shortcut: shortcutTokenStatus };
const WORKSPACE = { linear: linearWorkspace, shortcut: shortcutWorkspace };

// Reads this machine (accounts, settings.json, the token workspaces, the state files' repos) and applies the plan: the
// backups, the board tokens in one secrets write, then the boards in settings.json. Headers given: the owner only; none
// is a trusted local call. A broken settings.json or secrets file (or one group or others can read) writes nothing.
export async function migrateBoards(input: { headers?: RequestHeaders; now: Date }): Promise<MigrationReport | { error: "forbidden" | "invalid_settings" | "secrets_file" }> {
  if (input.headers && !canSend(input.headers)) return { error: "forbidden" };
  const settings = await settingsForWrite();
  if (!settings) return { error: "invalid_settings" };
  if (await secretsProblem()) return { error: "secrets_file" };
  const [accounts, accountOf, states] = await Promise.all([listAccounts().then((l) => l.map((a) => a.name)), repoAccounts(), readStates()]);

  const workspaces: MigrationInput["workspaces"] = {};
  const bare: { account: string; tracker: Tracker }[] = [];
  for (const account of accounts) {
    workspaces[account] = {};
    for (const tracker of TRACKERS) {
      const status = await STATUS[tracker](account);
      if (status.problem) return { error: "secrets_file" };
      const workspace = await WORKSPACE[tracker](account);
      if (workspace) workspaces[account][tracker] = workspace;
      else if (status.set) bare.push({ account, tracker });
    }
  }
  const stateRepos = [...new Set(states.flatMap((s) => (s.repo ? [normRepo(s.repo)] : [])))];
  const knownRepos = Object.fromEntries(accounts.map((a) => [a, stateRepos.filter((r) => accountOf(r) === a)]));
  const plan = planMigration({ accounts, settings, workspaces, knownRepos });

  const before = boardsFrom(settings);
  const notCarried = bare.filter((b) => !boardOf(b.account, before));
  const report = notCarried.length ? { ...plan.report, notCarried } : plan.report;
  if (!plan.boards.length) return report;

  const suffix = input.now.toISOString().replace(/[:.]/g, "-"); // 2026-12-08T15-00-00-000Z
  try {
    await copyFile(settingsFile(), `${settingsFile()}.bak-${suffix}`, constants.COPYFILE_EXCL);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { error: "invalid_settings" };
  }
  try {
    await backupSecrets(suffix);
    if (plan.tokens.length) await copyTokensToBoards(plan.tokens);
  } catch {
    return { error: "secrets_file" };
  }
  // ponytail: a failure here leaves the copied tokens under boards that settings.json does not have yet; a second run
  // plans the same ids and finishes. Write both under one lock if that ever bites.
  const saved = await updateSettings((file) => {
    const entries = plan.boards.map(({ id, ...b }) => [id, { ...b, onPrOpen: { skill: b.onPrOpen } }]);
    return { ...file, boards: { ...own(file, "boards"), ...Object.fromEntries(entries) } };
  });
  return "error" in saved ? saved : report;
}
