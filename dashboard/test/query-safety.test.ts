// JIDOKA-ENXUTO P5 safety net · lib/query.ts: readQuery and href. Every page builds its links with them, and P5 adds
// `status` and `client` to the same query (see work-orders-board.test.ts).
// P13 (RF16, RNF6): the ?cto= filter of the CTO pages is gone (no control sets it any more), and so is askHref, the link
// that opened the CTO ask panel (?ask=, ?score=).
import { describe, expect, it } from "vitest";
import * as query from "../lib/query";

const { href, readQuery } = query;

describe("readQuery", () => {
  it("defaults: 14 days, empty q, get gives an empty string", () => {
    const q = readQuery({});
    expect(q).toMatchObject({ days: 14, q: "" });
    expect(q.get("anything")).toBe("");
  });

  it("days is one of 14, 30, 90; anything else is 14", () => {
    expect(readQuery({ days: "30" }).days).toBe(30);
    expect(readQuery({ days: "90" }).days).toBe(90);
    for (const days of ["7", "abc", "", "30.5"]) expect(readQuery({ days }).days).toBe(14);
  });

  it("a repeated param counts once: the first value", () => {
    const q = readQuery({ q: ["ACM-9001", "x"], show: ["done", "all"] });
    expect(q).toMatchObject({ q: "ACM-9001" });
    expect(q.get("show")).toBe("done");
  });

  it("RNF6: ?cto= is not read any more: the query has no cto", () => {
    expect(readQuery({ cto: "app-alfa" })).not.toHaveProperty("cto");
    expect(readQuery({})).not.toHaveProperty("cto");
  });
});

describe("href", () => {
  it("defaults are left out", () => {
    expect(href("/work-orders", { days: 14 })).toBe("/work-orders");
  });

  it("days and extra params; empty, null and undefined extras are left out", () => {
    expect(href("/work-orders", { days: 30 }, { show: "done", n: 2, a: "", b: null, c: undefined })).toBe("/work-orders?days=30&show=done&n=2");
  });

  it("values are URL-encoded", () => {
    expect(href("/work-orders", { days: 14 }, { q: "a b&c" })).toBe("/work-orders?q=a+b%26c");
  });

  it("RNF6: a stray cto in the query object is not put in the link", () => {
    expect(href("/costs", { days: 30, cto: "app-alfa" } as { days: number })).toBe("/costs?days=30");
  });
});

describe("RNF6: the ask panel's link is gone", () => {
  it("RNF6: lib/query.ts exports no askHref", () => {
    expect(query).not.toHaveProperty("askHref");
  });
});
