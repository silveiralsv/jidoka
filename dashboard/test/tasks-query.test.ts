// JIDOKA-TASKS B2 · AC6 (RF4): the Tasks filters live in the URL (lib/query.ts).
// - readQuery(sp) gains `statuses: TaskStatus[]` from `?status=a,b` (comma-separated; unknown values dropped, repeats
//   dropped, TASK_STATUSES order; empty = all = []), `sources: string[]` from `?source=a,b` (source ids
//   "<tracker>:<workspace urlKey>", comma-separated, empty items and repeats dropped, order kept; [] = all) and
//   `board: string | "all"` from `?board=<board id>` (missing or empty: "all").
// - href(path, query, extra) writes them back when `query` has them: status=<TASK_STATUSES order, comma-separated>,
//   source=<comma-separated>, board=<id>; the defaults ([], [], "all") are left out.
// - The old `status` (seven statuses or needs_you) and `client` reading stays for the old pages.
// Param order and percent-encoding are not part of the contract: links are read back with URLSearchParams.
import { describe, expect, it } from "vitest";

type TaskQuery = { days: number; client?: string | null; statuses?: string[]; sources?: string[]; board?: string };
type Read = { days: number; status: string; client: string | null; statuses: string[]; sources: string[]; board: string };
type Mod = {
  readQuery: (sp: Record<string, string | string[] | undefined>) => Read;
  href: (path: string, query: TaskQuery, extra?: Record<string, string | number | null | undefined>) => string;
};
const mod = async () => (await import("../lib/query")) as unknown as Mod;
const params = (link: string) => new URL(link, "http://127.0.0.1:4400").searchParams;

describe("AC6: readQuery reads the Tasks filters", () => {
  it("AC6: no params: statuses [] and sources [] (all), board all", async () => {
    const q = (await mod()).readQuery({});
    expect(q.statuses).toEqual([]);
    expect(q.sources).toEqual([]);
    expect(q.board).toBe("all");
  });

  it("AC6: ?status=todo,in_review gives both statuses", async () => {
    expect((await mod()).readQuery({ status: "todo,in_review" }).statuses).toEqual(["todo", "in_review"]);
  });

  it("AC6: the statuses come in TASK_STATUSES order, without repeats or unknown values", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ status: "done,bogus,todo,done,running" }).statuses).toEqual(["todo", "done"]);
    expect(readQuery({ status: "in_progress,backlog,planning,in_review" }).statuses).toEqual(["backlog", "planning", "in_progress", "in_review"]);
    expect(readQuery({ status: "bogus" }).statuses).toEqual([]);
    expect(readQuery({ status: "" }).statuses).toEqual([]);
  });

  it("QUEUED: ?status=queued filters the queued tab, in TASK_STATUSES order between planning and in_progress", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ status: "queued" }).statuses).toEqual(["queued"]);
    expect(readQuery({ status: "in_progress,queued,planning" }).statuses).toEqual(["planning", "queued", "in_progress"]);
  });

  it("QUEUED: a /tasks link keeps the queued filter as ?status=queued", async () => {
    const { href } = await mod();
    expect(href("/tasks", { days: 14, statuses: ["in_progress", "queued"] as never })).toBe("/tasks?status=queued%2Cin_progress");
  });

  it("AC6: ?source=a,b gives the source ids, empty items and repeats dropped", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ source: "linear:acme,shortcut:acme-stories" }).sources).toEqual(["linear:acme", "shortcut:acme-stories"]);
    expect(readQuery({ source: "linear:beta,,linear:beta" }).sources).toEqual(["linear:beta"]);
    expect(readQuery({ source: "" }).sources).toEqual([]);
  });

  it("AC6: ?board=<id> gives the board; empty is all", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ board: "acme" }).board).toBe("acme");
    expect(readQuery({ board: "" }).board).toBe("all");
  });

  it("AC6: the old status and client reading stays for the old pages", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ status: "running" }).status).toBe("running");
    expect(readQuery({ status: "needs_you" }).status).toBe("needs_you");
    expect(readQuery({ status: "todo,in_review" }).status).toBe("all");
    expect(readQuery({ client: "claude-acme" }).client).toBe("claude-acme");
    expect(readQuery({ client: "none" }).client).toBeNull();
  });
});

describe("AC6: href keeps the Tasks filters in the URL", () => {
  it("AC6: two statuses, one source and a board are written and read back the same", async () => {
    const { href, readQuery } = await mod();
    const link = href("/tasks", { days: 14, statuses: ["todo", "in_review"], sources: ["linear:acme"], board: "acme" });
    expect(link.split("?")[0]).toBe("/tasks");
    const p = params(link);
    expect(p.get("status")).toBe("todo,in_review");
    expect(p.get("source")).toBe("linear:acme");
    expect(p.get("board")).toBe("acme");
    const back = readQuery(Object.fromEntries(p));
    expect(back.statuses).toEqual(["todo", "in_review"]);
    expect(back.sources).toEqual(["linear:acme"]);
    expect(back.board).toBe("acme");
  });

  it("AC6: the statuses are written in TASK_STATUSES order; several sources comma-separated", async () => {
    const p = params((await mod()).href("/tasks", { days: 14, statuses: ["done", "backlog"], sources: ["shortcut:acme-stories", "linear:beta"] }));
    expect(p.get("status")).toBe("backlog,done");
    expect(p.get("source")).toBe("shortcut:acme-stories,linear:beta");
  });

  it("AC6: the defaults are left out: no statuses, no sources, board all", async () => {
    expect((await mod()).href("/tasks", { days: 14, statuses: [], sources: [], board: "all" })).toBe("/tasks");
  });
});
