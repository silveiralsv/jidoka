// CTO-REPLY: reply to a CTO ask from the dashboard.
// - lib/conversation.ts `extractConversation(screen, { since? })`: the talk on a Claude Code screen (`hc read`).
// - lib/auth.ts `canSend(headers, { owner? })`: who may send (Tailscale login or local access).
// - lib/reply.ts `sendReply({ ref, text, headers, now? })`: `hc send <CTO of the ask> "Re: <ask>: <text>"`.
// - lib/data.ts `getAsk({ ref })`: the ask, its links, the CTO status and the conversation.
// The modules are loaded per test, so each test fails on its own until its module exists.
// getAsk uses its own root (fixtures/cto-reply/workflows), so the counts of the other tests stay as they are.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, missing, type Run } from "./helpers";

const conversation = () => import("../lib/conversation");
const auth = () => import("../lib/auth");
const reply = () => import("../lib/reply");
const data = () => import("../lib/data");

// The real screen of the olympus CTO (`hc read t13t`), anonymized, with a synthetic tail: two replies
// sent from the dashboard ("Re: ..."), tool calls (MCP ones included) with their results, and the CTO's answer.
const SCREEN = readFileSync(`${FIXTURES}cto-reply/screen-t13t.txt`, "utf8");
const lines = (...l: string[]) => l.join("\n");
const WATCH = { role: "cto", text: "Watch: nenhum ticket novo em Todo." };

