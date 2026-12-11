// JIDOKA-ENXUTO CLIENT-FILTER · RF1: one client filter for every list screen, in the URL (lib/query.ts).
// A client is an account name ("claude-acme"), null for "no client" (URL value `none`), or "all" (no filter: the
// default, left out of the URL).
// - href(path, query, extra): `query` is { days: number; client?: string | null }. A query client other than "all"
//   adds client=<name> (`none` for null). An `extra.client` wins: "all" removes it, "none" sets none, a name sets that
//   name; a null, undefined or missing extra.client leaves the query's client in place.
// - clientHref(pathname, query, client): where a click on a client in the sidebar (or on the chip's clear link, with
//   "all") goes. A list page (/work-orders, /chats, /notifications, /costs) stays, with the new client and its other
//   params from `query` (days; status on /work-orders only). A detail page (/work-orders/<id>, /chats/<id>) goes to its
//   section's list. /settings goes to /settings?account=<client>, or plain /settings for "all" or null. Any other path
//   goes to /work-orders.
// Param order is not part of the contract: links are compared as a path plus a set of params, except where a link has
// no params at all.
import { describe, expect, it } from "vitest";
import type { Status } from "../lib/status";

type Query = { days: number; status?: Status | "all"; client?: string | null };
type Extra = Record<string, string | number | null | undefined>;
type Mod = {
  href: (path: string, query: Query, extra?: Extra) => string;
  clientHref: (pathname: string, query: Query, client: string | null) => string;
  readQuery: typeof import("../lib/query").readQuery;
};
const mod = async () => (await import("../lib/query")) as unknown as Mod;

// A link as its path and its params, sorted.
const parts = (link: string) => {
  const [path, search = ""] = link.split("?");
  return { path, params: [...new URLSearchParams(search)].sort(([a], [b]) => a.localeCompare(b)) };
};

describe("RF1: href carries the query's client", () => {
  it("RF1: a query client that is an account adds client=<name>", async () => {
    const { href } = await mod();
    expect(href("/chats", { days: 14, client: "claude-acme" })).toBe("/chats?client=claude-acme");
    // "all" (the default) and a missing client add nothing.
    expect(href("/notifications", { days: 14, client: "all" })).toBe("/notifications");
    expect(href("/notifications", { days: 14 })).toBe("/notifications");
  });

  it("RF1: the null client (no client) adds client=none", async () => {
    const { href } = await mod();
    expect(href("/costs", { days: 14, client: null })).toBe("/costs?client=none");
  });

  it("RF1: the client goes next to days and the extras", async () => {
    const { href } = await mod();
    expect(parts(href("/work-orders", { days: 30, client: "claude-beta" }, { status: "done" }))).toEqual(
      parts("/work-orders?days=30&client=claude-beta&status=done"),
    );
  });

  it("RF1: an extra client wins over the query's: a name, \"none\", and \"all\" that removes it", async () => {
    const { href } = await mod();
    expect(href("/chats", { days: 14, client: "claude-acme" }, { client: "claude-beta" })).toBe("/chats?client=claude-beta");
    expect(href("/chats", { days: 14, client: "claude-acme" }, { client: "none" })).toBe("/chats?client=none");
    expect(href("/chats", { days: 14, client: "claude-acme" }, { client: "all" })).toBe("/chats");
    expect(href("/chats", { days: 14, client: null }, { client: "all" })).toBe("/chats");
    expect(href("/chats", { days: 14 }, { client: "all" })).toBe("/chats");
  });

  it("RF1: a null or undefined extra client leaves the query's client in place", async () => {
    const { href } = await mod();
    expect(href("/chats", { days: 14, client: "claude-acme" }, { client: null })).toBe("/chats?client=claude-acme");
    expect(href("/chats", { days: 14, client: null }, { client: undefined })).toBe("/chats?client=none");
  });

  it("RF1: a link reads back the same client through readQuery", async () => {
    const { href, readQuery } = await mod();
    for (const client of ["claude-acme", null, "all"] as const) {
      const link = href("/costs", { days: 90, client });
      expect(readQuery(Object.fromEntries(new URLSearchParams(link.split("?")[1] ?? "")))).toMatchObject({ days: 90, client });
    }
  });
});

