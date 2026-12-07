// The accounts of this machine, one per Claude home, and the account (client) of a repository. Reads only.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { claudeHomes, expandHome } from "./paths";
import { settingsFile } from "./settings";
import { readUsage } from "./sources/usage";

export type Account = { name: string; configDir: string };

// ~/.claude is `claude`, ~/.claude-acme is `claude-acme`.
const nameOf = (home: string) => basename(home).replace(/^\./, "");
// `~/www/app` and `/Users/dev/www/app/` are the same repo.
const norm = (repo: string) => expandHome(repo).replace(/\/+$/, "");

export async function listAccounts(): Promise<Account[]> {
  return claudeHomes()
    .map((configDir) => ({ name: nameOf(configDir), configDir }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// settings.json `clients.<account>.repos[]`: repo -> account. No file, or a broken one, has no entry.
async function explicitRepos(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let clients: unknown;
  try {
    clients = JSON.parse(await readFile(settingsFile(), "utf8"))?.clients;
  } catch {
    return out;
  }
  if (!clients || typeof clients !== "object") return out;
  for (const [account, c] of Object.entries(clients)) {
    const repos: unknown = c?.repos;
    if (Array.isArray(repos)) for (const r of repos) if (typeof r === "string") out.set(norm(r), account);
  }
  return out;
}

// The account of each repo, as a function: every repo of one call shares one read of settings.json and the
// transcripts. An explicit entry wins; else the account with the most sessions (not lines) whose cwd is the repo, a
// folder inside it or a sibling worktree `<repo>-<something>`; else null.
// ponytail: `<repo>-` also matches another repo named like `app-beta-api`; read the worktree list if that bites.
export async function repoAccounts(): Promise<(repo: string | null) => string | null> {
  const [explicit, rows] = await Promise.all([explicitRepos(), readUsage()]);
  const sessions = new Map<string, { account: string; cwd: string; session: string }>();
  for (const r of rows) {
    if (!r.cwd || !r.sessionId) continue;
    const key = `${r.home}\n${r.sessionId}\n${r.cwd}`;
    if (!sessions.has(key)) sessions.set(key, { account: nameOf(r.home), cwd: r.cwd, session: r.sessionId });
  }
  return (repo) => {
    if (!repo) return null;
    const root = norm(repo);
    const hit = explicit.get(root);
    if (hit) return hit;
    const counts = new Map<string, Set<string>>();
    for (const { account, cwd, session } of sessions.values()) {
      if (cwd !== root && !cwd.startsWith(`${root}/`) && !cwd.startsWith(`${root}-`)) continue;
      counts.set(account, (counts.get(account) ?? new Set()).add(session));
    }
    // A tie goes to the first account by name.
    let best: string | null = null;
    for (const [account, s] of [...counts].sort(([a], [b]) => a.localeCompare(b)))
      if (!best || s.size > counts.get(best)!.size) best = account;
    return best;
  };
}

export async function accountOfRepo(repo: string): Promise<string | null> {
  return (await repoAccounts())(repo);
}
