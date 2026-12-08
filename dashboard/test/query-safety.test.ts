// JIDOKA-ENXUTO P5 safety net · lib/query.ts as it is before P5: readQuery, href and askHref. Every page builds its
// links with them, and P5 adds `status` and `client` to the same query (see work-orders-board.test.ts).
import { describe, expect, it } from "vitest";
import { askHref, href, readQuery } from "../lib/query";

describe("readQuery", () => {
  it("defaults: cto all, 14 days, empty q, get gives an empty string", () => {
    const q = readQuery({});
    expect(q).toMatchObject({ cto: "all", days: 14, q: "" });
    expect(q.get("anything")).toBe("");
  });

  it("days is one of 14, 30, 90; anything else is 14", () => {
    expect(readQuery({ days: "30" }).days).toBe(30);
    expect(readQuery({ days: "90" }).days).toBe(90);
    for (const days of ["7", "abc", "", "30.5"]) expect(readQuery({ days }).days).toBe(14);
  });

  it("a repeated param counts once: the first value", () => {
    const q = readQuery({ cto: ["app-alfa", "app-beta"], q: ["ACM-9001", "x"], show: ["done", "all"] });
    expect(q).toMatchObject({ cto: "app-alfa", q: "ACM-9001" });
    expect(q.get("show")).toBe("done");
  });

  it("an empty cto is all", () => {
    expect(readQuery({ cto: "" }).cto).toBe("all");
  });
});

describe("href", () => {
  it("defaults are left out", () => {
    expect(href("/work-orders", { cto: "all", days: 14 })).toBe("/work-orders");
  });

  it("cto, days and extra params; empty, null and undefined extras are left out", () => {
    expect(href("/work-orders", { cto: "app-alfa", days: 30 }, { show: "done", n: 2, a: "", b: null, c: undefined })).toBe(
      "/work-orders?cto=app-alfa&days=30&show=done&n=2",
    );
  });

  it("values are URL-encoded", () => {
    expect(href("/log", { cto: "all", days: 14 }, { q: "a b&c" })).toBe("/log?q=a+b%26c");
  });
});

describe("askHref", () => {
  it("keeps every param of the page, repeated ones too, and sets ask", () => {
    expect(askHref("/log", { cto: "app-alfa", tag: ["a", "b"], empty: undefined }, "ACM-9001:2")).toBe(
      "/log?cto=app-alfa&tag=a&tag=b&ask=ACM-9001%3A2",
    );
  });

  it("an `ask` already there is replaced; key score sets score", () => {
    expect(askHref("/", { ask: "old" }, "new")).toBe("/?ask=new");
    expect(askHref("/work-orders", {}, "ACM-9001", "score")).toBe("/work-orders?score=ACM-9001");
  });
});