// Hand-written from the fixture. The orphan lines at the top (a block whose "⏺" line scrolled off) are
// dropped; "✻" lines, "Ran N shell command(s)", tool calls with their "⎿" results, and the footer are dropped.
// The screen has no-break spaces (U+00A0, "item 3", "servidor 4000001"): they come out as plain spaces.
const EXPECTED = [
  {
    role: "cto",
    text: lines(
      "Watch: nenhum ticket novo em Todo.",
      "",
      "Fico esperando você aprovar o deploy da release 0.0.35 do notification-service no CircleCI. Quando estiver em",
      "produção, me avise que eu abro a checagem só de leitura.",
    ),
  },
  WATCH,
  {
    role: "cto",
    text: lines(
      "Preciso de você:",
      "- Deploy da release 0.0.35 do notification-service: aprove o complete-deployment-approval no CircleCI e me avise",
      "  quando estiver em produção. Aí eu abro a checagem só de leitura.",
      "- Marketing (P1, item 3): a fala do TL vale como o OK para o P11?",
      "- Follow-up dos 68% de depósitos sem sale_payment: abro o ticket ou não?",
      "- Segurança: crio o ticket dos segredos no CloudWatch? Revogamos já a chave do SendGrid de staging? E o servidor",
      "  4000001?",
      "",
      "A #5474 (P5) tem a aprovação do CodeRabbit e espera a do reviewer-b. Só o babysitter trabalha agora.",
    ),
  },
  WATCH,
  WATCH,
  {
    role: "you",
    text: lines(
      'Jidoka atualizado (main d9f3142). Releia a skill jidoka, seção nova "Asks file": todo item de "Preciso de você:" que',
      "não está no state.md de um Lead vai também para ~/claude-workflows/CTO-<repo>/state.md (type: cto; status blocked",
      "com itens abertos, idle sem itens; uma linha needs_you:/answered: no ## Log, hora de date +%FT%T%z). O dashboard",
      'agora conta esses pedidos em "Esperando você" e no Log. Agora: crie esse arquivo com o que espera o Lucas neste',
      "momento (se nada, status idle). Responda em uma linha com o caminho e quantos itens ficaram abertos.",
    ),
  },
  {
    role: "cto",
    text: lines(
      "Criei /Users/lucas/claude-workflows/CTO-olympus/state.md com status blocked e 7 itens abertos: o deploy da 0.0.35, o",
      "OK do Marketing, o follow-up dos depósitos, o ticket de segurança, a chave do SendGrid de staging, o servidor",
      "Postmark 4000001 e repassar o APO-6558 ao tech lead.",
    ),
  },
  {
    role: "cto",
    text: lines(
      "Preciso de você:",
      "- Deploy da release 0.0.35 do notification-service: aprove no CircleCI e me avise quando estiver em produção.",
      "- Marketing: a fala do TL vale como o OK para o P11 (APO-6567)?",
      "- Follow-up dos 68% de depósitos sem sale_payment: abro o ticket? Contexto na #5463.",
      "- Ticket de segurança dos segredos no CloudWatch de produção: crio? Detalhes em",
      "  /Users/lucas/claude-workflows/APO-6556/blocked.md.",
      "- Chave do SendGrid de staging: revogamos já?",
      "- Servidor 4000001 do Postmark: apagar ou gerar um token novo?",
      "- APO-6558: repassar ao tech lead.",
      "",
      "A lista também está em /Users/lucas/claude-workflows/CTO-olympus/state.md. Só o babysitter trabalha, e a #5474 espera",
      "a aprovação do reviewer-b.",
    ),
  },
  WATCH,
  WATCH,
  {
    role: "you",
    text: lines(
      '<hc from="t165 lead-babysit">BABYSIT: #5474 (APO-6560) CI green + CodeRabbit APPROVED since 10:22, waiting 1h20 on a',
      "2nd approval (reviewer-b requested). Only other open item: ns#222 HELD until #5463 is in production.</hc>",
    ),
  },
  {
    role: "cto",
    text: lines(
      "Preciso de você:",
      "- #5474 (P5, SendGrid fora do api-v2): precisa da 2ª aprovação. O CI está verde e o CodeRabbit aprovou às 10:22. O",
      "  reviewer-b foi pedido e ainda não revisou.",
      "- Deploy de produção da olympus: o train já levou a #5460, a #5461, a #5462 e a #5463 para o main. O deploy de",
      "  produção já foi aprovado? Quando a #5463 estiver em produção, eu libero a #222.",
      "",
      "Mais 7 itens esperam você em /Users/lucas/claude-workflows/CTO-olympus/state.md, contando a #5474. O deploy da 0.0.35",
      "do notification-service é um deles.",
    ),
  },
  {
    role: "cto",
    text: lines(
      "Preciso de você:",
      "- #5474: precisa da 2ª aprovação. Só o CodeRabbit aprovou.",
      "- Deploy de produção:",
      "  - o notification-service 0.0.35 precisa da sua aprovação no CircleCI;",
      "  - a olympus: me diga se o deploy de produção saiu, porque a #222 espera a #5463 em produção.",
      "- Os outros 5 itens:",
      "  - o OK do Marketing para o P11;",
      "  - o follow-up dos depósitos;",
      "  - o ticket de segurança;",
      "  - a chave do SendGrid de staging;",
      "  - o servidor 4000001.",
      "",
      "  Todos estão em /Users/lucas/claude-workflows/CTO-olympus/state.md.",
    ),
  },
  { role: "you", text: "Re: question · a fala do TL vale como o OK para o P11 (APO-6567)?: Sim, vale." },
  { role: "cto", text: "Anotei: a fala do TL vale como o OK do Marketing para o P11." },
  { role: "you", text: "Re: Aprovar o deploy da release 0.0.35 do notification-service no CircleCI (APO-6557): Me explica melhor" },
  {
    role: "cto",
    text: lines(
      "A release 0.0.35 do notification-service junta quatro PRs já mergeadas:",
      "- #219: a Tag do tipo de e-mail em todo envio do /send.",
      "- #220 e #221: a rota base e o signup v2 vão direto pelo Postmark.",
      "",
      "O complete-deployment-approval é o passo manual do CircleCI que leva essa release para produção.",
    ),
  },
  { role: "cto", text: "Quando você aprovar no CircleCI, me avise. Eu abro a checagem só de leitura logo depois." },
];

