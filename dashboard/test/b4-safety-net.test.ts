// JIDOKA-TASKS B4-B6 phase 1 (safety net, passes before the change): behavior the screens keep.
// - runMany (lib/plan-many.ts): a result that is not an object with `error` (undefined, a string, { ok }, { id },
//   { joined }) is done; plan-many.test.ts pins order, failures, steps and retries already.
// - getWorkOrder (lib/work-orders.ts), which the task page reads through getTask: the fields the page shows (approvable,
//   asks, rawStatus, goal and plan, score). work-orders-detail.test.ts and tasks.test.ts pin goal, plan, children and
//   the Paper link already; this pins what the task page adds on top of them: the approve gate and the open asks.
// - The per-account settings writers (saveClient, saveLinearToken, saveShortcutToken, clear*) are pinned by
//   client-settings-write.test.ts and client-settings-shortcut.test.ts, and migrateBoards (which reads what they wrote)
//   by board-migrate.test.ts: nothing added here.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

describe("B4 safety net: runMany's done outcome", () => {
  const pick = (id: string) => ({ key: `notification:claude-acme:${id}`, account: "claude-acme", kind: "notification" as const, joins: null });

  it("undefined, a string, { ok }, { id } and { joined } results are all done", async () => {
    const { runMany } = await import("../lib/plan-many");
    const answers: unknown[] = [undefined, "ok", { ok: true }, { ok: true, id: "ACM-470", address: "t1" }, { ok: true, id: "ACM-416", joined: "ACM-414" }];
    const picks = answers.map((_, i) => pick(`n-${i}`));
    const out = await runMany(picks, async (p) => answers[picks.indexOf(p)], () => {});
    expect(out).toEqual({ done: picks.map((p) => p.key), failed: [] });
  });

  it("a null result is done too (only an object with `error` fails)", async () => {
    const { runMany } = await import("../lib/plan-many");
    expect(await runMany([pick("n-9")], async () => null, () => {})).toEqual({ done: [pick("n-9").key], failed: [] });
  });
});

describe("B6 safety net: getWorkOrder gives the task page its gates", () => {
  const T0 = Date.parse("2026-12-08T12:00:00-03:00");
  let R: string;
  let W: string;
  const writeState = (folder: string, status: string, body = "") => {
    mkdirSync(join(W, folder), { recursive: true });
    const fm = [
      `ticket: ${folder}`,
      `title: Work order ${folder}`,
      `url: https://linear.app/acme/issue/${folder}/work-order`,
      "kind: work_order",
      "shape: single",
      "parent: none",
      "repo: /Users/dev/www/app-alfa",
      "pr: none",
      `status: ${status}`,
      "score: 7",
      `updated: ${new Date(T0).toISOString()}`,
    ];
    writeFileSync(join(W, folder, "state.md"), `---\n${fm.join("\n")}\n---\n\n## Needs you\n${body}\n## Log\n`);
  };

  beforeEach(() => {
    vi.resetModules();
    R = realTmp("b4-safety-");
    W = join(R, "workflows");
    mkdirSync(W, { recursive: true });
    vi.stubEnv("HOME", join(R, "Users/dev"));
    vi.stubEnv("JIDOKA_WORKFLOWS", W);
    vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude-acme"));
    writeState("ACM-470", "waiting_approval");
    writeFileSync(join(W, "ACM-470", "goal.md"), "---\ntitle: goal\n---\n\n# Goal of ACM-470\n");
    writeFileSync(join(W, "ACM-470", "plan.md"), "---\ntitle: plan\n---\n\n# Plan of ACM-470\n");
    writeState("ACM-473", "running", `\n- ${new Date(T0).toISOString()} · a1 · question · Limit per day or per hour?\n`);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(R, { recursive: true, force: true });
  });

  it("a plan waiting for approval: approvable, its raw status, goal, plan and score", async () => {
    const d = await (await import("../lib/work-orders")).getWorkOrder("ACM-470");
    expect(d?.approvable).toBe(true);
    expect(d?.rawStatus).toBe("waiting_approval");
    expect(d?.goal?.markdown).toContain("# Goal of ACM-470");
    expect(d?.plan?.markdown).toContain("# Plan of ACM-470");
    expect(d?.score?.value).toBe(7);
  });

  it("a running work order with an open ask: not approvable, the ask with its id and text", async () => {
    const d = await (await import("../lib/work-orders")).getWorkOrder("ACM-473");
    expect(d?.approvable).toBe(false);
    expect(d?.asks.map((a) => [a.id, a.text])).toEqual([["a1", "Limit per day or per hour?"]]);
  });
});
