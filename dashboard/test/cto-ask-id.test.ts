// CTO-ASK-ID: an id per CTO ask ("a<N>") and its why, recommendation and after-your-answer lines.
// - The asks file item: "- <time> · a3 · <kind> · <what> · <where>", with sub-bullets "Por quê:" / "Why:",
//   "Recomendação:" / "Recommendation:", "Depois da resposta:" / "After your answer:".
// - The Log: "needs_you a3: ..." and "answered a3: ...".
// - lib/data.ts: getAsk (status, why, recommendation, after, answer, thread), getLog rows (id, ask, answer), the "you" filter.
// - lib/conversation.ts `forAsk(entries, id)`: the "Re: <id> ·" messages and the CTO answers after each.
// - lib/reply.ts sendReply: "Re: <id> · <kind> · <what without link>: <text>"; an answered ask is refused.
// The modules are loaded per test, so each test fails on its own. Own root: fixtures/cto-ask-id/workflows.
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, missing, type Run } from "./helpers";

const conversation = () => import("../lib/conversation");
const reply = () => import("../lib/reply");
const data = () => import("../lib/data");

// CTO-olympus (pt-BR, new format): open items a1 (no "Depois da resposta") and a3; Log needs_you a1, a2, a3,
// answered a2, answered a9 (no needs_you a9), and two old lines without id (needs_you with no item, answered).
// CTO-affinity-platform (en, new format): open item a7. CTO-legacy-app (old format, no ids, no live CTO): 2 items.
// APO-9301 (plan_ready), APO-9302 (implementing) and APO-9303 (on_hold, waits for another person) are Lead tickets.
const ROOT = `${FIXTURES}cto-ask-id/workflows`;
// The olympus CTO screen: "Re: a2", "Re: a3" (twice), "Re: a31", an hc message from a Lead, and the CTO answers.
const SCREEN = readFileSync(`${FIXTURES}cto-ask-id/screen-cto.txt`, "utf8");
const NOW = new Date("2026-12-02T18:00:00-03:00");
const q = { cto: "all", days: 14, now: NOW };
const at = (s: string) => new Date(`${s}-03:00`);

const A3_WHAT = "Remove SendGrid (APO-6557): abrir ticket de follow-up dos 68% de depósitos sem sale_payment?";
const A3_URL = "https://github.com/example-org/olympus/pull/5463";
const A1_URL = "https://app.circleci.com/pipelines/github/example-org/notification-service/36";
const RE_A3 = `Re: a3 · decision · ${A3_WHAT}`;

// The talk of a3 on SCREEN: both "Re: a3 ·" messages and, after each, at most the first 2 CTO entries before the
// next user message (round 2: the CTO's unrelated talk after the answer, "Watch: ...", is left out).
const THREAD_A3 = [
  { role: "you", text: `${RE_A3}: Me explica melhor` },
  { role: "cto", text: "A #5463 tira o SendGrid do olympus. Em 68% dos depósitos não há sale_payment,\nentão o e-mail de depósito pago não sai." },
  { role: "cto", text: "Minha recomendação: abrir um ticket separado. Ele não bloqueia o P11." },
  { role: "you", text: `${RE_A3}: Pode abrir` },
  { role: "cto", text: "Abro o ticket no Linear e te mando o link." },
  { role: "cto", text: "Ticket aberto: APO-6601." },
];
const THREAD_A2 = [
  { role: "you", text: "Re: a2 · question · a fala do TL vale como o OK do Marketing para o P11 (APO-9302)?: Sim, vale." },
  { role: "cto", text: "Anotei: a fala do TL vale como o OK do Marketing para o P11." },
];