describe("AC1: conversation from the CTO screen", () => {
  it("AC1: keeps only the CTO prose and the user messages, in screen order", async () => {
    const { extractConversation } = await conversation();
    expect(extractConversation(SCREEN)).toEqual(EXPECTED);
  });

  it("AC1: drops tool calls of any '⏺ Name(' or '⏺ server - tool (MCP)(' form with their '⎿' results, spinners, 'Ran N shell commands' and the footer", async () => {
    const { extractConversation } = await conversation();
    const texts = extractConversation(SCREEN).map((e: { text: string }) => e.text).join("\n");
    for (const gone of [
      "⏺",
      "⎿",
      "✻",
      "Bash(",
      "Read(",
      "Update(",
      "Agent(",
      "(MCP)",
      "get_issue",
      "list_issues",
      "includeArchived", // the wrapped continuation line of an MCP call
      "Notification service: approve the 0.0.35 release",
      "APO-6561",
      "Read 42 lines",
      '"state": "MERGED"',
      "+2 lines (ctrl+o to expand)",
      "Done (3 tool uses",
      "Ran 1 shell command",
      "Ran 3 shell commands",
      "Update installed",
      "───",
      "bypass permissions",
      "user@example.com",
      "train das 11h", // the orphan lines of a block whose "⏺" line scrolled off
    ])
      expect(texts).not.toContain(gone);
  });

  it("AC1: since = only the entries after the last user message that starts with the prefix", async () => {
    const { extractConversation } = await conversation();
    // The last "Re: " message is the APO-6557 reply: only the CTO's answer to it is left.
    expect(extractConversation(SCREEN, { since: "Re: " })).toEqual(EXPECTED.slice(16));
    // "Re: question" is the earlier reply: everything after it, the later reply included.
    expect(extractConversation(SCREEN, { since: "Re: question" })).toEqual(EXPECTED.slice(14));
    // No user message with that prefix: nothing.
    expect(extractConversation(SCREEN, { since: "Re: nothing like this" })).toEqual([]);
  });

  it("AC1: the empty prompt is not a message; a block ends at the next marker even without a blank line", async () => {
    const { extractConversation } = await conversation();
    const screen = lines(
      "⏺ First answer,",
      "  on two lines.",
      "  Ran 2 shell commands",
      "⏺ Second answer.",
      "✻ Thinking…",
      "❯",
      "❯ ",
      "❯\u00a0",
      "❯ Re: deploy: Aprovado",
      "  ⎿  Interrupted by user",
      "⏺ Third answer.",
    );
    expect(extractConversation(screen)).toEqual([
      { role: "cto", text: "First answer,\non two lines." },
      { role: "cto", text: "Second answer." },
      { role: "you", text: "Re: deploy: Aprovado" },
      { role: "cto", text: "Third answer." },
    ]);
    expect(extractConversation("")).toEqual([]);
    expect(extractConversation("⏺ item\u00a03")).toEqual([{ role: "cto", text: "item 3" }]);
  });
});

