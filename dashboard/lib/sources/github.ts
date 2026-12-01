// My open pull requests: `gh search prs`, then `gh pr view` per PR for CI and review. Cached 60 s.
import { execRun, memo, type Run } from "./run";

export type Ci = "failure" | "pending" | "success" | "none";
export type Pr = {
  number: number;
  title: string;
  url: string;
  repo: string;
  isDraft: boolean;
  updatedAt: string | null;
  ci: Ci;
  checks: { failed: number; pending: number; passed: number };
  review: string | null;
};
export type Prs = { available: boolean; reason?: "missing" | "failed"; prs: Pr[] };

type Check = { __typename?: string; status?: string; conclusion?: string; state?: string };
type Found = { number: number; title: string; url: string; isDraft: boolean; updatedAt?: string; repository: { nameWithOwner: string } };

const FAILED = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);

export function checks(rollup: Check[]) {
  const n = { failed: 0, pending: 0, passed: 0 };
  for (const c of rollup) {
    const status = c.__typename === "StatusContext" ? c.state : c.conclusion;
    if (FAILED.has(status ?? "")) n.failed++;
    else if (c.__typename === "StatusContext" ? c.state !== "SUCCESS" : c.status !== "COMPLETED") n.pending++;
    else n.passed++;
  }
  const ci: Ci = n.failed ? "failure" : n.pending ? "pending" : rollup.length ? "success" : "none";
  return { ci, checks: n };
}

let run: Run = execRun;

const prs = memo(60_000, async (): Promise<Prs> => {
  let found: Found[];
  try {
    const out = await run("gh", ["search", "prs", "--author=@me", "--state=open", "--limit", "100", "--json", "number,title,url,repository,isDraft,updatedAt"]);
    found = JSON.parse(out);
  } catch (e) {
    return { available: false, reason: (e as { code?: unknown }).code === "ENOENT" ? "missing" : "failed", prs: [] };
  }
  const list = await Promise.all(
    found.map(async (p): Promise<Pr> => {
      const repo = p.repository.nameWithOwner;
      let view: { statusCheckRollup?: Check[]; reviewDecision?: string } = {};
      try {
        view = JSON.parse(await run("gh", ["pr", "view", String(p.number), "-R", repo, "--json", "statusCheckRollup,reviewDecision"]));
      } catch {
        // keep the PR without CI and review
      }
      return {
        number: p.number,
        title: p.title,
        url: p.url,
        repo,
        isDraft: p.isDraft,
        updatedAt: p.updatedAt ?? null,
        ...checks(view.statusCheckRollup ?? []),
        review: view.reviewDecision || null,
      };
    }),
  );
  return { available: true, prs: list };
});

export const listPrs = () => prs.get();

export function setRunner(r: Run) {
  run = r;
  prs.clear();
}
