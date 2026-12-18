// JIDOKA-ENXUTO P5, rewritten for PLANO-SEM-PAI P3 · the task page's documents: lib/work-orders.ts getWorkOrder(id).
// - `getWorkOrder(id): Promise<WorkOrderDetail | null>`, WorkOrderDetail = { workOrder: WorkOrder, goal: Doc | null,
//   plan: Doc | null, paperUrl: string | null, ... }, Doc = { path: string; markdown: string } (no frontmatter block).
// - goal and plan: <workflows root>/<id>/goal.md|plan.md (a file or a symlink to the vault), else the vault folder
//   of readPlans() whose plan.md has `ticket: <id>`. A ticket with `plan: X` and no files of its own gets the files of
//   the plan record X's folder (the plan the Lead runs). Missing: null.
// - A plan record (`kind: plan`) is not a work order: getWorkOrder of its folder is null.
// - paperUrl: the first https://app.paper.design/… URL in the goal's frontmatter `url:`, else in design.md of the
//   folder the goal came from; else null.
// - An id with `/` or `..` gives null without reading anything. Reads only.
//
// Fixtures (fixtures/enxuto-detail; HOME /Users/dev):
// - ACM-9740 a plan record (app-alfa): goal.md a file (frontmatter url: a Paper URL), plan.md a symlink into the vault,
//   design.md with another Paper URL. Its tickets ACM-9741 (no files) and ACM-9742 (its own goal.md and plan.md, and
//   another goal and plan in the vault that must lose; its plan.md has no frontmatter), both `plan: ACM-9740`.
// - ACM-9750 (app-beta): goal and plan only in the vault; design.md with two Paper URLs, the first in a link.
// - ACM-9760: no file at all. ACM-9770: goal.md with a Linear url, design.md with a Figma URL only.
// - outside/ACM-9790: a work order outside the workflows root, reachable only with `..`.
import { readFileSync, realpathSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATUSES } from "../lib/status";
import { FIXTURES, snapshot } from "./helpers";

type Doc = { path: string; markdown: string };
type Detail = {
  workOrder: { id: string; title: string | null; kind: string };
  goal: Doc | null;
  plan: Doc | null;
  paperUrl: string | null;
};

const FX = `${FIXTURES}enxuto-detail`;
const ROOT = `${FX}/workflows`;
const VAULT = `${FX}/vault`;

