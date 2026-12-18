// PLANO-SEM-PAI P5 · lib/plan-migrate.ts: the old work orders (parent, child, single) become plan records and tickets
// with `plan:` and `paused:` (AC14, AC16, AC17, RNF1, RNF2). New module.
// - `migratePlans(files: { folder: string; text: string }[], now: Date): { changes: { folder, text }[]; report }`, pure.
//   `files` is the raw state.md text of every folder; `changes` holds only the files that change, work orders before
//   plan records (a run that stops half way leaves the parents in the old format, so a second run still knows them).
// - `report`: `{ plans, closed, withPlan, paused, cleaned, unchanged, notes: string[] }`: plan records made, of them
//   closed, tickets given a plan (not `none`), tickets paused (M4 + M7, each ticket once), work orders that only lost
//   stray `shape`/`parent`, files not in `changes`, one note per odd case.
// - Only frontmatter lines change, and Log lines are added at the end of the Log; every other byte stays, CRLF and a
//   missing trailing newline included. `updated:` is never changed. Log lines are `- <stamp(now)> <text>`.
import { describe, expect, it } from "vitest";
import { stamp } from "../lib/state-write";
import { body, child, current, front, legacy, mixedSet, parent, planRecord, single, stateFile } from "./plan-migrate-fixtures";

const mod = () => import("../lib/plan-migrate");
const NOW = new Date("2026-12-18T15:00:00Z");
const T = stamp(NOW); // 2026-12-18T12:00:00-0300 (TZ is fixed in vitest.config.ts)

type File = { folder: string; text: string };
const run = async (files: File[]) => (await mod()).migratePlans(files, NOW);
const changed = (r: { changes: File[] }, folder: string) => {
  const c = r.changes.find((x) => x.folder === folder);
  if (!c) throw new Error(`${folder} did not change`);
  return c.text;
};
const apply = (files: File[], changes: File[]) => files.map((f) => changes.find((c) => c.folder === f.folder) ?? f);

// The old frontmatter lines, minus the keys that go or change, appear in the new frontmatter byte for byte, in order;
// every key is there once.
function keepsOtherLines(before: string, after: string, touched: string[]) {
  const old = front(before).lines.filter((l) => !touched.some((k) => l.startsWith(`${k}:`)));
  const now = front(after).lines;
  let at = 0;
  for (const l of old) {
    const i = now.indexOf(l, at);
    expect(i, `line kept in order: ${l}`).toBeGreaterThanOrEqual(0);
    at = i + 1;
  }
  const keys = now.map((l) => l.split(":")[0]);
  expect(new Set(keys).size, `no key twice: ${keys.join(",")}`).toBe(keys.length);
}

// The body is the old body plus exactly these Log lines at its end.
function addsLog(before: string, after: string, lines: string[]) {
  const b = body(before);
  const a = body(after);
  expect(a.startsWith(b)).toBe(true);
  const added = a.slice(b.length).split("\n").filter(Boolean);
  expect(added.toSorted()).toEqual(lines.map((l) => `- ${T} ${l}`).toSorted());
}