// A recorded hc: `ls` and `get` from fixtures/herdr, `read` = SCREEN, `send` resolves. Every call goes to `calls`.
function hc(calls: string[][]): Run {
  const read = (p: string) => readFileSync(FIXTURES + p, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") return read("herdr/ls.json");
    if (args[0] === "get") return read(`herdr/get-${args[1]}.json`);
    if (args[0] === "read") return SCREEN;
    if (args[0] === "send") return "";
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}
const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");

const saved = process.env.JIDOKA_WORKFLOWS;
let calls: string[][];
beforeEach(() => {
  calls = [];
  process.env.JIDOKA_WORKFLOWS = ROOT;
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "lucas@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  setHerdrRunner(hc(calls));
});
afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
  if (saved === undefined) delete process.env.JIDOKA_WORKFLOWS;
  else process.env.JIDOKA_WORKFLOWS = saved;
});

type Row = { at: Date; text: string; ticket: string; id?: string | null; ask?: string | null; ref: string | null; answer?: { at: Date | null; text: string } | null };
// The fields of a Log row this ticket adds; an absent id/ask/answer counts as null.
const view = (e: Row) => ({ text: e.text, id: e.id ?? null, ask: e.ask ?? null, ref: e.ref ?? null, answer: e.answer ?? null });

describe("AC1: the id and the three lines of an ask (getAsk)", () => {
  it("AC1: a pt-BR item has its id in the ref, and its Por quê, Recomendação and Depois da resposta", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a3" })).toMatchObject({
      ref: "CTO-olympus:a3",
      cto: "olympus",
      ctoAddress: "t13t",
      status: "open",
      // The id is not part of the kind or the text.
      ask: { kind: "decision", text: A3_WHAT, at: at("2026-12-02T11:15:38"), url: A3_URL },
      links: { where: A3_URL },
      why: "68% dos depósitos não têm sale_payment, então não sai o e-mail de depósito pago.",
      recommendation: "abrir um ticket separado; não bloqueia o P11.",
      after: "eu abro o ticket no Linear e te mando o link.",
      answer: null,
    });
  });

  it("AC1: an item without one of the three lines still parses; the missing one is null", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a1" })).toMatchObject({
      ref: "CTO-olympus:a1",
      status: "open",
      ask: { kind: "deploy", text: "aprovar o deploy da release 0.0.36 do notification-service no CircleCI", at: at("2026-12-02T10:05:00"), url: A1_URL },
      why: "a release leva a Tag do tipo de e-mail para produção.",
      recommendation: "aprovar agora; o CI está verde.",
      after: null,
      answer: null,
    });
  });

  it("AC1: an en item has its Why, Recommendation and After your answer", async () => {
    const { getAsk } = await data();
    const a = await getAsk({ ref: "CTO-affinity-platform:a7" });
    expect(a).toMatchObject({
      ref: "CTO-affinity-platform:a7",
      cto: "affinity-platform",
      ctoAddress: "t148",
      status: "open",
      ask: { kind: "access", text: "grant the Lead read access to the carrier sandbox", at: at("2026-12-02T09:00:00") },
      why: "the Lead cannot reproduce sc-20002 without the sandbox.",
      recommendation: "grant read-only access for one week.",
      after: "I tell the Lead to reproduce the bug and send you the evidence.",
      answer: null,
    });
    expect(a!.ask.url).toBeUndefined();
  });

  it("AC1: the sub-bullets are not items: each asks file keeps its number of open items", async () => {
    const { getOverview } = await data();
    setHerdrRunner(missing);
    const o = await getOverview(q);
    const asks = o.byCto.flatMap((r: { needsYou: { ticket: string; ref: string | null; text: string | null }[] }) =>
      r.needsYou.filter((n) => n.ticket.startsWith("CTO-")),
    );
    expect(asks.map((a: { ref: string | null }) => a.ref)).toEqual(
      expect.arrayContaining(["CTO-olympus:a1", "CTO-olympus:a3", "CTO-affinity-platform:a7", "CTO-legacy-app:0", "CTO-legacy-app:1"]),
    );
    expect(asks).toHaveLength(5);
    expect(o.waitingAsks).toBe(5);
    // The item text in the overview has no id and no sub-bullet.
    expect(asks.find((a: { ref: string | null }) => a.ref === "CTO-olympus:a3")).toMatchObject({ text: `decision · ${A3_WHAT} · ${A3_URL}` });
  });
});