const mod = async () => (await import("../lib/work-orders")) as unknown as {
  getWorkOrder: (id: string) => Promise<Detail | null>;
  listWorkOrders: () => Promise<Detail["workOrder"][]>;
  boardOf: (l: unknown[], f: object) => unknown;
};
const get = async (id: string) => (await mod()).getWorkOrder(id);
const found = async (id: string) => {
  const d = await get(id);
  expect(d, id).not.toBeNull();
  return d!;
};
// The file without its frontmatter block, as the page must show it.
const body = (path: string) => readFileSync(path, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", ROOT);
  vi.stubEnv("JIDOKA_VAULT", VAULT);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${FIXTURES}enxuto/homes/claude,${FIXTURES}enxuto/homes/claude-acme`);
});
afterEach(() => vi.unstubAllEnvs());

describe("AC7: goal.md and plan.md of a work order", () => {
  it("P3: a plan record is not a work order: its folder gives null", async () => {
    expect(await get("ACM-9740")).toBeNull();
  });

  it("AC2: a ticket of a plan without files of its own: the record's goal.md, its plan.md through the symlink, the record's Paper link", async () => {
    const d = await found("ACM-9741");
    expect(d.workOrder).toMatchObject({ id: "ACM-9741", title: "Quotes: carrier line on the list", kind: "ticket" });

    expect(d.goal?.path).toBe(`${ROOT}/ACM-9740/goal.md`);
    expect(d.goal?.markdown.trim()).toBe(body(`${ROOT}/ACM-9740/goal.md`));
    expect(d.goal?.markdown).not.toMatch(/^\s*---/);
    expect(d.goal?.markdown).not.toContain("kind: project");

    const target = `${VAULT}/app-alfa/Projetos/acm-9740-carrier-lines/plan.md`;
    expect([`${ROOT}/ACM-9740/plan.md`, target, realpathSync(target)]).toContain(d.plan?.path);
    expect(d.plan?.markdown.trim()).toBe(body(target));
    expect(d.plan?.markdown).toContain("\n---\n\n## C · Technical plan"); // a rule inside the body stays
    expect(d.paperUrl).toBe("https://app.paper.design/file/01JACME9740GOAL/1-0?page=2");
  });

  it("AC7: a ticket of a plan with its own files gets its own: the workflows folder wins over the vault and the plan", async () => {
    const d = await found("ACM-9742");
    expect(d.goal).toEqual({ path: `${ROOT}/ACM-9742/goal.md`, markdown: expect.any(String) });
    expect(d.goal?.markdown.trim()).toBe("# Goal · Quotes: carrier line in the PDF\n\nThe child's own goal.");
    expect(d.plan?.path).toBe(`${ROOT}/ACM-9742/plan.md`);
    // No frontmatter: the file as it is.
    expect(d.plan?.markdown).toBe(readFileSync(`${ROOT}/ACM-9742/plan.md`, "utf8"));
  });

  it("AC7: no file in the workflows folder: the vault folder of the ticket", async () => {
    const d = await found("ACM-9750");
    const dir = `${VAULT}/app-beta/Tickets/ACM-9750-invoices-csv`;
    expect(d.goal?.path).toBe(`${dir}/goal.md`);
    expect(d.goal?.markdown.trim()).toBe(body(`${dir}/goal.md`));
    expect(d.plan?.path).toBe(`${dir}/plan.md`);
    expect(d.plan?.markdown.trim()).toBe(body(`${dir}/plan.md`));
  });

  it("AC7: a missing goal or plan is null", async () => {
    expect(await found("ACM-9760")).toMatchObject({ goal: null, plan: null, paperUrl: null });
    const d = await found("ACM-9770");
    expect(d.goal?.path).toBe(`${ROOT}/ACM-9770/goal.md`);
    expect(d.plan).toBeNull();
  });
});

describe("the Paper link", () => {
  it("the goal's frontmatter url wins over design.md", async () => {
    expect((await found("ACM-9741")).paperUrl).toBe("https://app.paper.design/file/01JACME9740GOAL/1-0?page=2");
  });

  it("else the first Paper URL of design.md, without the markdown link around it", async () => {
    expect((await found("ACM-9750")).paperUrl).toBe("https://app.paper.design/file/01JACME9750FIRST/2-0");
  });

  it("a url that is not Paper, in the goal or in design.md, is no Paper link", async () => {
    expect((await found("ACM-9770")).paperUrl).toBeNull();
  });
});

describe("ids that give no work order", () => {
  it("an unknown id is null", async () => {
    expect(await get("ACM-0000")).toBeNull();
  });

  it.each(["..", "../outside/ACM-9790", "ACM-9740/../ACM-9741", "ACM-9740/goal.md", "/ACM-9740", "", "."])(
    "an id that could leave the workflows root (%j) is null",
    async (id) => {
      expect(await get(id)).toBeNull();
    },
  );
});

describe("AC3: listing and opening change no file", () => {
  it("P3: every ticket work order of the folder is listed, flat; the plan record is not", async () => {
    const l = await (await mod()).listWorkOrders();
    expect(l.map((w) => w.id).sort()).toEqual(["ACM-9741", "ACM-9742", "ACM-9750", "ACM-9760", "ACM-9770"]);
  });

  it("AC3: listing, filtering and opening every work order leaves every fixture file byte-identical, and adds none", async () => {
    const before = snapshot(FX);
    const m = await mod();
    const l = await m.listWorkOrders();
    for (const status of ["all", ...STATUSES]) m.boardOf(l, { status, client: "all" });
    for (const id of ["ACM-9740", "ACM-9741", "ACM-9742", "ACM-9750", "ACM-9760", "ACM-9770", "ACM-0000", "../outside/ACM-9790"]) await m.getWorkOrder(id);
    expect(snapshot(FX)).toEqual(before);
  });
});