describe("AC2: canSend", () => {
  const OWNER = { owner: "lucas@example.com" };
  const TAILNET = "dashboard-host.tail00000.ts.net";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("AC2: the owner's Tailscale login may send (case-insensitive)", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Login": "Lucas@Example.com", host: TAILNET }), OWNER)).toBe(true);
    expect(canSend({ "tailscale-user-login": "lucas@example.com", host: TAILNET }, OWNER)).toBe(true);
  });

  it("AC2: another Tailscale login may not send, also when the host is local", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: TAILNET }), OWNER)).toBe(false);
    // `tailscale serve` proxies to 127.0.0.1:4400: the login decides, not the host.
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" }), OWNER)).toBe(false);
  });

  it("AC2: local access without Tailscale headers may send", async () => {
    const { canSend } = await auth();
    for (const host of ["127.0.0.1:4400", "localhost:4400", "127.0.0.1", "localhost"]) {
      expect(canSend(new Headers({ host }), OWNER)).toBe(true);
      expect(canSend({ host }, {})).toBe(true); // no owner needed for local access
    }
  });

  it("AC2: an external host without a Tailscale login may not send", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ host: TAILNET }), OWNER)).toBe(false);
    expect(canSend(new Headers({ host: "localhost.example.com:4400" }), OWNER)).toBe(false);
    expect(canSend(new Headers({ host: "127.0.0.1.example.com" }), OWNER)).toBe(false);
    expect(canSend(new Headers(), OWNER)).toBe(false); // no host at all
  });

  it("AC2: any Tailscale-* header without the owner's login may not send, also on a local host", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Name": "Lucas", host: "127.0.0.1:4400" }), OWNER)).toBe(false);
  });

  it("AC2: without an owner, a Tailscale login may not send", async () => {
    const { canSend } = await auth();
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "");
    expect(canSend(new Headers({ "Tailscale-User-Login": "lucas@example.com", host: TAILNET }), {})).toBe(false);
    expect(canSend(new Headers({ "Tailscale-User-Login": "lucas@example.com", host: TAILNET }))).toBe(false);
  });

  it("AC2: the owner defaults to JIDOKA_DASHBOARD_OWNER", async () => {
    const { canSend } = await auth();
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "lucas@example.com");
    expect(canSend(new Headers({ "Tailscale-User-Login": "LUCAS@example.com", host: TAILNET }))).toBe(true);
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: TAILNET }))).toBe(false);
  });
});