describe("M1, M2: a parent work order becomes a plan record", () => {
  it("M1: kind plan, keeps ticket/title/url/repo/updated, approved from the first Log line with 'approved', closed none, drops the work order fields", async () => {
    const before = parent("P-BILLING-EXPORT", "on_hold", { stack: true });
    const r = await run([{ folder: "P-BILLING-EXPORT", text: before }]);
    const after = changed(r, "P-BILLING-EXPORT");
    const f = front(after);

    expect(f.get("kind")).toBe("plan");
    expect(f.get("ticket")).toBe("P-BILLING-EXPORT");
    expect(f.get("title")).toBe('"Project P-BILLING-EXPORT"');
    expect(f.get("url")).toBe("https://linear.app/acme/project/p-billing-export");
    expect(f.get("repo")).toBe("/Users/dev/www/app-alfa");
    expect(f.get("updated")).toBe("2026-12-10T09:00:00-0300");
    // "converted to v2 ... plan approved" comes before "APPROVED by Alex"
    expect(f.get("approved")).toBe("2026-12-02T11:00:00-0300");
    expect(f.get("closed")).toBe("none");
    for (const k of ["status", "shape", "parent", "depends_on", "score", "type", "space", "worktree", "planner", "lead", "pr", "stack"])
      expect(f.values(k), k).toEqual([]);
    keepsOtherLines(before, after, ["kind", "status", "shape", "parent", "depends_on", "score", "type", "space", "worktree", "planner", "lead", "pr", "stack"]);
    addsLog(before, after, ["migrated: plan record (was a parent work order, status on_hold)"]);
    expect(r.report.plans).toBe(1);
    expect(r.report.closed).toBe(0);
  });

  it("M1: 'approved' in any case; only Log lines count, not other sections", async () => {
    const before = parent("P-MAIL-RELAY", "ready", {
      log: ["2026-12-01T10:00:00-0300 planning: plan requested (dashboard)", '2026-12-04T16:20:00-0300 APPROVED by Alex: "ok"', "2026-12-05T10:00:00-0300 approved by the user"],
      extra: "\n- 2026-11-30T09:00:00-0300 the scope was approved in the kickoff\n",
    });
    const r = await run([{ folder: "P-MAIL-RELAY", text: before }]);

    expect(front(changed(r, "P-MAIL-RELAY")).get("approved")).toBe("2026-12-04T16:20:00-0300");
  });

  it("M1: no approval line → approved is the file's updated; no updated either → now", async () => {
    const log = ["2026-12-01T10:00:00-0300 planning: plan requested (dashboard)"];
    const r = await run([
      { folder: "P-A", text: parent("P-A", "ready", { log, updated: "2026-12-08T07:00:00-0300" }) },
      { folder: "P-B", text: parent("P-B", "ready", { log, updated: null }) },
    ]);

    expect(front(changed(r, "P-A")).get("approved")).toBe("2026-12-08T07:00:00-0300");
    expect(front(changed(r, "P-B")).get("approved")).toBe(T);
  });

  it("M2: a parent done or cancelled is closed at its updated", async () => {
    const r = await run([
      { folder: "P-DONE", text: parent("P-DONE", "done", { updated: "2026-12-09T18:00:00-0300" }) },
      { folder: "P-GONE", text: parent("P-GONE", "cancelled", { updated: "2026-12-07T17:00:00-0300" }) },
      { folder: "P-LIVE", text: parent("P-LIVE", "running") },
    ]);

    expect(front(changed(r, "P-DONE")).get("closed")).toBe("2026-12-09T18:00:00-0300");
    expect(front(changed(r, "P-GONE")).get("closed")).toBe("2026-12-07T17:00:00-0300");
    expect(front(changed(r, "P-LIVE")).get("closed")).toBe("none");
    addsLog(parent("P-DONE", "done", { updated: "2026-12-09T18:00:00-0300" }), changed(r, "P-DONE"), [
      "migrated: plan record (was a parent work order, status done)",
    ]);
    expect(r.report.plans).toBe(3);
    expect(r.report.closed).toBe(2);
  });
});