describe("RF1: clientHref on a list page stays on that page", () => {
  for (const page of ["/work-orders", "/chats", "/notifications", "/costs"])
    it(`RF1: ${page}: an account, null (none) and "all"`, async () => {
      const { clientHref } = await mod();
      expect(clientHref(page, { days: 14, client: "all" }, "claude-acme")).toBe(`${page}?client=claude-acme`);
      expect(clientHref(page, { days: 14, client: "claude-acme" }, null)).toBe(`${page}?client=none`);
      expect(clientHref(page, { days: 14, client: "claude-acme" }, "all")).toBe(page);
      expect(clientHref(page, { days: 14, client: null }, "all")).toBe(page);
      expect(clientHref(page, { days: 14, client: "claude-acme" }, "claude-beta")).toBe(`${page}?client=claude-beta`);
    });

  it("RF1: days is kept on every list page", async () => {
    const { clientHref } = await mod();
    for (const page of ["/work-orders", "/chats", "/notifications", "/costs"])
      expect(parts(clientHref(page, { days: 30, client: "all" }, "claude-acme"))).toEqual(parts(`${page}?days=30&client=claude-acme`));
    expect(clientHref("/costs", { days: 90, client: "claude-acme" }, "all")).toBe("/costs?days=90");
  });

  it("RF1: /work-orders keeps its status filter; \"all\" status is left out", async () => {
    const { clientHref } = await mod();
    expect(parts(clientHref("/work-orders", { days: 14, status: "pr_open", client: "all" }, "claude-acme"))).toEqual(
      parts("/work-orders?status=pr_open&client=claude-acme"),
    );
    expect(clientHref("/work-orders", { days: 14, status: "blocked", client: "claude-acme" }, "all")).toBe("/work-orders?status=blocked");
    expect(clientHref("/work-orders", { days: 14, status: "all", client: "all" }, null)).toBe("/work-orders?client=none");
  });

  it("RF1: the other list pages carry no status", async () => {
    const { clientHref } = await mod();
    for (const page of ["/chats", "/notifications", "/costs"])
      expect(clientHref(page, { days: 14, status: "pr_open", client: "all" }, "claude-acme")).toBe(`${page}?client=claude-acme`);
  });
});

describe("RF1: clientHref on a detail page goes to its section's list", () => {
  it("RF1: /work-orders/<id> goes to /work-orders with the client", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/work-orders/ACM-9001", { days: 14, client: "all" }, "claude-acme")).toBe("/work-orders?client=claude-acme");
    expect(clientHref("/work-orders/ACM-9001", { days: 14, client: "claude-acme" }, null)).toBe("/work-orders?client=none");
    expect(clientHref("/work-orders/ACM-9001", { days: 14, client: "claude-acme" }, "all")).toBe("/work-orders");
  });

  it("RF1: /chats/<id> goes to /chats with the client", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/chats/t300", { days: 14, client: "all" }, "claude-beta")).toBe("/chats?client=claude-beta");
    expect(clientHref("/chats/t300", { days: 14, client: "claude-beta" }, "all")).toBe("/chats");
  });

  it("RF1: a detail page keeps days", async () => {
    const { clientHref } = await mod();
    expect(parts(clientHref("/chats/t300", { days: 30, client: "all" }, "claude-acme"))).toEqual(parts("/chats?days=30&client=claude-acme"));
  });
});

describe("RF1: clientHref on Settings and on other paths", () => {
  it("RF1: /settings opens the tab of the account", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/settings", { days: 14, client: "all" }, "claude-acme")).toBe("/settings?account=claude-acme");
  });

  it("RF1: /settings with \"all\" or null (Settings has no \"no client\" tab) is plain /settings", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/settings", { days: 14, client: "claude-acme" }, "all")).toBe("/settings");
    expect(clientHref("/settings", { days: 14, client: "all" }, null)).toBe("/settings");
  });

  it("RF1: any other path goes to /work-orders with the client", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/", { days: 14, client: "all" }, "claude-acme")).toBe("/work-orders?client=claude-acme");
    expect(clientHref("/unknown/page", { days: 14, client: "all" }, null)).toBe("/work-orders?client=none");
    expect(clientHref("/", { days: 14, client: "claude-acme" }, "all")).toBe("/work-orders");
  });

  it("RF1: a path that only starts like a list page is not that page", async () => {
    const { clientHref } = await mod();
    expect(clientHref("/chats-old", { days: 14, client: "all" }, "claude-acme")).toBe("/work-orders?client=claude-acme");
  });
});
