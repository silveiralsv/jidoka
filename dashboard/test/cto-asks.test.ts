// CTO-ASKS: the CTO asks file (~/claude-workflows/CTO-<repo>/state.md, frontmatter `type: cto`).
// Its open items are the bullets under `## Precisa de você` (pt-BR) or `## Needs you` (en); an item's
// text is the bullet after its timestamp and the " · " that follows it.
// These tests use their own root (fixtures/cto-asks/workflows), so the counts of data.test.ts stay as they are.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getCosts, getCtos, getLog, getOverview, getPlans } from "../lib/data";
import { listCtos, setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, NOW, SP_AFFINITY, SP_OLYMPUS, hcRecorded, missing } from "./helpers";

// 3 olympus tickets + CTO-olympus (blocked, 2 open items, pt-BR heading);
// 2 affinity-platform tickets + CTO-affinity-platform (blocked, 1 open item without a link, en heading).
const WITH = `${FIXTURES}cto-asks/workflows`;
const q = { cto: "all", days: 14, now: NOW };

const DEPLOY =
  "deploy · approve complete-deployment-approval of notification-service 0.0.35 in CircleCI · https://app.circleci.com/pipelines/github/example-org/notification-service/35";
const MERGE = "merge order · choose the merge order of APO-9101 and APO-9102";
const ACCESS = "access · grant the Lead read access to the carrier sandbox";

// Temporary roots built from WITH: WITHOUT has no asks file; IDLE has only CTO-olympus, answered (status: idle, no open item).
let tmp: string;
let WITHOUT: string;
let IDLE: string;
const saved = process.env.JIDOKA_WORKFLOWS;

