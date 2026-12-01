import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { getCosts } from "../lib/data";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { parseCount, readUsage } from "../lib/sources/usage";
import { FIXTURES, NOW, missing } from "./helpers";

beforeAll(() => setHerdrRunner(missing));

type Row = {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cost: number;
  agent: string;
  role: string;
  skill: string | null;
  ticket: string | null;
};
type Bucket = { key: string; cost: number; tokens: number };
const bucket = (list: Bucket[], key: string) => list.find((b) => b.key === key)!;

// Prices (US$ per MTok, input/output/cache read): opus 4/20/0.2, sonnet 2/10/0.1, haiku 0.1/0.5/0.01, fable 8/40/0.2.
// cost = (in*pIn + out*pOut + cacheRead*pCR + w5m*pIn*1.25 + w1h*pIn*2) / 1e6
it("AC6: usage dedupes repeated blocks, prices cache writes 5m/1h, subagent inherits ticket", async () => {
  const rows: Row[] = await readUsage();

  // msg_A (3 lines, 1 response), msg_B, msg_C, msg_D (subagent), msg_E, msg_F, msg_G; the broken line is skipped.
  expect(rows).toHaveLength(7);

  const a = rows.find((r) => r.model === "claude-opus-5-5" && r.input === 1000)!;
  expect(a).toMatchObject({ output: 2000, cacheRead: 10000, cacheWrite5m: 4000, cacheWrite1h: 0 });
  expect(a).toMatchObject({ role: "lead", agent: "lead", ticket: "APO-9001", skill: "orchestrated-development" });
  expect(a.cost).toBeCloseTo((1000 * 4 + 2000 * 20 + 10000 * 0.2 + 4000 * 4 * 1.25) / 1e6, 12); // 0.066

  const b = rows.find((r) => r.model === "claude-opus-5-5" && r.input === 500)!;
  expect(b).toMatchObject({ cacheWrite5m: 0, cacheWrite1h: 3000, ticket: "APO-9001" });
  expect(b.cost).toBeCloseTo((500 * 4 + 1000 * 20 + 20000 * 0.2 + 3000 * 4 * 2) / 1e6, 12); // 0.05

  // A model without a price counts tokens and costs 0.
  const synthetic = rows.find((r) => r.model === "<synthetic>")!;
  expect(synthetic).toMatchObject({ input: 10, output: 5, cost: 0, ticket: "APO-9001" });

  // The subagent transcript inherits the ticket of its session; its agent is attributionAgent.
  const sub = rows.find((r) => r.model === "claude-sonnet-5-5")!;
  expect(sub).toMatchObject({ agent: "opus-xhigh-tdd-expert", ticket: "APO-9001" });
  expect(sub.cost).toBeCloseTo((2000 * 2 + 1000 * 10 + 50000 * 0.1) / 1e6, 12); // 0.019

  // `<command-name>/jidoka` = CTO session; anything else without "State file:" = other.
  const cto = rows.find((r) => r.model === "claude-haiku-5-5")!;
  expect(cto).toMatchObject({ role: "cto", agent: "cto", ticket: null, skill: "jidoka" });
  expect(cto.cost).toBeCloseTo((100000 * 0.1 + 10000 * 0.5) / 1e6, 12); // 0.015

  const other = rows.find((r) => r.model === "claude-fable-5-2")!;
  expect(other).toMatchObject({ role: "other", agent: "other", ticket: null, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
  expect(other.cost).toBeCloseTo((1000 * 8 + 100 * 40) / 1e6, 12); // 0.012
});

it("AC6: costs by agent, CTO, skill, model and ticket over the period", async () => {
  const c = await getCosts({ cto: "all", days: 14, now: NOW });

  // msg_G (2026-10-01) is outside 14 days.
  expect(c.total.cost).toBeCloseTo(0.162, 9);
  expect(c.total.tokens).toBe(205615); // in + out + cache read + cache writes

  expect(bucket(c.byTicket, "APO-9001")).toMatchObject({ tokens: 94515 });
  expect(bucket(c.byTicket, "APO-9001").cost).toBeCloseTo(0.135, 9);

  expect(bucket(c.byAgent, "lead").cost).toBeCloseTo(0.116, 9);
  expect(bucket(c.byAgent, "opus-xhigh-tdd-expert").cost).toBeCloseTo(0.019, 9);
  expect(bucket(c.byAgent, "cto").cost).toBeCloseTo(0.015, 9);
  expect(bucket(c.byAgent, "other").cost).toBeCloseTo(0.012, 9);

  expect(bucket(c.byCto, "olympus").cost).toBeCloseTo(0.135, 9);
  // The CTO session has no ticket: its cwd is the repo of the affinity-platform state.md files.
  expect(bucket(c.byCto, "affinity-platform").cost).toBeCloseTo(0.015, 9);

  expect(bucket(c.bySkill, "orchestrated-development").cost).toBeCloseTo(0.066, 9);
  expect(bucket(c.byModel, "claude-opus-5-5").cost).toBeCloseTo(0.116, 9);
  expect(bucket(c.byModel, "<synthetic>")).toMatchObject({ cost: 0, tokens: 15 });

  // 90 days reach msg_G: 1,000,000 opus input tokens = US$ 4.
  expect((await getCosts({ cto: "all", days: 90, now: NOW })).total.cost).toBeCloseTo(4.162, 9);
});

it("RNF3: second read of an unchanged file does not parse again", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "jidoka-usage-"));
  const homes = process.env.JIDOKA_CLAUDE_HOMES;
  try {
    cpSync(`${FIXTURES}claude-home-a`, join(tmp, "a"), { recursive: true });
    process.env.JIDOKA_CLAUDE_HOMES = join(tmp, "a");

    const first = await readUsage();
    const parsed = parseCount();
    expect(first).toHaveLength(4);

    const second = await readUsage();
    expect(parseCount()).toBe(parsed); // same mtime + size: from memory
    expect(second).toEqual(first);

    // One file changes: only that file is parsed again.
    const lead = join(tmp, "a/projects/-Users-lucas-www-olympus-apo-9001/11111111-1111-4111-8111-111111111111.jsonl");
    appendFileSync(
      lead,
      JSON.stringify({
        type: "assistant",
        message: { model: "claude-opus-5-5", id: "msg_H", role: "assistant", content: [], usage: { input_tokens: 1, output_tokens: 1 } },
        requestId: "req_H",
        timestamp: "2026-11-28T13:00:00.000Z",
        cwd: "/Users/lucas/www/olympus-apo-9001",
        sessionId: "11111111-1111-4111-8111-111111111111",
      }) + "\n",
    );
    const third = await readUsage();
    expect(parseCount()).toBe(parsed + 1);
    expect(third).toHaveLength(5);
  } finally {
    process.env.JIDOKA_CLAUDE_HOMES = homes;
    rmSync(tmp, { recursive: true, force: true });
  }
});