describe("AC2: the state of an ask in the Log (getLog)", () => {
  it("AC2: needs_you a1 and a3 are open, a2 is answered with the time and text of answered a2, and answered a2 opens a2", async () => {
    setHerdrRunner(missing);
    const { getLog } = await data();
    const rows = (await getLog(q)).filter((e: Row) => e.ticket === "CTO-olympus").map(view);
    expect(rows).toEqual([
      // answered without its needs_you line: a common line, no link.
      { text: "answered a9: an answer whose needs_you line is not in the file", id: "a9", ask: null, ref: null, answer: null },
      { text: "answered a2: o TL vale como OK do Marketing", id: "a2", ask: null, ref: "CTO-olympus:a2", answer: null },
      { text: "needs_you a3: follow-up dos 68% de depósitos sem sale_payment", id: "a3", ask: "open", ref: "CTO-olympus:a3", answer: null },
      {
        text: "needs_you a2: a fala do TL vale como o OK do Marketing para o P11?",
        id: "a2",
        ask: "answered",
        ref: "CTO-olympus:a2",
        // Round 2: from the "Resposta:" line of the a2 item under "## Respondidos", not from the answered Log line.
        answer: { at: at("2026-12-02T12:20:00"), text: "sim, a fala do TL vale como o OK" },
      },
      { text: "needs_you a1: deploy da 0.0.36 do notification-service", id: "a1", ask: "open", ref: "CTO-olympus:a1", answer: null },
      // a5 is only in the Log (its item left "## Respondidos"): the answer comes from the answered Log line.
      { text: "answered a5: pode rodar", id: "a5", ask: null, ref: "CTO-olympus:a5", answer: null },
      { text: "needs_you a5: rodar o backfill dos depósitos?", id: "a5", ask: "answered", ref: "CTO-olympus:a5", answer: { at: at("2026-12-01T15:30:00"), text: "pode rodar" } },
      // Old lines without id: an answered line is a common line; a needs_you line with no open item is history.
      { text: "answered: credentials sent by Lucas", id: null, ask: null, ref: null, answer: null },
      { text: "needs_you: staging credentials for APO-9302", id: null, ask: "history", ref: null, answer: null },
    ]);
  });

  it("AC2: an old file without ids: needs_you lines of open items are open with a positional ref, the others are history", async () => {
    setHerdrRunner(missing);
    const { getLog } = await data();
    const rows = (await getLog(q)).filter((e: Row) => e.ticket === "CTO-legacy-app").map(view);
    expect(rows).toEqual([
      { text: "needs_you: approve the legacy-app deploy", id: null, ask: "open", ref: "CTO-legacy-app:1", answer: null },
      { text: "needs_you: merge order of APO-9301 and APO-9302", id: null, ask: "open", ref: "CTO-legacy-app:0", answer: null },
      { text: "answered: key rotated by Lucas", id: null, ask: null, ref: null, answer: null },
      { text: "needs_you: rotate the staging key", id: null, ask: "history", ref: null, answer: null },
    ]);
  });

  it("AC2: the lines of Lead tickets have no ask state and no ref", async () => {
    setHerdrRunner(missing);
    const { getLog } = await data();
    const rows = (await getLog(q)).filter((e: Row) => !e.ticket.startsWith("CTO-")).map(view); // APO-9301, APO-9302, APO-9303: 2 lines each
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r).toMatchObject({ id: null, ask: null, ref: null, answer: null });
  });
});