beforeAll(() => {
  setHerdrRunner(missing); // CTO names come from the most common repo of each space
  tmp = mkdtempSync(join(tmpdir(), "cto-asks-"));
  WITHOUT = join(tmp, "without");
  cpSync(WITH, WITHOUT, { recursive: true });
  rmSync(join(WITHOUT, "CTO-olympus"), { recursive: true });
  rmSync(join(WITHOUT, "CTO-affinity-platform"), { recursive: true });

  IDLE = join(tmp, "idle");
  cpSync(WITHOUT, IDLE, { recursive: true });
  cpSync(join(WITH, "CTO-olympus"), join(IDLE, "CTO-olympus"), { recursive: true });
  const file = join(IDLE, "CTO-olympus", "state.md");
  const idle = readFileSync(file, "utf8")
    .replace("status: blocked", "status: idle")
    .replace(/## Precisa de você\n\n(- .*\n)+/, "## Precisa de você\n\n")
    .concat(
      "- 2026-12-01T12:00:00-0300 answered: deploy approved by Lucas\n",
      "- 2026-12-01T12:10:00-0300 answered: merge APO-9102 first\n",
    );
  writeFileSync(file, idle);
});

afterEach(() => {
  if (saved === undefined) delete process.env.JIDOKA_WORKFLOWS;
  else process.env.JIDOKA_WORKFLOWS = saved;
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const setRoot = (root: string) => {
  process.env.JIDOKA_WORKFLOWS = root;
};

type Row = Awaited<ReturnType<typeof getOverview>>["byCto"][number];
const row = (o: Awaited<ReturnType<typeof getOverview>>, cto: string) => o.byCto.find((r: Row) => r.cto === cto)!;

describe("CTO asks", () => {
  it("AC2: CTO asks count in waiting and in the needs-you log filter", async () => {
    setRoot(WITH);
    const o = await getOverview(q);

    // waiting = APO-9101 (plan_ready) + 2 olympus asks + 1 affinity-platform ask.
    expect(o.waiting).toBe(4);

    const olympus = row(o, "olympus");
    expect(olympus.waiting).toBe(3);
    expect(olympus.state).toBe("waiting");
    expect(olympus.needsYou).toHaveLength(3);
    expect(olympus.needsYou).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ticket: "APO-9101" }),
        expect.objectContaining({ ticket: "CTO-olympus", text: DEPLOY }),
        expect.objectContaining({ ticket: "CTO-olympus", text: MERGE }),
      ]),
    );

    // The en heading `## Needs you` counts the same; an item without a link keeps only its text.
    const affinity = row(o, "affinity-platform");
    expect(affinity.waiting).toBe(1);
    expect(affinity.state).toBe("waiting"); // sc-20102 alone would be "working"
    expect(affinity.needsYou).toEqual([expect.objectContaining({ ticket: "CTO-affinity-platform", text: ACCESS })]);

    // The CTO filter keeps the asks of that CTO only.
    expect((await getOverview({ ...q, cto: "olympus" })).waiting).toBe(3);
    expect((await getOverview({ ...q, cto: "affinity-platform" })).waiting).toBe(1);

    // "Needs you" in the Log: the lines of every file that waits for you; from the asks files, only the
    // needs_you lines of open items (CTO-ASK-ID: the answered line and the old needs_you line are left out).
    const you = await getLog({ ...q, kind: "you" });
    expect([...new Set(you.map((e: { ticket: string }) => e.ticket))].sort()).toEqual(["APO-9101", "CTO-affinity-platform", "CTO-olympus"]);
    expect(you.filter((e: { ticket: string }) => e.ticket === "CTO-olympus").map((e: { text: string }) => e.text)).toEqual([
      "needs_you: merge order of APO-9101 and APO-9102",
      "needs_you: approve deploy notification-service 0.0.35 (CircleCI)",
    ]);
    expect(you.find((e: { ticket: string }) => e.ticket === "CTO-olympus")).toMatchObject({ cto: "olympus" });
    expect(you.filter((e: { ticket: string }) => e.ticket === "CTO-affinity-platform").map((e: { text: string }) => e.text)).toEqual([
      "needs_you: read access to the carrier sandbox",
    ]);
  });

  it("AC3: the CTO asks file is not a ticket", async () => {
    const snapshot = async (root: string) => {
      setRoot(root);
      const [o, plans, costs, ctos, all, you] = await Promise.all([
        getOverview(q),
        getPlans(q),
        getCosts(q),
        getCtos(),
        getLog(q),
        getLog({ ...q, kind: "you" }),
      ]);
      return { o, plans, costs, ctos, all, you };
    };
    const without = await snapshot(WITHOUT);
    const blocked = await snapshot(WITH);
    const idle = await snapshot(IDLE);

    // The root without asks: plans APO-9101 (stopped), APO-9102 (auto), sc-20101 (auto, delivered), sc-20102 (stopped).
    expect(without.o).toMatchObject({ autoIntake: 2, stopped: 2, delivered: 1, waiting: 1 });
    const tickets = (r: Row) => ({
      cto: r.cto,
      autoIntake: r.autoIntake,
      stopped: r.stopped,
      delivered: r.delivered,
      leads: r.leads,
      queue: r.queue,
      prs: r.prs,
    });
    expect(without.o.byCto.map(tickets)).toEqual([
      { cto: "affinity-platform", autoIntake: 1, stopped: 1, delivered: 1, leads: 1, queue: 0, prs: 0 },
      { cto: "olympus", autoIntake: 1, stopped: 1, delivered: 0, leads: 2, queue: 1, prs: 1 },
    ]);

    // With open asks (status: blocked): Leads, queue, PRs, delivered, plans, CTOs and cost per ticket do not change.
    for (const s of [blocked, idle]) {
      expect(s.o).toMatchObject({ autoIntake: 2, stopped: 2, delivered: 1 });
      expect(s.o.series).toEqual(without.o.series);
      expect(s.o.byCto.map(tickets)).toEqual(without.o.byCto.map(tickets));
      expect(s.plans).toEqual(without.plans);
      expect(s.costs.byTicket).toEqual(without.costs.byTicket);
      expect(s.costs.total).toEqual(without.costs.total);
      expect(s.ctos).toEqual(without.ctos);
    }

    // status: idle counts nowhere, not even in waiting.
    expect(idle.o.waiting).toBe(1);
    expect(idle.o.byCto).toEqual(without.o.byCto);
    expect(idle.you).toEqual(without.you);

    // ... but its Log lines stay in the Log.
    const ctoLines = idle.all.filter((e: { ticket: string }) => e.ticket === "CTO-olympus");
    expect(ctoLines.map((e: { text: string }) => e.text)).toEqual([
      "answered: merge APO-9102 first",
      "answered: deploy approved by Lucas",
      "needs_you: merge order of APO-9101 and APO-9102",
      "needs_you: approve deploy notification-service 0.0.35 (CircleCI)",
      "answered: credentials sent by Lucas",
      "needs_you: staging credentials for APO-9102",
    ]);
    expect(idle.all).toHaveLength(without.all.length + 6);
    expect(blocked.all).toHaveLength(without.all.length + 5);
  });

  it("AC4: herdr returns status.msg per CTO", async () => {
    // t13t (olympus) has status.msg "monthly spend limit"; t148 (affinity-platform) has no msg.
    setHerdrRunner(hcRecorded);
    try {
      const r = await listCtos();
      const msgs = r.ctos
        .map(({ name, space, msg }: { name: string; space: string; msg: string | null }) => ({ name, space, msg }))
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
      expect(msgs).toEqual([
        { name: "affinity-platform", space: SP_AFFINITY, msg: null },
        { name: "olympus", space: SP_OLYMPUS, msg: "monthly spend limit" },
      ]);

      // The "Per CTO" row carries the msg of its live CTO.
      setRoot(WITH);
      const o = await getOverview(q);
      expect(row(o, "olympus")).toMatchObject({ msg: "monthly spend limit" });
      expect(row(o, "affinity-platform")).toMatchObject({ msg: null });
    } finally {
      setHerdrRunner(missing);
    }
  });
});