describe("M3, M4, M5: a child work order points to its plan", () => {
  it("M3: drops shape and parent, adds plan and paused none, status unchanged, nothing else changes", async () => {
    const before = child("ACM-103", "P-BILLING-EXPORT", "implementing", { dependsOn: "ACM-101" });
    const r = await run([
      { folder: "ACM-103", text: before },
      { folder: "P-BILLING-EXPORT", text: parent("P-BILLING-EXPORT", "running") },
    ]);
    const after = changed(r, "ACM-103");
    const f = front(after);

    expect(f.get("kind")).toBe("work_order");
    expect(f.values("plan")).toEqual(["P-BILLING-EXPORT"]);
    expect(f.values("paused")).toEqual(["none"]);
    expect(f.values("shape")).toEqual([]);
    expect(f.values("parent")).toEqual([]);
    expect(f.get("status")).toBe("implementing");
    expect(f.get("depends_on")).toBe("ACM-101");
    expect(f.get("updated")).toBe("2026-12-11T08:30:00-0300");
    expect(f.values("stack")).toEqual([]);
    keepsOtherLines(before, after, ["shape", "parent"]);
    expect(body(after)).toBe(body(before)); // M3 alone writes no Log line
    expect(r.report.withPlan).toBe(1);
    expect(r.report.paused).toBe(0);
  });

  it("M4: a ready child of an on_hold parent is paused now with a Log line; its other children are not", async () => {
    const files = [
      { folder: "ACM-101", text: child("ACM-101", "P-BILLING-EXPORT", "ready") },
      { folder: "ACM-103", text: child("ACM-103", "P-BILLING-EXPORT", "implementing") },
      { folder: "ACM-104", text: child("ACM-104", "P-BILLING-EXPORT", "done") },
      { folder: "ACM-105", text: child("ACM-105", "P-BILLING-EXPORT", "blocked") },
      { folder: "P-BILLING-EXPORT", text: parent("P-BILLING-EXPORT", "on_hold") },
    ];
    const r = await run(files);

    const ready = changed(r, "ACM-101");
    expect(front(ready).get("paused")).toBe(T);
    expect(front(ready).get("status")).toBe("ready");
    addsLog(files[0].text, ready, ["paused: project pause moved to the ticket"]);
    for (const folder of ["ACM-103", "ACM-104", "ACM-105"]) {
      const f = front(changed(r, folder));
      expect(f.get("paused"), folder).toBe("none");
      expect(f.get("plan"), folder).toBe("P-BILLING-EXPORT");
    }
    expect(r.report.paused).toBe(1);
  });

  it("M4: a ready child of a parent that is not on_hold is not paused", async () => {
    const r = await run([
      { folder: "ACM-101", text: child("ACM-101", "P-BILLING-EXPORT", "ready") },
      { folder: "P-BILLING-EXPORT", text: parent("P-BILLING-EXPORT", "ready") },
    ]);

    expect(front(changed(r, "ACM-101")).get("paused")).toBe("none");
    expect(r.report.paused).toBe(0);
  });

  it("M5: a parent with stack: true gives stack: true to each of its children, and only to them", async () => {
    const r = await run([
      { folder: "ACM-101", text: child("ACM-101", "P-STACKED", "ready") },
      { folder: "ACM-102", text: child("ACM-102", "P-STACKED", "done") },
      { folder: "ACM-201", text: child("ACM-201", "P-FLAT", "ready") },
      { folder: "P-FLAT", text: parent("P-FLAT", "running") },
      { folder: "P-STACKED", text: parent("P-STACKED", "running", { stack: true }) },
    ]);

    expect(front(changed(r, "ACM-101")).values("stack")).toEqual(["true"]);
    expect(front(changed(r, "ACM-102")).values("stack")).toEqual(["true"]);
    expect(front(changed(r, "ACM-201")).values("stack")).toEqual([]);
    expect(front(changed(r, "P-STACKED")).values("stack")).toEqual([]);
  });
});

describe("M6, M7: single work orders and on_hold", () => {
  it("M6: a single drops shape and parent, gets plan none and paused none, and is not counted as a ticket with a plan", async () => {
    const before = single("ACM-301", "pr_open");
    const r = await run([{ folder: "ACM-301", text: before }]);
    const after = changed(r, "ACM-301");
    const f = front(after);

    expect(f.values("plan")).toEqual(["none"]);
    expect(f.values("paused")).toEqual(["none"]);
    expect(f.values("shape")).toEqual([]);
    expect(f.values("parent")).toEqual([]);
    expect(f.get("status")).toBe("pr_open");
    keepsOtherLines(before, after, ["shape", "parent"]);
    expect(body(after)).toBe(body(before));
    expect(r.report.withPlan).toBe(0);
  });

  it("M7: a non-parent on_hold work order becomes ready, paused at its updated, with a Log line", async () => {
    const before = single("ACM-302", "on_hold");
    const r = await run([{ folder: "ACM-302", text: before }]);
    const after = changed(r, "ACM-302");
    const f = front(after);

    expect(f.get("status")).toBe("ready");
    expect(f.get("paused")).toBe("2026-12-12T14:00:00-0300");
    expect(f.get("updated")).toBe("2026-12-12T14:00:00-0300");
    keepsOtherLines(before, after, ["shape", "parent", "status"]);
    addsLog(before, after, ["paused: was on_hold"]);
    expect(r.report.paused).toBe(1);
  });

  it("M7: with no updated, paused is now", async () => {
    const r = await run([{ folder: "ACM-303", text: single("ACM-303", "on_hold", { updated: null }) }]);

    expect(front(changed(r, "ACM-303")).get("paused")).toBe(T);
  });

  it("M7 on a child of an on_hold parent: ready, paused at its updated, one Log line, counted once", async () => {
    const before = child("ACM-106", "P-BILLING-EXPORT", "on_hold");
    const r = await run([
      { folder: "ACM-106", text: before },
      { folder: "P-BILLING-EXPORT", text: parent("P-BILLING-EXPORT", "on_hold") },
    ]);
    const after = changed(r, "ACM-106");

    expect(front(after).get("status")).toBe("ready");
    expect(front(after).get("paused")).toBe("2026-12-11T08:30:00-0300");
    expect(front(after).get("plan")).toBe("P-BILLING-EXPORT");
    addsLog(before, after, ["paused: was on_hold"]);
    expect(r.report.paused).toBe(1);
  });
});

