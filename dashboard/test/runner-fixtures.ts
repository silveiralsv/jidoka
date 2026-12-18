// Shared builders for the scheduler tests (JIDOKA-ENXUTO P6): work-order states, and a throwaway git repository with
// worktrees, a bare origin and a fake `gh`, for runs of the real runner/worktree-sweep.sh (skills/jidoka/worktree-sweep.sh before P13).
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { State } from "../lib/sources/states";

export const SWEEP_SCRIPT = fileURLToPath(new URL("../runner/worktree-sweep.sh", import.meta.url));

// A v2 work order (PLANO-SEM-PAI format: plan none, not paused): a `ready` ticket on app-alfa, updated 2026-12-01 10:00 -03:00. `o` overrides any field.
export function wo(ticket: string, o: Partial<State> = {}): State {
  return {
    ticket,
    folder: ticket, // review round: the folder name under the workflows root, the ticket's by default
    type: "feature",
    kind: "work_order",
    plan: null,
    paused: null,
    dependsOn: [],
    planner: null,
    score: null,
    scoreLines: [],
    plannedFiles: [],
    title: `Work order ${ticket}`,
    url: `https://linear.app/acme/issue/${ticket}/work-order`,
    status: "ready",
    auto: false,
    account: null,
    space: null,
    repo: "/Users/dev/www/app-alfa",
    worktree: null,
    lead: null,
    pr: null,
    prs: [],
    gates: [],
    updatedAt: new Date("2026-12-01T10:00:00-03:00"),
    log: [],
    asks: [],
    answered: [],
    ...o,
  };
}

// PLANO-SEM-PAI P1 · a ticket work order in the new format: `wo` without `shape` and `parent`, with `plan` and
// `paused` (none: null). `o` overrides any field.
export function ticketWo(ticket: string, o: Record<string, unknown> = {}): State {
  const { shape: _shape, parent: _parent, ...rest } = wo(ticket) as State & { shape?: unknown; parent?: unknown };
  void _shape;
  void _parent;
  return { ...rest, plan: null, paused: null, ...o } as unknown as State;
}

// PLANO-SEM-PAI P1 · a plan record (`kind: plan`): no status, approved, open (`closed: null`) unless `o` says so.
export function planRecord(ticket: string, o: Record<string, unknown> = {}): State {
  return ticketWo(ticket, {
    kind: "plan",
    status: "",
    title: `Plan ${ticket}`,
    url: `https://linear.app/acme/project/${ticket.toLowerCase()}`,
    approved: new Date("2026-12-01T09:00:00-03:00"),
    closed: null,
    ...o,
  });
}

// A temp folder with its real path (macOS /var -> /private/var), so git, lsof and the script agree on every path.
export const realTmp = (prefix: string) => realpathSync(mkdtempSync(join(tmpdir(), prefix)));

export type SweepRepo = {
  root: string; // the temp folder: home/, bin/, origin.git, app-alfa, app-alfa-<slug>...
  repo: string; // the main checkout
  home: string; // HOME for the script (its log goes to <home>/claude-workflows/worktree-sweep.log)
  env: NodeJS.ProcessEnv; // PATH with the fake gh first, HOME, an empty git config
  git: (cwd: string, ...args: string[]) => string;
  // A worktree `<repo>-<slug>` on a new branch `<slug>` with one commit; returns its path and the commit.
  worktree: (slug: string) => { path: string; oid: string };
  // What the fake gh answers: merged pull requests (branch + head commit) and open ones (branch).
  setPrs: (merged: { branch: string; oid: string }[], open?: string[]) => void;
  runSweep: () => string; // runs the real script on `repo`, returns its stdout
};

export function sweepRepo(): SweepRepo {
  const root = realTmp("jidoka-sweep-");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const ghDir = join(root, "gh");
  for (const d of [home, bin, ghDir]) mkdirSync(d, { recursive: true });
  const gitconfig = join(root, "gitconfig");
  writeFileSync(gitconfig, "");
  // The script calls `gh pr list --state merged|open ... -q <filter>`: this gh prints the filtered lines directly.
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\ncase "$*" in\n  *"--state merged"*) cat "${ghDir}/merged" ;;\n  *"--state open"*) cat "${ghDir}/open" ;;\n  *) echo "fake gh: unexpected $*" >&2; exit 1 ;;\nesac\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Alex",
    GIT_AUTHOR_EMAIL: "dev@example.com",
    GIT_COMMITTER_NAME: "Alex",
    GIT_COMMITTER_EMAIL: "dev@example.com",
  };
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { env, encoding: "utf8" }).trim();

  const origin = join(root, "origin.git");
  const repo = join(root, "app-alfa");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
  execFileSync("git", ["clone", "-q", origin, repo], { env, stdio: "ignore" });
  git(repo, "symbolic-ref", "HEAD", "refs/heads/main");
  writeFileSync(join(repo, "README.md"), "app-alfa\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "initial");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");

  const setPrs: SweepRepo["setPrs"] = (merged, open = []) => {
    writeFileSync(join(ghDir, "merged"), merged.map((m) => `${m.branch}\t${m.oid}\n`).join(""));
    writeFileSync(join(ghDir, "open"), open.map((b) => `${b}\n`).join(""));
  };
  setPrs([]);

  return {
    root,
    repo,
    home,
    env,
    git,
    setPrs,
    worktree: (slug) => {
      const path = `${repo}-${slug}`;
      git(repo, "worktree", "add", "-q", "-b", slug, path, "main");
      writeFileSync(join(path, `${slug}.txt`), `${slug}\n`);
      git(path, "add", `${slug}.txt`);
      git(path, "commit", "-q", "-m", slug);
      return { path, oid: git(path, "rev-parse", "HEAD") };
    },
    runSweep: () => execFileSync("bash", [SWEEP_SCRIPT, repo], { env, encoding: "utf8", timeout: 60_000 }),
  };
}

// A live process whose working directory is `cwd` (what a running Lead or dev server looks like to lsof).
export function liveProcessIn(cwd: string): ChildProcess {
  return spawn("sleep", ["60"], { cwd, stdio: "ignore" });
}
