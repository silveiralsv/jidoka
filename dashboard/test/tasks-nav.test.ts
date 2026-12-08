// JIDOKA-TASKS B4 · the Tasks links of lib/query.ts (RF1, RF4, RF5; AC6, AC7).
// - readQuery(sp) gains `needs: boolean`: `?needs=1` is the "Só o que precisa de você" shortcut; anything else false.
// - href(path, query, extra) writes `needs=1` on a /tasks link (the list and a task page) when `query.needs` is true;
//   never on another page.
// - `taskHref(id)`: `/tasks/<id, URI-encoded>`, the page of a task (replaces workOrderHref in the screens).
// - `tasksRedirect(id, sp)`: where an old link goes: `/` and `/work-orders` (id null) to `/tasks`, `/work-orders/<id>`
//   to `/tasks/<id>`, with the same query (every key and value as given, empty ones dropped); the old Work orders tab
//   `status=needs_you` becomes `needs=1`.
// - `boardHref(pathname, query, board)`: a board of the sidebar ("all" or a board id) sets ?board=. A list page
//   (/tasks, /chats, /notifications, /costs) stays; a detail page (/tasks/<id>, /chats/<id>) goes to its list; on
//   /tasks the statuses and `needs` stay and the sources go (a source belongs to a board); /settings goes to
//   /settings?board=<id> (plain /settings for "all"); any other path goes to /tasks. `days` stays everywhere.
// Param order is not part of the contract: links are compared as a path plus a set of params.
import { describe, expect, it } from "vitest";

type Q = { days: number; client?: string | null; statuses?: string[]; sources?: string[]; board?: string; needs?: boolean };
type Mod = {
  readQuery: (sp: Record<string, string | string[] | undefined>) => { needs: boolean; board: string; statuses: string[] };
  href: (path: string, query: Q, extra?: Record<string, string | number | null | undefined>) => string;
  taskHref: (id: string) => string;
  tasksRedirect: (id: string | null, sp: Record<string, string | string[] | undefined>) => string;
  boardHref: (pathname: string, query: Q, board: string) => string;
};
const mod = async () => (await import("../lib/query")) as unknown as Mod;
const parts = (link: string) => {
  const u = new URL(link, "http://127.0.0.1:4400");
  return { path: u.pathname, params: Object.fromEntries(u.searchParams) };
};

describe("AC7: the needs shortcut in the URL", () => {
  it("readQuery: ?needs=1 is true; missing, empty or another value is false", async () => {
    const { readQuery } = await mod();
    expect(readQuery({ needs: "1" }).needs).toBe(true);
    for (const v of [undefined, "", "0", "yes"]) expect(readQuery({ needs: v }).needs, String(v)).toBe(false);
  });

  it("href writes needs=1 on /tasks and on a task page, and reads back the same", async () => {
    const { href, readQuery } = await mod();
    const list = parts(href("/tasks", { days: 14, needs: true, board: "acme" }));
    expect(list).toEqual({ path: "/tasks", params: { needs: "1", board: "acme" } });
    expect(readQuery(list.params).needs).toBe(true);
    expect(parts(href("/tasks/ACM-412", { days: 14, needs: true })).params).toEqual({ needs: "1" });
  });

  it("href leaves needs out when false, and never writes it on another page", async () => {
    const { href } = await mod();
    expect(href("/tasks", { days: 14, needs: false })).toBe("/tasks");
    expect(href("/chats", { days: 14, needs: true })).toBe("/chats");
  });
});

describe("RF1: taskHref", () => {
  it("the page of a task, its id URI-encoded", async () => {
    const { taskHref } = await mod();
    expect(taskHref("ACM-412")).toBe("/tasks/ACM-412");
    expect(taskHref("sc-2198")).toBe("/tasks/sc-2198");
    expect(taskHref("a b/c")).toBe("/tasks/a%20b%2Fc");
  });
});

describe("RF1: tasksRedirect, where an old link goes", () => {
  it("/ and /work-orders go to /tasks", async () => {
    expect((await mod()).tasksRedirect(null, {})).toBe("/tasks");
  });

  it("the query is kept as given", async () => {
    expect(parts((await mod()).tasksRedirect(null, { board: "acme", days: "30", client: "claude-acme" }))).toEqual({
      path: "/tasks",
      params: { board: "acme", days: "30", client: "claude-acme" },
    });
  });

  it("/work-orders/<id> goes to /tasks/<id> with its tab", async () => {
    expect(parts((await mod()).tasksRedirect("ACM-472-v2", { tab: "plan", chat: "t148" }))).toEqual({ path: "/tasks/ACM-472-v2", params: { tab: "plan", chat: "t148" } });
  });

  it("the id is URI-encoded; empty and missing values are dropped; a list value keeps its first item", async () => {
    const { tasksRedirect } = await mod();
    expect(tasksRedirect("a b", { tab: "", chat: undefined })).toBe("/tasks/a%20b");
    expect(parts(tasksRedirect(null, { board: ["beta", "acme"] })).params).toEqual({ board: "beta" });
  });

  it("AC7: the old needs_you tab becomes the needs shortcut", async () => {
    expect(parts((await mod()).tasksRedirect(null, { status: "needs_you", board: "acme" }))).toEqual({ path: "/tasks", params: { needs: "1", board: "acme" } });
  });
});

describe("RF4: boardHref, a board of the sidebar", () => {
  const Q: Q = { days: 30, statuses: ["planning", "in_progress"], sources: ["linear:acme"], board: "acme", needs: true };

  it("on /tasks: stays, with the new board, the statuses and needs; the sources go", async () => {
    expect(parts((await mod()).boardHref("/tasks", Q, "beta"))).toEqual({
      path: "/tasks",
      params: { days: "30", status: "planning,in_progress", needs: "1", board: "beta" },
    });
  });

  it("\"all\" removes the board", async () => {
    expect(parts((await mod()).boardHref("/tasks", { days: 14, board: "acme" }, "all"))).toEqual({ path: "/tasks", params: {} });
  });

  it("a task page goes to the list", async () => {
    expect(parts((await mod()).boardHref("/tasks/ACM-412", { days: 14 }, "beta"))).toEqual({ path: "/tasks", params: { board: "beta" } });
  });

  it.each(["/chats", "/notifications", "/costs"])("%s stays, with the board and the days", async (path) => {
    expect(parts((await mod()).boardHref(path, Q, "beta"))).toEqual({ path, params: { days: "30", board: "beta" } });
  });

  it("a chat page goes to /chats", async () => {
    expect(parts((await mod()).boardHref("/chats/t148", { days: 14 }, "beta"))).toEqual({ path: "/chats", params: { board: "beta" } });
  });

  it("/settings opens the board's tab; \"all\" plain /settings", async () => {
    const { boardHref } = await mod();
    expect(boardHref("/settings", { days: 14 }, "beta")).toBe("/settings?board=beta");
    expect(boardHref("/settings", { days: 14, board: "acme" }, "all")).toBe("/settings");
  });

  it("any other path goes to /tasks", async () => {
    expect(parts((await mod()).boardHref("/", { days: 14 }, "gama"))).toEqual({ path: "/tasks", params: { board: "gama" } });
  });
});