describe("M8: new format, stray fields, idempotence", () => {
  it("a work order already in the new format and a plan record do not change", async () => {
    const r = await run([
      { folder: "ACM-401", text: current("ACM-401", "P-BILLING-EXPORT") },
      { folder: "ACM-402", text: current("ACM-402", "none", "implementing") },
      { folder: "P-BILLING-EXPORT", text: planRecord("P-BILLING-EXPORT") },
    ]);

    expect(r.changes).toEqual([]);
    expect(r.report).toEqual({ plans: 0, closed: 0, withPlan: 0, paused: 0, cleaned: 0, unchanged: 3, notes: [] });
  });

  it("a work order with plan: and stray shape/parent (written back by a live Lead) only loses those two lines", async () => {
    const clean = current("ACM-403", "P-BILLING-EXPORT", "implementing");
    const stray = clean.replace("plan: P-BILLING-EXPORT\n", "plan: P-BILLING-EXPORT\nshape: child\n").replace("updated:", "parent: P-BILLING-EXPORT\nupdated:");
    const r = await run([
      { folder: "ACM-403", text: stray },
      { folder: "P-BILLING-EXPORT", text: planRecord("P-BILLING-EXPORT") },
    ]);

    expect(changed(r, "ACM-403")).toBe(clean);
    expect(r.changes).toHaveLength(1);
    expect(r.report).toMatchObject({ cleaned: 1, withPlan: 0, paused: 0, plans: 0, unchanged: 1 });
  });

  it("running on its own output changes nothing", async () => {
    const files = mixedSet();
    const once = await run(files);
    const twice = await run(apply(files, once.changes));

    expect(once.changes.length).toBeGreaterThan(0);
    expect(twice.changes).toEqual([]);
    expect(twice.report).toMatchObject({ plans: 0, closed: 0, withPlan: 0, paused: 0, cleaned: 0, unchanged: files.length, notes: [] });
  });

  it("changes list the work orders before the plan records", async () => {
    const r = await run(mixedSet());
    const kinds = r.changes.map((c: File) => front(c.text).get("kind"));

    expect(kinds.lastIndexOf("work_order")).toBeLessThan(kinds.indexOf("plan"));
  });

  it("a child whose parent is already a plan record (a run stopped half way) gets plan: <parent>, with no note", async () => {
    const r = await run([
      { folder: "ACM-101", text: child("ACM-101", "P-BILLING-EXPORT", "implementing") },
      { folder: "P-BILLING-EXPORT", text: planRecord("P-BILLING-EXPORT") },
    ]);

    expect(front(changed(r, "ACM-101")).get("plan")).toBe("P-BILLING-EXPORT");
    expect(r.report.notes).toEqual([]);
    expect(r.report.withPlan).toBe(1);
  });
});

