// JIDOKA-TASKS B4 / B6 · what lib/tasks.ts adds for the screens (RF5, RF11, RF12; AC7).
// - AC7: a Done task never needs the user: `need` is null when the status is done, even when its state file still has
//   an open ask; groupTasks counts no need in Done.
// - AC7: `listTasks(deps, { needs: true })` keeps only the tasks that need the user ("Só o que precisa de você",
//   `?needs=1`), AND-ed with board, statuses and sources; the source counts do not change with it.
// - RF12: `getTask(id)` also finds a task by its work order's folder (any case), so an old /work-orders/<folder> link
//   (redirected to /tasks/<folder>) opens it.
// Everything lives in a temp folder; the trackers are fakes; the module is loaded per test (its 60 s cache starts
// empty).
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

type Task = { id: string; status: string; need: { reason: string } | null; workOrder: string | null; board: string | null; source: string | null };
type Result = { tasks: Task[]; sources: { id: string; count: number }[] };
type Mod = {
  listTasks: (deps?: unknown, filter?: Record<string, unknown>) => Promise<Result>;
  groupTasks: (tasks: Task[]) => { status: string; tasks: Task[]; needs: number }[];
  getTask: (id: string, deps?: unknown) => Promise<{ task: Task; detail: { workOrder: { id: string } } | null } | null>;
};
const mod = async () => (await import("../lib/tasks")) as unknown as Mod;

const LIN_ACME = "test-token-aaaa4101";
const LIN_BETA = "test-token-aaaa4102";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const H = 3_600_000;
const at = (ms: number) => new Date(T0 + ms);
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";

let R: string;
let W: string;

function writeState(folder: string, f: Record<string, string> = {}, asks = "") {
  const fm = {
    ticket: folder,
    title: `Work order ${folder}`,
    url: `https://linear.app/acme/issue/${folder}/work-order`,
    type: "feature",
    kind: "work_order",
    shape: "single",
    parent: "none",
    depends_on: "none",
    repo: ALFA,
    pr: "none",
    status: "ready",
    updated: at(-H).toISOString(),
    ...f,
  };
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(join(W, folder, "state.md"), `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n## Needs you\n${asks}\n## Log\n`);
}
const ask = (id: string, text: string) => `\n- ${at(-H).toISOString()} · ${id} · question · ${text}\n`;

function writeWorld() {
  mkdirSync(W, { recursive: true });
  writeFileSync(
    join(W, "settings.json"),
    JSON.stringify({
      clients: { "claude-acme": { repos: [ALFA] }, "claude-beta": { repos: [BETA] } },
      boards: { acme: { name: "Acme", accounts: ["claude-acme"] }, beta: { name: "Beta", accounts: ["claude-beta"] } },
    }),
  );
  const dir = join(R, "secrets");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "secrets.json");
  writeFileSync(
    file,
    JSON.stringify({
      boards: {
        acme: { linear: { token: LIN_ACME, workspace: { name: "Acme", urlKey: "acme" } } },
        beta: { linear: { token: LIN_BETA, workspace: { name: "Beta", urlKey: "beta" } } },
      },
    }),
    { mode: 0o600 },
  );
  chmodSync(file, 0o600);
  for (const a of ["claude-acme", "claude-beta"]) mkdirSync(join(R, "Users/dev", `.${a}`, "projects"), { recursive: true });

  writeState("ACM-470", { status: "waiting_approval", score: "7", updated: at(-5 * H).toISOString() });
  writeState("ACM-473", { status: "planning", updated: at(-2 * H).toISOString() }, ask("a1", "Which repo?"));
  writeState("ACM-474", { status: "blocked", updated: at(-3 * H).toISOString() });
  writeState("ACM-480", { status: "running", updated: at(-4 * H).toISOString() });
  // Done, with an ask nobody closed.
  writeState("ACM-492", { status: "done", updated: at(-6 * H).toISOString() }, ask("a2", "Ship it on Friday?"));
  // A folder not named like its ticket.
  writeState("ACM-472-v2", { ticket: "ACM-472", status: "pr_open", pr: "https://github.com/example-org/app-alfa/pull/472", updated: at(-7 * H).toISOString() });
  writeState("BET-95", { repo: BETA, url: "https://linear.app/beta/issue/BET-95/work-order", status: "planning", updated: at(-1 * H).toISOString() }, ask("a3", "Which table?"));
}