// A recorded hc: `ls` and `get` from fixtures/herdr (minus the `drop` addresses), `read` from the CTO
// screen fixture, `send` resolves (or fails with `sendFails`). Every call is pushed to `calls` as [cmd, ...args].
function hc(calls: string[][], opts: { drop?: string[]; sendFails?: boolean } = {}): Run {
  const read = (p: string) => readFileSync(FIXTURES + p, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") {
      const ls = JSON.parse(read("herdr/ls.json")) as { terminals: { address: string }[] };
      ls.terminals = ls.terminals.filter((t) => !opts.drop?.includes(t.address));
      return JSON.stringify(ls);
    }
    if (args[0] === "get") return read(`herdr/get-${args[1]}.json`);
    if (args[0] === "read") return SCREEN;
    if (args[0] === "send") {
      if (opts.sendFails) throw Object.assign(new Error("hc: terminal is waiting for a permission"), { code: 1 });
      return "";
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}

const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");

const savedRoot = process.env.JIDOKA_WORKFLOWS;
const setRoot = (root: string) => {
  process.env.JIDOKA_WORKFLOWS = root;
};

describe("AC3: sendReply", () => {
  // CTO-olympus: 0 = deploy (with a CircleCI link), 1 = merge order. CTO-affinity-platform: 0 = access (no link).
  const ASKS = `${FIXTURES}cto-asks/workflows`;
  const LOCAL = { host: "127.0.0.1:4400" };
  const DEPLOY = "deploy · approve complete-deployment-approval of notification-service 0.0.35 in CircleCI";
  let calls: string[][];

  beforeEach(() => {
    calls = [];
    setRoot(ASKS);
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "lucas@example.com");
    vi.stubEnv("JIDOKA_HC", "");
    setHerdrRunner(hc(calls));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    setHerdrRunner(missing);
    if (savedRoot === undefined) delete process.env.JIDOKA_WORKFLOWS;
    else process.env.JIDOKA_WORKFLOWS = savedRoot;
  });

  it("AC3: sends 'Re: <ask without its link>: <text>' to the CTO of the ask's space, once", async () => {
    const { sendReply } = await reply();
    const r = await sendReply({ ref: "CTO-olympus:0", text: "Me explica melhor", headers: new Headers(LOCAL) });
    expect(r).toEqual({ ok: true });
    // t13t is the olympus CTO (t170, a 2nd CTO in that space, comes later in `hc ls`).
    expect(sends(calls)).toEqual([["hc", "send", "t13t", `Re: ${DEPLOY}: Me explica melhor`]]);
  });

  it("AC3: the owner's Tailscale login sends; an ask without a link keeps its whole text", async () => {
    const { sendReply } = await reply();
    const headers = new Headers({ "Tailscale-User-Login": "lucas@example.com", host: "dashboard-host.tail00000.ts.net" });
    const r = await sendReply({ ref: "CTO-affinity-platform:0", text: "Aprovado", headers });
    expect(r).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t148", "Re: access · grant the Lead read access to the carrier sandbox: Aprovado"]]);
  });

  it("AC3: the text is trimmed, and 2000 characters is the limit", async () => {
    const { sendReply } = await reply();
    await sendReply({ ref: "CTO-olympus:1", text: "  Ainda não \n", headers: LOCAL });
    const max = "x".repeat(2000);
    expect(await sendReply({ ref: "CTO-olympus:1", text: max, headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls).map((c) => c[3])).toEqual([
      "Re: merge order · choose the merge order of APO-9101 and APO-9102: Ainda não",
      `Re: merge order · choose the merge order of APO-9101 and APO-9102: ${max}`,
    ]);
  });

  it("AC3: JIDOKA_HC names the hc binary", async () => {
    vi.stubEnv("JIDOKA_HC", "/tmp/fake-hc");
    const { sendReply } = await reply();
    expect(await sendReply({ ref: "CTO-olympus:0", text: "Aprovado", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["/tmp/fake-hc", "send", "t13t", `Re: ${DEPLOY}: Aprovado`]]);
  });

  it("AC3: forbidden, empty and too long are refused before any hc call", async () => {
    const { sendReply } = await reply();
    const other = new Headers({ "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" });
    expect(await sendReply({ ref: "CTO-olympus:0", text: "Aprovado", headers: other })).toEqual({ error: "forbidden" });
    expect(await sendReply({ ref: "CTO-olympus:0", text: "", headers: LOCAL })).toEqual({ error: "empty" });
    expect(await sendReply({ ref: "CTO-olympus:0", text: "  \n\t ", headers: LOCAL })).toEqual({ error: "empty" });
    expect(await sendReply({ ref: "CTO-olympus:0", text: "x".repeat(2001), headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
  });

  it("AC3: an unknown ref is refused without a send", async () => {
    const { sendReply } = await reply();
    for (const ref of ["CTO-olympus:7", "CTO-olympus:-1", "CTO-olympus", "APO-9101:0", "CTO-nowhere:0", "../CTO-olympus:0"]) {
      expect(await sendReply({ ref, text: "Aprovado", headers: LOCAL })).toEqual({ error: "not_found" });
    }
    expect(sends(calls)).toEqual([]);
  });

  it("AC3: an ask whose space has no live role=cto terminal is refused without a send", async () => {
    setHerdrRunner(hc(calls, { drop: ["t148"] })); // the affinity-platform CTO is gone
    const { sendReply } = await reply();
    expect(await sendReply({ ref: "CTO-affinity-platform:0", text: "Aprovado", headers: LOCAL })).toEqual({ error: "not_cto" });
    expect(sends(calls)).toEqual([]);
  });

  it("AC3: a failing hc send returns hc_failed", async () => {
    setHerdrRunner(hc(calls, { sendFails: true }));
    const { sendReply } = await reply();
    expect(await sendReply({ ref: "CTO-olympus:0", text: "Aprovado", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toHaveLength(1);
  });

  it("AC3: never passes --force", async () => {
    const { sendReply } = await reply();
    await sendReply({ ref: "CTO-olympus:0", text: "Aprovado", headers: LOCAL });
    await sendReply({ ref: "CTO-affinity-platform:0", text: "--force", headers: LOCAL });
    expect(sends(calls)).toHaveLength(2);
    for (const c of sends(calls)) expect(c.slice(0, 3)).not.toContain("--force");
    for (const c of sends(calls)) expect(c).toHaveLength(4); // cmd, "send", address, message: no flags
  });
});

describe("AC4: getAsk", () => {
  // CTO-olympus: 0 = deploy, cites APO-9201 (state.md with url, pr and parent P-APO-9200), <where> is a URL;
  // 1 = question, cites APO-9299 (no state.md), no <where>; 2 = decision, <where> is a path.
  const ROOT = `${FIXTURES}cto-reply/workflows`;
  let calls: string[][];

  beforeEach(() => {
    calls = [];
    setRoot(ROOT);
    setHerdrRunner(hc(calls));
  });

  afterEach(() => {
    setHerdrRunner(missing);
    if (savedRoot === undefined) delete process.env.JIDOKA_WORKFLOWS;
    else process.env.JIDOKA_WORKFLOWS = savedRoot;
  });

  it("AC4: an ask with a <where> URL that cites a ticket with a state.md has every link", async () => {
    const { getAsk } = await data();
    const { extractConversation } = await conversation();
    const a = await getAsk({ ref: "CTO-olympus:0" });
    expect(a).toEqual({
      ref: "CTO-olympus:0",
      cto: "olympus",
      ctoAddress: "t13t",
      ask: {
        kind: "deploy",
        text: "approve complete-deployment-approval of notification-service 0.0.35 in CircleCI (APO-9201)",
        at: new Date("2026-12-02T10:23:00-03:00"),
        url: "https://app.circleci.com/pipelines/github/example-org/notification-service/35",
      },
      links: {
        where: "https://app.circleci.com/pipelines/github/example-org/notification-service/35",
        ticket: "https://linear.app/example/issue/APO-9201/email-tag-every-send-email-with-its-type",
        pr: "https://github.com/example-org/notification-service/pull/219",
        project: "https://linear.app/example/project/email-provider-move-every-route-to-postmark-0a1b2c3d4e5f",
      },
      herdr: { msg: "monthly spend limit", state: "error" },
      conversation: extractConversation(SCREEN),
      // CTO-ASK-ID: an item without id and without the three lines.
      status: "open",
      why: null,
      recommendation: null,
      after: null,
      answer: null,
      thread: null,
    });
    // The conversation is read from the CTO's own terminal.
    expect(calls.filter((c) => c[1] === "read").map((c) => c[2])).toEqual(["t13t"]);
  });

  it("AC4: an ask that cites no known ticket and has no <where> URL has no links", async () => {
    const { getAsk } = await data();
    const question = await getAsk({ ref: "CTO-olympus:1" });
    expect(question).toMatchObject({
      ref: "CTO-olympus:1",
      cto: "olympus",
      ctoAddress: "t13t",
      ask: { kind: "question", text: "does the TL's message count as the OK for P11 (APO-9299)?", at: new Date("2026-12-02T10:30:00-03:00") },
      links: {},
    });
    expect(question!.ask.url).toBeUndefined();
    expect(question!.links).toEqual({});

    // A <where> that is a path is not a link.
    const decision = await getAsk({ ref: "CTO-olympus:2" });
    expect(decision).toMatchObject({ ask: { kind: "decision", text: "create the ticket for the secrets in CloudWatch?" } });
    expect(decision!.ask.url).toBeUndefined();
    expect(decision!.links).toEqual({});
  });

  it("AC4: an unknown ref returns null", async () => {
    const { getAsk } = await data();
    for (const ref of ["CTO-olympus:3", "APO-9201:0", "CTO-nowhere:0", "nonsense"]) expect(await getAsk({ ref })).toBeNull();
  });

  it("AC4: without hc, the ask still comes, with no CTO address and an empty conversation", async () => {
    setHerdrRunner(missing);
    const { getAsk } = await data();
    expect(await getAsk({ ref: "CTO-olympus:0" })).toMatchObject({
      ref: "CTO-olympus:0",
      cto: "olympus",
      ctoAddress: null,
      herdr: { msg: null, state: null },
      conversation: [],
    });
  });
});