describe("AC3: the needs-you filter counts the open asks", () => {
  it("AC3: from the asks files only the open needs_you lines; the count of CTO-olympus is its 2 open items", async () => {
    setHerdrRunner(missing);
    const { getLog } = await data();
    const you = await getLog({ ...q, kind: "you" });
    const of = (ticket: string) => you.filter((e: Row) => e.ticket === ticket).map((e: Row) => e.text);
    expect(of("CTO-olympus")).toEqual([
      "needs_you a3: follow-up dos 68% de depósitos sem sale_payment",
      "needs_you a1: deploy da 0.0.36 do notification-service",
    ]);
    expect(of("CTO-affinity-platform")).toEqual(["needs_you a7: read access to the carrier sandbox"]);
    // An old file: the needs_you lines that match an open item.
    expect(of("CTO-legacy-app")).toEqual(["needs_you: approve the legacy-app deploy", "needs_you: merge order of APO-9301 and APO-9302"]);
    for (const e of you.filter((e: Row) => e.ticket.startsWith("CTO-"))) expect(e).toMatchObject({ ask: "open" });
    expect(you.filter((e: Row) => e.ticket.startsWith("CTO-"))).toHaveLength(5);
  });

  it("AC3: a Lead ticket that waits for you is one row, its latest line; an on_hold ticket is not there", async () => {
    setHerdrRunner(missing);
    const { getLog } = await data();
    const you = await getLog({ ...q, kind: "you" });
    // APO-9301 is plan_ready (2 lines). APO-9303 is on_hold: it waits for another person, not for you.
    expect(you.filter((e: Row) => !e.ticket.startsWith("CTO-")).map((e: Row) => [e.ticket, e.text])).toEqual([
      ["APO-9301", "plan_ready: plan.md (1 decision for Lucas)"],
    ]);
    // The other filters keep every line of the ticket.
    const all = await getLog({ ...q, kind: "all" });
    expect(all.filter((e: Row) => e.ticket === "APO-9301")).toHaveLength(2);
    expect(all.filter((e: Row) => e.ticket === "APO-9303").map((e: Row & { stage?: string | null }) => e.stage)).toEqual([null, "on_hold"]);
  });

  it("an on_hold ticket does not wait for you in Overview and is not a live Lead", async () => {
    setHerdrRunner(missing);
    const { getOverview } = await data();
    const o = await getOverview(q);
    expect(o).toMatchObject({ waitingPlans: 1, waitingBlocked: 0 }); // APO-9301 only
  });
});