const lin = (identifier: string, state: "backlog" | "todo" | "started" | "done", updatedAt: Date) => ({
  id: `id-${identifier}`,
  identifier,
  title: `Issue ${identifier}`,
  url: `https://linear.app/${identifier.startsWith("BET") ? "beta" : "acme"}/issue/${identifier}/issue`,
  state,
  stateName: state,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt,
});

function world() {
  const answers: Record<string, unknown[]> = {
    [LIN_ACME]: [lin("ACM-452", "todo", at(-8 * H)), lin("ACM-470", "todo", at(-9 * H)), lin("ACM-493", "done", at(-10 * H))],
    [LIN_BETA]: [lin("BET-10", "todo", at(-H))],
  };
  return {
    createLinear: ({ token }: { token: string }) => ({ myTasks: async () => answers[token] ?? [] }),
    createShortcut: () => ({ myTasks: async () => [] }),
    now: () => T0,
  };
}

beforeEach(() => {
  vi.resetModules();
  R = realTmp("tasks-b4-");
  W = join(R, "workflows");
  vi.stubEnv("HOME", join(R, "Users/dev"));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", ["claude-acme", "claude-beta"].map((a) => join(R, "Users/dev", `.${a}`)).join(","));
  writeWorld();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(R, { recursive: true, force: true });
});

const byId = (r: Result) => Object.fromEntries(r.tasks.map((t) => [t.id, t]));

describe("AC7: a Done task never needs the user", () => {
  it("AC7: a done work order with an open ask: status done, need null", async () => {
    const t = byId(await (await mod()).listTasks(world()))["ACM-492"];
    expect(t).toMatchObject({ status: "done", need: null });
  });

  it("AC7: the same ask on a live work order still needs the user (the rule is about Done only)", async () => {
    const t = byId(await (await mod()).listTasks(world()))["ACM-473"];
    expect(t).toMatchObject({ status: "planning", need: { reason: "answer", count: 1 } });
  });

  it("AC7: groupTasks counts no need in Done", async () => {
    const m = await mod();
    const done = m.groupTasks((await m.listTasks(world())).tasks).find((g) => g.status === "done")!;
    expect(done.tasks.map((t) => t.id)).toEqual(expect.arrayContaining(["ACM-492", "ACM-493"]));
    expect(done.needs).toBe(0);
  });
});

describe("AC7: the needs filter (\"Só o que precisa de você\")", () => {
  it("AC7: needs true keeps only the tasks that need the user, in list order", async () => {
    const r = await (await mod()).listTasks(world(), { needs: true });
    // Board lifecycle: ACM-470 (waiting_approval) is on the board's todo column, so it lists with the todo tasks.
    expect(r.tasks.map((t) => t.id)).toEqual(["ACM-470", "BET-95", "ACM-473", "ACM-474"]);
    expect(r.tasks.every((t) => t.need !== null)).toBe(true);
  });

  it("AC7: needs is AND-ed with the board and the statuses", async () => {
    const m = await mod();
    expect((await m.listTasks(world(), { needs: true, board: "acme" })).tasks.map((t) => t.id)).toEqual(["ACM-470", "ACM-473", "ACM-474"]);
    expect((await m.listTasks(world(), { needs: true, statuses: ["in_progress"] })).tasks.map((t) => t.id)).toEqual(["ACM-474"]);
  });

  it("AC7: the source counts do not change with it", async () => {
    const m = await mod();
    const all = await m.listTasks(world());
    const needs = await m.listTasks(world(), { needs: true });
    expect(needs.sources).toEqual(all.sources);
  });

  it("needs false or missing is no filter", async () => {
    const m = await mod();
    const all = (await m.listTasks(world())).tasks.map((t) => t.id);
    expect((await m.listTasks(world(), { needs: false })).tasks.map((t) => t.id)).toEqual(all);
  });
});

describe("RF12: getTask by its work order's folder", () => {
  it("RF12: the folder of a task not named like its ticket opens that task (an old /work-orders/<folder> link)", async () => {
    const hit = await (await mod()).getTask("ACM-472-v2", world());
    expect(hit?.task.id).toBe("ACM-472");
    expect(hit?.detail?.workOrder.id).toBe("ACM-472-v2");
  });

  it("RF12: in any case", async () => {
    expect((await (await mod()).getTask("acm-472-V2", world()))?.task.id).toBe("ACM-472");
  });

  it("the ticket id still wins and an unknown id is still null", async () => {
    const m = await mod();
    expect((await m.getTask("ACM-470", world()))?.task.workOrder).toBe("ACM-470");
    expect(await m.getTask("ACM-1", world())).toBeNull();
  });
});