describe("odd cases", () => {
  it("a child whose parent folder is missing, or a legacy file with no kind: plan none, a note, and a Log line", async () => {
    const missing = child("ACM-501", "P-GONE", "done");
    const toLegacy = child("ACM-502", "LEGACY-1", "done");
    const r = await run([
      { folder: "ACM-501", text: missing },
      { folder: "ACM-502", text: toLegacy },
      { folder: "LEGACY-1", text: legacy("LEGACY-1", "done") },
    ]);

    expect(front(changed(r, "ACM-501")).get("plan")).toBe("none");
    expect(front(changed(r, "ACM-502")).get("plan")).toBe("none");
    expect(front(changed(r, "ACM-501")).values("parent")).toEqual([]);
    addsLog(missing, changed(r, "ACM-501"), ["migrated: parent P-GONE is not a plan"]);
    addsLog(toLegacy, changed(r, "ACM-502"), ["migrated: parent LEGACY-1 is not a plan"]);
    expect(r.report.notes).toHaveLength(2);
    expect(r.report.notes.find((n: string) => n.includes("ACM-501"))).toContain("P-GONE");
    expect(r.report.notes.find((n: string) => n.includes("ACM-502"))).toContain("LEGACY-1");
    expect(r.report.withPlan).toBe(0);
    expect(r.report.plans).toBe(0);
  });

  it("a file with no kind, a kind: plan file, and a kind other than work_order/plan are never changed", async () => {
    const cto = stateFile(
      [
        ["kind", "cto"],
        ["ticket", "CTO-acme"],
        ["shape", "parent"],
        ["status", "on_hold"],
        ["updated", "2026-12-01T10:00:00-0300"],
      ],
      ["2026-12-01T10:00:00-0300 started"],
    );
    const chat = cto.replace("kind: cto", "kind: chat").replace("CTO-acme", "CHAT-1");
    const r = await run([
      { folder: "CHAT-1", text: chat },
      { folder: "CTO-acme", text: cto },
      { folder: "LEGACY-1", text: legacy("LEGACY-1", "on_hold", "P-BILLING-EXPORT") },
      { folder: "P-BILLING-EXPORT", text: planRecord("P-BILLING-EXPORT", "2026-12-09T18:00:00-0300") },
    ]);

    expect(r.changes).toEqual([]);
    expect(r.report.unchanged).toBe(4);
  });

  it("CRLF line endings stay CRLF, with no bare LF added", async () => {
    const lf = single("ACM-302", "on_hold");
    const crlf = lf.replace(/\n/g, "\r\n");
    const r = await run([{ folder: "ACM-302", text: crlf }]);
    const after = changed(r, "ACM-302");

    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
    expect(after.endsWith("\r\n")).toBe(true);
    const viaLf = (await run([{ folder: "ACM-302", text: lf }])).changes[0].text;
    expect(after).toBe(viaLf.replace(/\n/g, "\r\n"));
  });

  it("a file with no trailing newline keeps none, and the Log line goes at its end", async () => {
    const before = single("ACM-302", "on_hold").replace(/\n$/, "");
    const r = await run([{ folder: "ACM-302", text: before }]);
    const after = changed(r, "ACM-302");

    expect(after.endsWith("\n")).toBe(false);
    expect(body(after)).toBe(`${body(before)}\n- ${T} paused: was on_hold`);
  });

  it("a title with quotes and colons survives byte for byte", async () => {
    const before = single("ACM-301", "ready");
    const r = await run([{ folder: "ACM-301", text: before }]);

    expect(front(changed(r, "ACM-301")).lines).toContain('title: "Fix the "export" button: wrong header"');
  });
});

describe("the report on a mixed set (AC14, AC16)", () => {
  it("counts plans, closed, tickets with a plan, paused; after applying, no work order or plan record has shape:", async () => {
    const files = mixedSet();
    const r = await run(files);

    expect(r.report).toEqual({ plans: 2, closed: 1, withPlan: 5, paused: 3, cleaned: 0, unchanged: 2, notes: [] });
    expect(r.changes.map((c: File) => c.folder).toSorted()).toEqual(
      ["ACM-101", "ACM-102", "ACM-103", "ACM-201", "ACM-202", "ACM-301", "ACM-302", "P-BILLING-EXPORT", "P-MAIL-RELAY"],
    );
    for (const f of apply(files, r.changes)) {
      const kind = front(f.text).get("kind");
      if (kind === "work_order" || kind === "plan") {
        expect(front(f.text).values("shape"), f.folder).toEqual([]);
        expect(front(f.text).values("parent"), f.folder).toEqual([]);
      }
    }
    const paused = apply(files, r.changes).filter((f) => (front(f.text).get("paused") ?? "none") !== "none");
    expect(paused.map((f) => f.folder).toSorted()).toEqual(["ACM-101", "ACM-102", "ACM-302"]);
    expect(paused.every((f) => front(f.text).get("status") === "ready")).toBe(true);
  });

  it("the input is not mutated", async () => {
    const files = mixedSet();
    const copy = structuredClone(files);
    await run(files);

    expect(files).toEqual(copy);
  });
});
