// JIDOKA-TASKS B3 · AC9: the scope of a task's repo memory. `Task` (lib/tasks.ts) gains `scope: string | null`: the
// Linear team key of a Linear ticket ("ACM"); for a Shortcut story the number of its epic ("sc-epic-7" -> "7"), else
// "*"; null for a task the trackers did not return (a work order only). With the tracker of `task.source` (the part
// before ":"), it gives the repo key `repoKey(tracker, scope)` that planTask (lib/plan-task.ts) reads and remembers.
// Everything lives in a temp folder; the trackers are fakes; the module is loaded per test.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const LIN = "test-token-aaaa5555";
const SC = "test-token-aaaa6666";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const ALFA = "/Users/dev/www/app-alfa";
let R: string;
let W: string;

beforeEach(() => {
  vi.resetModules();
  R = realTmp("tasks-b3-");
  W = join(R, "workflows");
  vi.stubEnv("HOME", join(R, "Users/dev"));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude-acme"));
  mkdirSync(join(R, "Users/dev/.claude-acme/projects"), { recursive: true });
  mkdirSync(join(W, "ACM-905"), { recursive: true });
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients: { "claude-acme": { repos: [ALFA] } }, boards: { acme: { name: "Acme", accounts: ["claude-acme"] } } }));
  writeFileSync(
    join(W, "ACM-905", "state.md"),
    `---\nticket: ACM-905\ntitle: Work order ACM-905\nkind: work_order\nshape: single\nparent: none\ndepends_on: none\nrepo: ${ALFA}\npr: none\nstatus: running\nupdated: 2026-12-08T10:00:00-03:00\n---\n\n## Log\n`,
  );
  mkdirSync(join(R, "secrets"), { recursive: true, mode: 0o700 });
  const file = join(R, "secrets", "secrets.json");
  writeFileSync(
    file,
    JSON.stringify({
      boards: { acme: { linear: { token: LIN, workspace: { name: "Acme", urlKey: "acme" } }, shortcut: { token: SC, workspace: { name: "Acme Stories", urlKey: "acme-stories" } } } },
    }),
    { mode: 0o600 },
  );
  chmodSync(file, 0o600);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(R, { recursive: true, force: true });
});

const updatedAt = new Date(T0 - 3_600_000);
const lin = (identifier: string, team: string) => ({
  id: `id-${identifier}`,
  identifier,
  title: `Issue ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/issue`,
  state: "todo",
  stateName: "Todo",
  team,
  project: null,
  parent: null,
  updatedAt,
});
const sc = (id: number, epic: string | null) => ({
  identifier: `sc-${id}`,
  title: `Story ${id}`,
  url: `https://app.shortcut.com/acme-stories/story/${id}/story-${id}`,
  state: "backlog",
  stateName: "Backlog",
  epic,
  parent: null,
  updatedAt,
});
const deps = {
  createLinear: () => ({ myTasks: async () => [lin("ACM-901", "ACM"), lin("OPS-902", "OPS")] }),
  createShortcut: () => ({ myTasks: async () => [sc(903, "sc-epic-7"), sc(904, null)] }),
  now: () => T0,
};

describe("AC9: Task.scope, the team or project a repo is remembered for", () => {
  it("Linear: the team key; Shortcut: the epic's number, else `*`; a work order the trackers did not return: null", async () => {
    const { listTasks } = await import("../lib/tasks");
    const { tasks } = await listTasks(deps as never);
    const scope = Object.fromEntries(tasks.map((t) => [t.id, (t as { scope?: unknown }).scope]));
    expect(scope).toEqual({ "ACM-901": "ACM", "OPS-902": "OPS", "sc-903": "7", "sc-904": "*", "ACM-905": null });
  });

  it("the tracker of the repo key is the source's: linear:<urlKey> and shortcut:<urlKey>", async () => {
    const { listTasks } = await import("../lib/tasks");
    const { repoKey } = await import("../lib/boards");
    const { tasks } = await listTasks(deps as never);
    const keys = Object.fromEntries(
      tasks.filter((t) => t.source).map((t) => [t.id, repoKey(t.source!.split(":")[0] as "linear" | "shortcut", (t as unknown as { scope: string }).scope)]),
    );
    expect(keys).toEqual({ "ACM-901": "linear:ACM", "OPS-902": "linear:OPS", "sc-903": "shortcut:7", "sc-904": "shortcut:*" });
  });
});
