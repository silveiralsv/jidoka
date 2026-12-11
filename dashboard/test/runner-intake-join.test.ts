// JIDOKA-FLUXO F2 · runner/intake.ts `watchIntake(deps)`: a Todo ticket whose parent already has a work order joins it
// (RF3, AC1). deps gain `joinParent(input, parent)` (lib/intake.ts joinParent with the real deps bound). For each Todo
// ticket without a work order, lib/parent-match.ts findParent({ parent, project } | { parent, epic }, states) first:
// a match calls joinParent, never planWorkOrder. Joins open no Planner, so they do not count toward the cap of 3 plans
// per account. The result gains `joined: string[]`. A join error is one error line with the account and the ticket.
// runner/main.ts passes joinParent to watchIntake.
// settings.json and the state folders live in a temp workflows root; both trackers, planWorkOrder and joinParent are fakes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readClientSettings } from "../lib/client-settings";
import type { TodoIssue } from "../lib/linear";
import { readStates } from "../lib/sources/states";
import { realTmp } from "./runner-fixtures";

const watch = async (d: unknown) => (await import("../runner/intake")).watchIntake(d as never);

const LIN_ACME = "test-token-aaaaaaaaWXYZ";
const SC_ACME = "test-token-bbbbbbbbQRST";
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
];
const P = "ACM-9800";

let root: string;
let W: string;

const issue = (identifier: string, o: { parent?: string | null; project?: string | null } = {}): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Work on ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/work`,
  team: identifier.split("-")[0],
  project: o.project ?? null,
  parent: o.parent ?? null,
  updatedAt: new Date("2026-12-07T12:00:00Z"),
  priority: null,
});
const story = (id: number, o: { parent?: string | null; epic?: string | null } = {}) => ({
  identifier: `sc-${id}`,
  title: `Story ${id}`,
  url: `https://app.shortcut.com/acme/story/${id}/story-${id}`,
  updatedAt: new Date("2026-12-07T12:00:00Z"),
  epic: o.epic ?? null,
  parent: o.parent ?? null,
});
type Story = ReturnType<typeof story>;

function settings(clients: Record<string, unknown>) {
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients, repos: {} }, null, 2));
}
function state(folder: string, fields: Record<string, string> = {}) {
  mkdirSync(join(W, folder), { recursive: true });
  const fm = Object.entries({ ticket: folder, kind: "work_order", status: "planning", ...fields }).map(([k, v]) => `${k}: ${v}`).join("\n");
  writeFileSync(join(W, folder, "state.md"), `---\n${fm}\n---\n`);
}
const parent = (ticket: string, status = "running") => state(ticket, { shape: "parent", status, repo: "/Users/dev/www/app-alfa" });

function deps(o: { linear?: TodoIssue[]; shortcut?: Story[]; join?: (i: { ticket: string }, p: { ticket: string }) => Promise<unknown> } = {}) {
  return {
    workflows: W,
    listAccounts: vi.fn(async () => ACCOUNTS),
    readClientSettings: vi.fn(() => readClientSettings()),
    linearToken: vi.fn(async (a: string) => (a === "claude-acme" && o.linear ? LIN_ACME : null)),
    createLinear: vi.fn((x: { token: string }) => (void x, { myTodo: vi.fn(async () => o.linear ?? []), viewer: vi.fn(), notifications: vi.fn(), resolveUrl: vi.fn() })),
    shortcutToken: vi.fn(async (a: string) => (a === "claude-acme" && o.shortcut ? SC_ACME : null)),
    createShortcut: vi.fn((x: { token: string }) => (void x, { myTodo: vi.fn(async () => o.shortcut ?? []), member: vi.fn(), resolveUrl: vi.fn() })),
    readStates: vi.fn(() => readStates()),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => {
      state(i.ticket);
      return { ok: true, id: i.ticket, address: "t50" };
    }),
    // as the real one: the child's state folder exists after a join
    joinParent: vi.fn(
      o.join ??
        (async (i: { ticket: string }, p: { ticket: string }) => {
          state(i.ticket, { shape: "child", parent: p.ticket, status: "ready" });
          return { ok: true, id: i.ticket, joined: p.ticket };
        }),
    ),
  };
}
type D = ReturnType<typeof deps>;
const planned = (d: D) => d.planWorkOrder.mock.calls.map((c) => (c[0] as { ticket: string }).ticket);
const joinedCalls = (d: D) => d.joinParent.mock.calls.map((c) => [(c[0] as { ticket: string }).ticket, (c[1] as { ticket: string }).ticket]);

