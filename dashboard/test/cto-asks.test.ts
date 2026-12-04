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
import { FIXTURES, NOW, SP_ALFA, SP_GAMA, hcRecorded, missing } from "./helpers";

// 3 app-gama tickets + CTO-app-gama (blocked, 2 open items, pt-BR heading);
// 2 app-alfa tickets + CTO-app-alfa (blocked, 1 open item without a link, en heading).
const WITH = `${FIXTURES}cto-asks/workflows`;
const q = { cto: "all", days: 14, now: NOW };

const DEPLOY =
  "deploy · approve complete-deployment-approval of mail-service 0.0.35 in CircleCI · https://app.circleci.com/pipelines/github/example-org/mail-service/35";
const MERGE = "merge order · choose the merge order of ACM-9101 and ACM-9102";
const ACCESS = "access · grant the Lead read access to the carrier sandbox";

// Temporary roots built from WITH: WITHOUT has no asks file; IDLE has only CTO-app-gama, answered (status: idle, no open item).
let tmp: string;
let WITHOUT: string;
let IDLE: string;
const saved = process.env.JIDOKA_WORKFLOWS;

beforeAll(() => {
  setHerdrRunner(missing); // CTO names come from the most common repo of each space
  tmp = mkdtempSync(join(tmpdir(), "cto-asks-"));
  WITHOUT = join(tmp, "without");
  cpSync(WITH, WITHOUT, { recursive: true });
  rmSync(join(WITHOUT, "CTO-app-gama"), { recursive: true });
  rmSync(join(WITHOUT, "CTO-app-alfa"), { recursive: true });

  IDLE = join(tmp, "idle");
  cpSync(WITHOUT, IDLE, { recursive: true });
  cpSync(join(WITH, "CTO-app-gama"), join(IDLE, "CTO-app-gama"), { recursive: true });
  const file = join(IDLE, "CTO-app-gama", "state.md");
  const idle = readFileSync(file, "utf8")
    .replace("status: blocked", "status: idle")
    .replace(/## Precisa de você\n\n(- .*\n)+/, "## Precisa de você\n\n")
    .concat(
      "- 2026-12-01T12:00:00-0300 answered: deploy approved by Alex\n",
      "- 2026-12-01T12:10:00-0300 answered: merge ACM-9102 first\n",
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

    // waiting = ACM-9101 (plan_ready) + 2 app-gama asks + 1 app-alfa ask.
    expect(o.waiting).toBe(4);

    const gama = row(o, "app-gama");
    expect(gama.waiting).toBe(3);
    expect(gama.state).toBe("waiting");
    expect(gama.needsYou).toHaveLength(3);
    expect(gama.needsYou).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ticket: "ACM-9101" }),
        expect.objectContaining({ ticket: "CTO-app-gama", text: DEPLOY }),
        expect.objectContaining({ ticket: "CTO-app-gama", text: MERGE }),
      ]),
    );

    // The en heading `## Needs you` counts the same; an item without a link keeps only its text.
    const alfa = row(o, "app-alfa");
    expect(alfa.waiting).toBe(1);
    expect(alfa.state).toBe("waiting"); // sc-20102 alone would be "working"
    expect(alfa.needsYou).toEqual([expect.objectContaining({ ticket: "CTO-app-alfa", text: ACCESS })]);

    // The CTO filter keeps the asks of that CTO only.
    expect((await getOverview({ ...q, cto: "app-gama" })).waiting).toBe(3);
    expect((await getOverview({ ...q, cto: "app-alfa" })).waiting).toBe(1);

    // "Needs you" in the Log: the lines of every file that waits for you; from the asks files, only the
    // needs_you lines of open items (CTO-ASK-ID: the answered line and the old needs_you line are left out).
    const you = await getLog({ ...q, kind: "you" });
    expect([...new Set(you.map((e: { ticket: string }) => e.ticket))].sort()).toEqual(["ACM-9101", "CTO-app-alfa", "CTO-app-gama"]);
    expect(you.filter((e: { ticket: string }) => e.ticket === "CTO-app-gama").map((e: { text: string }) => e.text)).toEqual([
      "needs_you: merge order of ACM-9101 and ACM-9102",
      "needs_you: approve deploy mail-service 0.0.35 (CircleCI)",
    ]);
    expect(you.find((e: { ticket: string }) => e.ticket === "CTO-app-gama")).toMatchObject({ cto: "app-gama" });
    expect(you.filter((e: { ticket: string }) => e.ticket === "CTO-app-alfa").map((e: { text: string }) => e.text)).toEqual([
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

    // The root without asks: plans ACM-9101 (stopped), ACM-9102 (auto), sc-20101 (auto, delivered), sc-20102 (stopped).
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
      { cto: "app-alfa", autoIntake: 1, stopped: 1, delivered: 1, leads: 1, queue: 0, prs: 0 },
      { cto: "app-gama", autoIntake: 1, stopped: 1, delivered: 0, leads: 2, queue: 1, prs: 1 },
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
    const ctoLines = idle.all.filter((e: { ticket: string }) => e.ticket === "CTO-app-gama");
    expect(ctoLines.map((e: { text: string }) => e.text)).toEqual([
      "answered: merge ACM-9102 first",
      "answered: deploy approved by Alex",
      "needs_you: merge order of ACM-9101 and ACM-9102",
      "needs_you: approve deploy mail-service 0.0.35 (CircleCI)",
      "answered: credentials sent by Alex",
      "needs_you: staging credentials for ACM-9102",
    ]);
    expect(idle.all).toHaveLength(without.all.length + 6);
    expect(blocked.all).toHaveLength(without.all.length + 5);
  });

  it("AC4: herdr returns status.msg per CTO", async () => {
    // t13t (app-gama) has status.msg "monthly spend limit"; t148 (app-alfa) has no msg.
    setHerdrRunner(hcRecorded);
    try {
      const r = await listCtos();
      const msgs = r.ctos
        .map(({ name, space, msg }: { name: string; space: string; msg: string | null }) => ({ name, space, msg }))
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
      expect(msgs).toEqual([
        { name: "app-alfa", space: SP_ALFA, msg: null },
        { name: "app-gama", space: SP_GAMA, msg: "monthly spend limit" },
      ]);

      // The "Per CTO" row carries the msg of its live CTO.
      setRoot(WITH);
      const o = await getOverview(q);
      expect(row(o, "app-gama")).toMatchObject({ msg: "monthly spend limit" });
      expect(row(o, "app-alfa")).toMatchObject({ msg: null });
    } finally {
      setHerdrRunner(missing);
    }
  });
});
