// Safety net for JIDOKA-ENXUTO P6: runner/worktree-sweep.sh (moved from skills/jidoka/ in P13), which the scheduler runs after a merge (AC18).
// Runs the REAL script against a throwaway git repository with a bare origin, a fake `gh` on PATH and HOME in a temp
// folder (its log goes there). No test touches a real repository, gh or ~/claude-workflows.
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { liveProcessIn, sweepRepo, type SweepRepo } from "./runner-fixtures";

let r: SweepRepo | null = null;
const procs: ChildProcess[] = [];
afterEach(() => {
  for (const p of procs.splice(0)) p.kill("SIGKILL");
  if (r) rmSync(r.root, { recursive: true, force: true });
  r = null;
});

const branches = (s: SweepRepo) => s.git(s.repo, "branch", "--format=%(refname:short)").split("\n").filter(Boolean).sort();

describe("worktree-sweep.sh (real script, fake gh)", () => {
  it("removes a clean worktree whose branch has a merged pull request, deletes its branch and logs the path", () => {
    const s = (r = sweepRepo());
    const a = s.worktree("acm-9801");
    s.setPrs([{ branch: "acm-9801", oid: a.oid }]);

    const out = s.runSweep();

    expect(existsSync(a.path)).toBe(false);
    expect(branches(s)).toEqual(["main"]);
    expect(out).toContain("remove 1, kept 0");
    expect(readFileSync(join(s.home, "claude-workflows", "worktree-sweep.log"), "utf8")).toContain(`removed ${a.path} (acm-9801)`);
  }, 60_000);

  it("AC18: keeps a merged worktree while a live process runs inside it, and removes the same kind of worktree without one", async () => {
    const s = (r = sweepRepo());
    const busy = s.worktree("acm-9801");
    const idle = s.worktree("acm-9802");
    s.setPrs([
      { branch: "acm-9801", oid: busy.oid },
      { branch: "acm-9802", oid: idle.oid },
    ]);
    const p = liveProcessIn(busy.path);
    procs.push(p);
    await new Promise((ok) => p.once("spawn", ok));

    const out = s.runSweep();

    expect(existsSync(busy.path)).toBe(true);
    expect(out).toContain(`kept ${busy.path}: a process runs inside it`);
    expect(existsSync(idle.path)).toBe(false);
    expect(branches(s)).toEqual(["acm-9801", "main"]);
  }, 60_000);

  it("keeps a merged worktree with a changed file (git worktree remove refuses it without --force)", () => {
    const s = (r = sweepRepo());
    const a = s.worktree("acm-9801");
    s.setPrs([{ branch: "acm-9801", oid: a.oid }]);
    writeFileSync(join(a.path, "acm-9801.txt"), "changed\n");

    const out = s.runSweep();

    expect(existsSync(a.path)).toBe(true);
    expect(out).toMatch(new RegExp(`kept ${a.path}: `));
    expect(readFileSync(join(a.path, "acm-9801.txt"), "utf8")).toBe("changed\n");
  }, 60_000);

  it("keeps a worktree whose branch has commits that the merged pull request does not have", () => {
    const s = (r = sweepRepo());
    const a = s.worktree("acm-9801");
    s.setPrs([{ branch: "acm-9801", oid: a.oid }]);
    writeFileSync(join(a.path, "later.txt"), "later\n");
    s.git(a.path, "add", "later.txt");
    s.git(a.path, "commit", "-q", "-m", "after the merge");

    const out = s.runSweep();

    expect(existsSync(a.path)).toBe(true);
    expect(out).toContain(`kept ${a.path}: commits that the merged pull request does not have`);
  }, 60_000);

  it("keeps a worktree whose branch has no merged pull request, or also an open one", () => {
    const s = (r = sweepRepo());
    const none = s.worktree("acm-9801");
    const reopened = s.worktree("acm-9802");
    s.setPrs([{ branch: "acm-9802", oid: reopened.oid }], ["acm-9802"]);

    const out = s.runSweep();

    expect(existsSync(none.path)).toBe(true);
    expect(existsSync(reopened.path)).toBe(true);
    expect(out).toContain("remove 0, kept 0, not merged or detached 2");
  }, 60_000);

  it("never touches the main checkout or a detached worktree", () => {
    const s = (r = sweepRepo());
    const detached = `${s.repo}-acm-9803`;
    s.git(s.repo, "worktree", "add", "-q", "--detach", detached, "origin/main");
    s.setPrs([{ branch: "main", oid: s.git(s.repo, "rev-parse", "HEAD") }]);

    s.runSweep();

    expect(existsSync(s.repo)).toBe(true);
    expect(existsSync(detached)).toBe(true);
    expect(branches(s)).toEqual(["main"]);
  }, 60_000);
});