beforeEach(() => {
  root = realTmp("jidoka-intake-join-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  settings({ "claude-acme": { autoIntake: true, repos: ["/Users/dev/www/app-alfa"] } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("watchIntake: Linear tickets whose parent has a work order", () => {
  it("AC1: a Todo issue whose parent issue has a parent work order joins it: 0 Planners, joinParent once", async () => {
    parent(P);
    const d = deps({ linear: [issue("ACM-9801", { parent: P })] });

    expect(await watch(d)).toEqual({ planned: [], joined: ["ACM-9801"], errors: [] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(joinedCalls(d)).toEqual([["ACM-9801", P]]);
  });

  it("AC1: joinParent gets the ticket as planWorkOrder would (account, title, url, autoIntake true) and the parent's State", async () => {
    parent(P);
    const i = issue("ACM-9801", { parent: P });
    const d = deps({ linear: [i] });
    await watch(d);

    const [input, p] = d.joinParent.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(input).toMatchObject({ ticket: "ACM-9801", title: i.title, url: i.url, account: "claude-acme", autoIntake: true });
    expect(p).toMatchObject({ ticket: P, kind: "work_order", shape: "parent", status: "running" });
  });

  it("AC1: a Todo issue whose project has a parent work order P-<PROJECT> joins it", async () => {
    parent("P-QUOTES-REDESIGN", "waiting_approval");
    const d = deps({ linear: [issue("ACM-9802", { project: "Quotes redesign" })] });

    expect(await watch(d)).toEqual({ planned: [], joined: ["ACM-9802"], errors: [] });
    expect(joinedCalls(d)).toEqual([["ACM-9802", "P-QUOTES-REDESIGN"]]);
  });

  it("a parent that is done or cancelled is no parent: the issue gets its own plan", async () => {
    parent("ACM-9800", "done");
    parent("P-QUOTES-REDESIGN", "cancelled");
    const d = deps({ linear: [issue("ACM-9801", { parent: P }), issue("ACM-9802", { project: "Quotes redesign" })] });

    expect(await watch(d)).toEqual({ planned: ["ACM-9801", "ACM-9802"], joined: [], errors: [] });
    expect(d.joinParent).not.toHaveBeenCalled();
  });

  it("a parent ticket whose work order is a single is no parent: the issue gets its own plan", async () => {
    state(P, { shape: "single", status: "running" });
    const d = deps({ linear: [issue("ACM-9801", { parent: P })] });
    expect(await watch(d)).toEqual({ planned: ["ACM-9801"], joined: [], errors: [] });
  });

  it("a ticket that already has a work order is neither joined nor planned", async () => {
    parent(P);
    state("ACM-9801", { shape: "child", parent: P, status: "ready" });
    const d = deps({ linear: [issue("ACM-9801", { parent: P })] });
    expect(await watch(d)).toEqual({ planned: [], joined: [], errors: [] });
    expect(d.joinParent).not.toHaveBeenCalled();
  });

  it("AC1: joins do not count toward the cap of 3 plans: 3 joins and 4 plain issues give 3 joins and 3 plans", async () => {
    parent(P);
    const todo = [
      issue("ACM-9801", { parent: P }),
      issue("ACM-7201"),
      issue("ACM-9802", { parent: P }),
      issue("ACM-7202"),
      issue("ACM-9803", { parent: P }),
      issue("ACM-7203"),
      issue("ACM-7204"),
    ];
    const d = deps({ linear: todo });

    expect(await watch(d)).toEqual({ planned: ["ACM-7201", "ACM-7202", "ACM-7203"], joined: ["ACM-9801", "ACM-9802", "ACM-9803"], errors: [] });
    // the next call: the fourth plan, nothing joined twice
    expect(await watch(d)).toEqual({ planned: ["ACM-7204"], joined: [], errors: [] });
    expect(planned(d)).toEqual(["ACM-7201", "ACM-7202", "ACM-7203", "ACM-7204"]);
    expect(joinedCalls(d).map(([t]) => t)).toEqual(["ACM-9801", "ACM-9802", "ACM-9803"]);
  });

  it("a join error is one error line with the account and the ticket; the ticket is not in joined and the others go on", async () => {
    parent(P);
    const d = deps({
      linear: [issue("ACM-9801", { parent: P }), issue("ACM-9802", { parent: P }), issue("ACM-7201")],
      join: async (i, p) => {
        if (i.ticket === "ACM-9801") return { error: "exists" };
        state(i.ticket, { shape: "child", parent: p.ticket, status: "ready" });
        return { ok: true, id: i.ticket, joined: p.ticket };
      },
    });
    const out = await watch(d);

    expect(out.planned).toEqual(["ACM-7201"]);
    expect(out.joined).toEqual(["ACM-9802"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toContain("ACM-9801");
    expect(out.errors[0]).toContain("exists");
    expect(out.errors[0]).not.toContain(LIN_ACME.slice(-8));
  });

  it("no account with auto intake: the result still has joined: []", async () => {
    settings({ "claude-acme": { autoIntake: false, repos: ["/Users/dev/www/app-alfa"] } });
    parent(P);
    const d = deps({ linear: [issue("ACM-9801", { parent: P })] });
    expect(await watch(d)).toEqual({ planned: [], joined: [], errors: [] });
    expect(d.joinParent).not.toHaveBeenCalled();
  });
});

describe("watchIntake: Shortcut stories whose parent has a work order", () => {
  it("AC1: a story whose epic has a parent work order sc-epic-<id> joins it", async () => {
    parent("sc-epic-7");
    const d = deps({ shortcut: [story(101, { epic: "sc-epic-7" })] });

    expect(await watch(d)).toEqual({ planned: [], joined: ["sc-101"], errors: [] });
    expect(joinedCalls(d)).toEqual([["sc-101", "sc-epic-7"]]);
    expect(d.planWorkOrder).not.toHaveBeenCalled();
  });

  it("AC1: a story whose parent story has a parent work order sc-<id> joins it, over its epic", async () => {
    parent("sc-55");
    parent("sc-epic-7");
    const d = deps({ shortcut: [story(101, { parent: "sc-55", epic: "sc-epic-7" })] });

    expect(await watch(d)).toEqual({ planned: [], joined: ["sc-101"], errors: [] });
    expect(joinedCalls(d)).toEqual([["sc-101", "sc-55"]]);
  });

  it("both trackers: Linear and Shortcut joins together, and plans of their own for the rest", async () => {
    parent(P);
    parent("sc-epic-7");
    const d = deps({ linear: [issue("ACM-9801", { parent: P }), issue("ACM-7201")], shortcut: [story(101, { epic: "sc-epic-7" }), story(102)] });
    const out = await watch(d);

    expect(out.joined.toSorted()).toEqual(["ACM-9801", "sc-101"]);
    expect(out.planned.toSorted()).toEqual(["ACM-7201", "sc-102"]);
    expect(out.errors).toEqual([]);
  });
});

describe("the scheduler wires the join into the watch (runner/main.ts)", () => {
  it("watchIntake gets joinParent", () => {
    const src = readFileSync(fileURLToPath(new URL("../runner/main.ts", import.meta.url)), "utf8");
    const call = src.slice(src.indexOf("watchIntake({"));
    expect(call.slice(0, call.indexOf("})"))).toMatch(/joinParent/);
  });
});