describe("AC4: the ref of an ask", () => {
  it("AC4: 'CTO-olympus:a3' opens a3, and an old file opens by position", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a3" })).toMatchObject({ ref: "CTO-olympus:a3", ask: { text: A3_WHAT } });
    expect(await getAsk({ ref: "CTO-affinity-platform:a7" })).toMatchObject({ ask: { kind: "access" } });

    const legacy = await getAsk({ ref: "CTO-legacy-app:1" });
    expect(legacy).toMatchObject({
      ref: "CTO-legacy-app:1",
      cto: "legacy-app",
      ctoAddress: null, // no live CTO in that space
      status: "open",
      ask: { kind: "deploy", text: "approve the legacy-app deploy", at: at("2026-12-02T08:30:00"), url: "https://app.circleci.com/pipelines/github/example-org/legacy-app/12" },
      why: null,
      recommendation: null,
      after: null,
      answer: null,
      thread: null, // no id: the panel shows the whole conversation
    });
    expect(await getAsk({ ref: "CTO-legacy-app:0" })).toMatchObject({ ask: { kind: "merge order", text: "choose the merge order of APO-9301 and APO-9302" } });
  });

  it("AC4: an unknown id is null, and so is an id with only an answered line", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a3" })).not.toBeNull();
    for (const ref of ["CTO-olympus:a4", "CTO-olympus:a9", "CTO-olympus:a", "CTO-affinity-platform:a3", "CTO-legacy-app:2", "APO-9301:a1"])
      expect(await getAsk({ ref })).toBeNull();
  });

  it("AC4: an id written twice by mistake opens the first open item", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "cto-ask-id-"));
    try {
      cpSync(ROOT, tmp, { recursive: true });
      const file = join(tmp, "CTO-affinity-platform", "state.md");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace(
          "\n## Log",
          "- 2026-12-02T09:30:00-0300 · a7 · question · a second item with the same id\n  - Why: a copy by mistake.\n\n## Log",
        ),
      );
      appendFileSync(file, "- 2026-12-02T09:30:00-0300 needs_you a7: a second item with the same id\n");
      process.env.JIDOKA_WORKFLOWS = tmp;
      const { getAsk } = await data();
      expect(await getAsk({ ref: "CTO-affinity-platform:a7" })).toMatchObject({
        ask: { kind: "access", text: "grant the Lead read access to the carrier sandbox" },
        why: "the Lead cannot reproduce sc-20002 without the sandbox.",
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("AC5: the conversation of one ask", () => {
  it("AC5: forAsk keeps the 'Re: <id> ·' messages and the CTO answers after each, up to the next user message", async () => {
    const { extractConversation, forAsk } = await conversation();
    const entries = extractConversation(SCREEN);
    expect(forAsk(entries, "a3")).toEqual(THREAD_A3); // not "Re: a31", not the Lead's hc message nor its answer
    expect(forAsk(entries, "a2")).toEqual(THREAD_A2);
    expect(forAsk(entries, "a1")).toEqual([]);
    expect(forAsk([], "a3")).toEqual([]);
  });

  it("AC5: after a 'Re: <id> ·' message forAsk keeps at most the first 2 CTO entries", async () => {
    const { extractConversation, forAsk } = await conversation();
    const screen = [
      "❯ Re: a3 · decision · abrir o ticket?: Pode abrir",
      "⏺ Abro o ticket.",
      "⏺ Bash(hc ls --json)",
      "  ⎿  {}",
      "⏺ Watch: nenhum ticket novo em Todo.",
      "⏺ Watch: nada novo.",
      "❯ Re: a3 · decision · abrir o ticket?: Obrigado",
      "⏺ De nada.",
    ].join("\n");
    expect(forAsk(extractConversation(screen), "a3")).toEqual([
      { role: "you", text: "Re: a3 · decision · abrir o ticket?: Pode abrir" },
      { role: "cto", text: "Abro o ticket." },
      { role: "cto", text: "Watch: nenhum ticket novo em Todo." },
      { role: "you", text: "Re: a3 · decision · abrir o ticket?: Obrigado" },
      { role: "cto", text: "De nada." },
    ]);
  });

  it("AC5: getAsk of a3 has the a3 thread and the whole tail of the CTO screen, read with 150 lines", async () => {
    const { getAsk } = await data();
    const { extractConversation } = await conversation();
    const a = await getAsk({ ref: "CTO-olympus:a3" });
    expect(a!.thread).toEqual(THREAD_A3);
    expect(a!.conversation).toEqual(extractConversation(SCREEN));
    expect(calls.filter((c) => c[1] === "read")).toEqual([["hc", "read", "t13t", "--lines", "150"]]);
  });

  it("AC5: an ask with an id but no exchange on the screen has an empty thread; without hc too", async () => {
    const { getAsk } = await data();
    expect((await getAsk({ ref: "CTO-olympus:a1" }))!.thread).toEqual([]);
    setHerdrRunner(missing);
    expect(await getAsk({ ref: "CTO-olympus:a3" })).toMatchObject({ ctoAddress: null, conversation: [], thread: [] });
  });
});

describe("AC6: the message carries the id", () => {
  const LOCAL = { host: "127.0.0.1:4400" };

  it("AC6: a3 sends 'Re: a3 · <kind> · <what without link>: <text>' to the CTO of its space", async () => {
    const { sendReply } = await reply();
    expect(await sendReply({ ref: "CTO-olympus:a3", text: "  Pode abrir \n", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t13t", `${RE_A3}: Pode abrir`]]);
  });

  it("AC6: an en ask without a link keeps its whole text after the id", async () => {
    const { sendReply } = await reply();
    expect(await sendReply({ ref: "CTO-affinity-platform:a7", text: "Approved", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t148", "Re: a7 · access · grant the Lead read access to the carrier sandbox: Approved"]]);
  });
});

describe("AC7: an answered ask", () => {
  const A2_PR = "https://github.com/example-org/olympus/pull/7302";

  it("AC7: getAsk of a2 comes from its item under '## Respondidos': kind, text, time, why and the Resposta line", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a2" })).toMatchObject({
      ref: "CTO-olympus:a2",
      cto: "olympus",
      ctoAddress: "t13t",
      status: "answered",
      ask: { kind: "question", text: "a fala do TL vale como o OK do Marketing para o P11 (APO-9302)?", at: at("2026-12-02T10:50:00"), url: A2_PR },
      why: "o P11 precisa do OK do Marketing, e só o TL respondeu.",
      recommendation: "aceitar a fala do TL como o OK.",
      after: "eu libero o P11 para o Lead.",
      // The "Resposta:" line, not the answered Log line ("o TL vale como OK do Marketing").
      answer: { at: at("2026-12-02T12:20:00"), text: "sim, a fala do TL vale como o OK" },
      thread: THREAD_A2,
    });
  });

  it("AC7: links have no two equal URLs: a <where> equal to the cited ticket's PR stays once, as pr", async () => {
    const { getAsk } = await data();
    const a = await getAsk({ ref: "CTO-olympus:a2" });
    expect(a!.links).toEqual({ ticket: "https://linear.app/example/issue/APO-9302/billing-round-the-invoice-totals", pr: A2_PR });
  });

  it("AC7: an en item under '## Answered' has its Why, Recommendation, After your answer and Answer", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-affinity-platform:a6" })).toMatchObject({
      ref: "CTO-affinity-platform:a6",
      status: "answered",
      ask: { kind: "permission", text: "let the Lead run the carrier migration on staging", at: at("2026-12-01T17:00:00"), url: "https://github.com/example-org/affinity-platform/pull/3602" },
      links: { where: "https://github.com/example-org/affinity-platform/pull/3602" },
      why: "the migration rewrites the rate table and needs a staging run first.",
      recommendation: "allow it on staging only.",
      after: "I tell the Lead to run it and to post the row counts.",
      answer: { at: at("2026-12-01T17:30:00"), text: "yes, staging only" },
    });
    setHerdrRunner(missing);
    const { getLog } = await data();
    const a6 = (await getLog(q)).find((e: Row) => e.text.startsWith("needs_you a6"));
    expect(view(a6!)).toMatchObject({ ask: "answered", ref: "CTO-affinity-platform:a6", answer: { at: at("2026-12-01T17:30:00"), text: "yes, staging only" } });
  });

  it("AC7: an id only in the Log (no answered item) still opens, built from its needs_you and answered lines", async () => {
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:a5" })).toMatchObject({
      ref: "CTO-olympus:a5",
      status: "answered",
      ask: { text: "rodar o backfill dos depósitos?", at: at("2026-12-01T15:00:00") },
      links: {},
      why: null,
      recommendation: null,
      after: null,
      answer: { at: at("2026-12-01T15:30:00"), text: "pode rodar" },
    });
  });

  it("AC7: a reply to an answered ask is refused with not_found, before any hc call; a3 of the same file is accepted", async () => {
    const { sendReply } = await reply();
    const headers = { host: "127.0.0.1:4400" };
    for (const ref of ["CTO-olympus:a2", "CTO-olympus:a5", "CTO-affinity-platform:a6"])
      expect(await sendReply({ ref, text: "Sim", headers })).toEqual({ error: "not_found" });
    expect(calls).toEqual([]);
    expect(await sendReply({ ref: "CTO-olympus:a3", text: "Sim", headers })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t13t", `${RE_A3}: Sim`]]);
  });
});
