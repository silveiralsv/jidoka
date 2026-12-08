// The accounts of this machine, one per Claude home, the account (client) of a repository, and the repos a chat may
// open in. Reads only.
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { normRepo, readClientSettings } from "./client-settings";
import { claudeHomes } from "./paths";
import { readStates } from "./sources/states";
import { projectSlug } from "./sources/transcript";
import { subdirs } from "./sources/usage";

// default: the account is <home>/.claude, which Claude Code runs without CLAUDE_CONFIG_DIR (its config is ~/.claude.json).
export type Account = { name: string; configDir: string; default: boolean };

// ~/.claude is `claude`, ~/.claude-acme is `claude-acme`.
const nameOf = (home: string) => basename(home).replace(/^\./, "");

export async function listAccounts(): Promise<Account[]> {
  return claudeHomes()
    .map((configDir) => ({ name: nameOf(configDir), configDir, default: configDir === join(homedir(), ".claude") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// The account of each repo, as a function: every repo of one call shares one read of settings.json and of the folder
// names. An explicit entry wins; else the account with the most sessions in the repo, a folder inside it or a sibling
// worktree `<repo>-<something>`; a tie goes to the first account by name; else null. A session is a top-level *.jsonl
// file of <home>/projects/<slug>/, the slug of its launch cwd: counted by name, no transcript is opened.
// ponytail: `<repo>-` also matches another repo named like `app-beta-api`; read the worktree list if that bites.
export async function repoAccounts(): Promise<(repo: string | null) => string | null> {
  const [{ repoClient: explicit }, folders] = await Promise.all([
    readClientSettings(),
    // [account, project folder name, its sessions]
    Promise.all(
      claudeHomes().map(async (home) => {
        const projects = join(home, "projects");
        return Promise.all(
          (await subdirs(projects))
            .filter((d) => d.isDirectory())
            .map(async (d) => [nameOf(home), d.name, (await subdirs(join(projects, d.name))).filter((f) => f.isFile() && f.name.endsWith(".jsonl")).length] as const),
        );
      }),
    ).then((l) => l.flat()),
  ]);
  return (repo) => {
    if (!repo) return null;
    const root = normRepo(repo);
    const hit = explicit.get(root);
    if (hit) return hit;
    const slug = projectSlug(root);
    const counts = new Map<string, number>();
    for (const [account, folder, sessions] of folders)
      if (sessions && (folder === slug || folder.startsWith(`${slug}-`))) counts.set(account, (counts.get(account) ?? 0) + sessions);
    let best: string | null = null;
    for (const [account, n] of [...counts].sort(([a], [b]) => a.localeCompare(b))) if (!best || n > counts.get(best)!) best = account;
    return best;
  };
}

export async function accountOfRepo(repo: string): Promise<string | null> {
  return (await repoAccounts())(repo);
}

// The repos a chat may open in: the repo of a state file, or of any client in settings.json, exact after normRepo.
export async function knownRepos(): Promise<Set<string>> {
  const [states, settings] = await Promise.all([readStates(), readClientSettings()]);
  return new Set([...states.flatMap((s) => (s.repo ? [normRepo(s.repo)] : [])), ...settings.repoClient.keys()]);
}

// Each repo a chat may open in, with its account (null when none), by path.
export async function chatRepos(): Promise<{ repo: string; account: string | null }[]> {
  const [repos, accountOf] = await Promise.all([knownRepos(), repoAccounts()]);
  return [...repos].sort().map((repo) => ({ repo, account: accountOf(repo) }));
}
