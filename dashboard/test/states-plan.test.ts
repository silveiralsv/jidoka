// PLANO-SEM-PAI P1 · lib/sources/states.ts toState in the new format. State gains `plan: string | null` (`none` ->
// null), `paused: Date | null`, `approved: Date | null` and `closed: Date | null` (a time, else null); it loses `shape`
// and `parent`, which are not read even when a file still has them (a Lead that rewrites the old fields).
import { describe, expect, it } from "vitest";
import { toState } from "../lib/sources/states";

const fm = (lines: string[]) => `---\n${lines.join("\n")}\n---\n\n## Log\n\n- 2026-12-01T12:00:00-0300 ready: plan approved\n`;
const get = (s: unknown, k: string) => (s as Record<string, unknown>)[k];

describe("toState: a plan record", () => {
  it("AC1: kind plan, ticket, title, url, repo, approved; open (closed null); no status", () => {
    const s = toState(
      fm(["kind: plan", "ticket: P-QUOTES-REDESIGN", 'title: "Quotes redesign"', "url: https://linear.app/acme/project/quotes-redesign", "repo: /Users/dev/www/app-alfa", "approved: 2026-12-18T11:00:00-0300", "closed: none"]),
      "P-QUOTES-REDESIGN",
    );
    expect(s).toMatchObject({ kind: "plan", ticket: "P-QUOTES-REDESIGN", title: "Quotes redesign", url: "https://linear.app/acme/project/quotes-redesign", repo: "/Users/dev/www/app-alfa", status: "" });
    expect(get(s, "approved")).toEqual(new Date("2026-12-18T11:00:00-03:00"));
    expect(get(s, "closed")).toBeNull();
  });

  it("D3: closed with a time is that time", () => {
    const s = toState(fm(["kind: plan", "ticket: P-OLD", "approved: 2026-11-01T10:00:00-0300", "closed: 2026-12-05T10:00:00-0300"]), "P-OLD");
    expect(get(s, "closed")).toEqual(new Date("2026-12-05T10:00:00-03:00"));
  });
});

describe("toState: a ticket work order", () => {
  it("plan: <id> and paused: none", () => {
    const s = toState(fm(["kind: work_order", "ticket: ACM-9801", "plan: P-QUOTES-REDESIGN", "paused: none", "status: ready"]), "ACM-9801");
    expect(get(s, "plan")).toBe("P-QUOTES-REDESIGN");
    expect(get(s, "paused")).toBeNull();
  });

  it("plan: none is null; paused: <time> is that time", () => {
    const s = toState(fm(["kind: work_order", "ticket: ACM-9802", "plan: none", "paused: 2026-12-18T12:00:00-0300", "status: ready"]), "ACM-9802");
    expect(get(s, "plan")).toBeNull();
    expect(get(s, "paused")).toEqual(new Date("2026-12-18T12:00:00-03:00"));
  });

  it("no plan or paused line: null for both", () => {
    const s = toState(fm(["kind: work_order", "ticket: ACM-9803", "status: ready"]), "ACM-9803");
    expect(get(s, "plan")).toBeNull();
    expect(get(s, "paused")).toBeNull();
  });

  it("shape and parent are not read, even when the file still has them", () => {
    const s = toState(fm(["kind: work_order", "ticket: ACM-9804", "shape: child", "parent: ACM-9800", "plan: ACM-9800", "status: ready"]), "ACM-9804");
    expect("shape" in s).toBe(false);
    expect("parent" in s).toBe(false);
    expect(get(s, "plan")).toBe("ACM-9800");
  });
});
