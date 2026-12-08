// lib/herdr.ts: names of spaces, tabs and terminals, and the commands that open, find, list, rename and close them.
// Every command goes through the fake runner of lib/sources/herdr.ts (setRunner): no test touches a live Herdr.
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PLAN_TAB,
  closeSpace,
  closeTab,
  findSession,
  listSpaces,
  openSession,
  openSpace,
  renameSpace,
  spaceName,
  tabName,
  terminalName,
} from "../lib/herdr";
import { setRunner } from "../lib/sources/herdr";
import { failing, missing, type Run } from "./helpers";

const execFileP = promisify(execFile);

const SP = "sp00000000000000000000000000000001";
const TB_PLAN = "tb0001";
const TB_NEW = "tb0002";

// A fake runner: `reply(cmd, args, n)` answers the n-th call (from 0); every call is pushed to `calls`.
function fake(reply: (cmd: string, args: string[], n: number) => string | Promise<string>) {
  const calls: { cmd: string; args: string[] }[] = [];
  const run: Run = async (cmd, args) => {
    calls.push({ cmd, args });
    return reply(cmd, args, calls.length - 1);
  };
  setRunner(run);
  return calls;
}

// `--key value` pairs after `do <command>`.
function flags(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 2; i < args.length; i += 2) out[args[i]] = args[i + 1];
  return out;
}

// The parts of an `hc run` call: its options before the program, its labels and the program's argv.
function hcRun(args: string[]) {
  const at = args.indexOf("env");
  const options = args.slice(1, at).filter((a) => a !== "--");
  const labels: Record<string, string> = {};
  options.forEach((a, i) => {
    if (a === "--label") {
      const [k, ...v] = options[i + 1].split("=");
      labels[k] = v.join("=");
    }
  });
  const value = (flag: string) => options[options.indexOf(flag) + 1];
  return { options, labels, value, argv: args.slice(at) };
}

const getJson = (address: string, labels: Record<string, string>, state = "live") =>
  JSON.stringify({ address, argv: ["claude"], cwd: "/Users/dev/www/app-alfa", labels, name: null, state, status: { app: "claude-code", state: "working" } });

beforeEach(() => {
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  vi.stubEnv("JIDOKA_HERDR_WAIT_MS", "0");
  // vitest.config.ts sets JIDOKA_WORKFLOWS for every test; the session tests start without it.
  vi.stubEnv("JIDOKA_WORKFLOWS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("names", () => {
  it("AC26: spaceName is `<client> · <subject>` and drops a leading `claude-` from the client", () => {
    expect(spaceName("claude-acme", "Billing retry flow")).toBe("acme · Billing retry flow");
    expect(spaceName("claude", "Billing retry flow")).toBe("claude · Billing retry flow");
  });

  it("AC26: spaceName trims the subject and collapses its inner whitespace", () => {
    expect(spaceName("claude-acme", "  Billing \t retry\n  flow  ")).toBe("acme · Billing retry flow");
  });

  it("AC26: spaceName cuts the subject to 40 characters at a word boundary", () => {
    // Cut at 40 falls inside "to": the last whole word that fits is "MailRelay" (38 characters).
    expect(spaceName("claude-acme", "Move the invoice emails from MailRelay to SendHub and Herald")).toBe(
      "acme · Move the invoice emails from MailRelay",
    );
    // A subject of exactly 40 characters stays whole.
    const forty = "Rework the mail-service retry queue flow";
    expect(forty).toHaveLength(40);
    expect(spaceName("claude-acme", forty)).toBe(`acme · ${forty}`);
  });

  it("AC26: spaceName leaves no trailing separator after the cut", () => {
    expect(spaceName("claude-acme", "Rework the mail-service retry queue - phase two of three")).toBe(
      "acme · Rework the mail-service retry queue",
    );
    expect(spaceName("claude-acme", "Rework the mail-service retry queue, phase two of three")).toBe(
      "acme · Rework the mail-service retry queue",
    );
  });

  it("AC26: spaceName keeps the subject at most 40 characters even with one long word", () => {
    const subject = spaceName("claude-acme", "x".repeat(60)).split(" · ")[1];
    expect(subject.length).toBeGreaterThan(0);
    expect(subject.length).toBeLessThanOrEqual(40);
  });

  it("AC26: tabName is `<TICKET> <short title>`, lowercased and cut to 28 characters at a word boundary", () => {
    // "send invoice emails through" is 27 characters; adding "sendhub" passes 28.
    expect(tabName("ACM-398", "Send Invoice Emails Through SendHub When MailRelay Fails")).toBe("ACM-398 send invoice emails through");
    expect(tabName("ACM-398", "  Fix   the Retry  ")).toBe("ACM-398 fix the retry");
  });

  it("AC26: tabName without a ticket is just the short title", () => {
    expect(tabName(null, "Send Invoice Emails Through SendHub When MailRelay Fails")).toBe("send invoice emails through");
  });

  it("AC26: the plan tab is named `plano`", () => {
    expect(PLAN_TAB).toBe("plano");
  });

  it("AC26: terminalName is plan-/lead-/chat-<ticket>, lowercased", () => {
    expect(terminalName("planner", "ACM-398")).toBe("plan-acm-398");
    expect(terminalName("lead", "ACM-398")).toBe("lead-acm-398");
    expect(terminalName("chat", "ACM-398")).toBe("chat-acm-398");
  });

  it("AC26: terminalName follows the hc --name rule (a-z 0-9 - _, at most 32 characters)", () => {
    for (const ticket of ["ACM 398/billing.retry", "ACM-398 " + "very long ticket title ".repeat(4)]) {
      for (const role of ["planner", "lead", "chat"] as const) {
        const name = terminalName(role, ticket);
        expect(name).toMatch(/^[a-z0-9_-]{1,32}$/);
        expect(name.startsWith({ planner: "plan-", lead: "lead-", chat: "chat-" }[role])).toBe(true);
      }
    }
  });
});

describe("openSpace", () => {
  it("AC5 base: runs `herdr-app do space.new` with --focus false and the first tab named plano", async () => {
    const calls = fake(() => JSON.stringify({ space: SP, tab: TB_PLAN, terminal: "t900" }));

    const r = await openSpace({ name: "acme · Billing retry flow", folder: "/Users/dev/www/app-alfa" });

    expect(r).toEqual({ space: SP, tab: TB_PLAN, terminal: "t900" });
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe("herdr-app");
    expect(calls[0].args.slice(0, 2)).toEqual(["do", "space.new"]);
    expect(flags(calls[0].args)).toEqual({
      "--name": "acme · Billing retry flow",
      "--folder": "/Users/dev/www/app-alfa",
      "--tab": "plano",
      "--focus": "false",
    });
  });

  it("AC5 base: JIDOKA_HERDR_APP names the app binary", async () => {
    vi.stubEnv("JIDOKA_HERDR_APP", "/Users/dev/bin/fake-herdr-app");
    const calls = fake(() => JSON.stringify({ space: SP, tab: TB_PLAN, terminal: "t900" }));

    await openSpace({ name: "acme · x", folder: "/Users/dev/www/app-alfa" });

    expect(calls[0].cmd).toBe("/Users/dev/bin/fake-herdr-app");
  });

  it("AC5 base: rejects with the app's error text when the output has `error`", async () => {
    fake(() => JSON.stringify({ error: "folder does not exist: /Users/dev/www/nope" }));

    await expect(openSpace({ name: "acme · x", folder: "/Users/dev/www/nope" })).rejects.toThrow(
      "folder does not exist: /Users/dev/www/nope",
    );
  });

  it("AC5 base: rejects with the app's error text when the command fails with `error` on stdout", async () => {
    // What execRun gives on exit 1: the error, with the command's stdout attached (see test/run.test.ts).
    setRunner(async () => {
      throw Object.assign(new Error("Command failed: herdr-app do space.new"), {
        code: 1,
        stdout: JSON.stringify({ error: "folder does not exist: /Users/dev/www/nope" }),
      });
    });

    await expect(openSpace({ name: "acme · x", folder: "/Users/dev/www/nope" })).rejects.toThrow(
      "folder does not exist: /Users/dev/www/nope",
    );
  });

  it("AC5 base: rejects when the app is missing", async () => {
    setRunner(missing);
    await expect(openSpace({ name: "acme · x", folder: "/Users/dev/www/app-alfa" })).rejects.toBeInstanceOf(Error);
  });
});

describe("openSession", () => {
  const base = {
    space: SP,
    tab: "ACM-398 send invoice emails through",
    name: "lead-acm-398",
    cwd: "/Users/dev/www/app-alfa-acm-398",
    role: "lead" as const,
    ticket: "ACM-398",
    client: "claude-acme",
    configDir: "/Users/dev/.claude-acme",
    prompt: "/orchestrated-development ACM-398",
  };

  const SP_OTHER = "sp00000000000000000000000000000002";
  // `herdr-app ls` as the app prints it. The session's space SP has its `plano` tab and, once `newTab` is set, the
  // session's new tab TB_NEW, still named "1" (the app's default), holding t901. `stale` adds t901 to a tab of another
  // space, listed first. A terminal started with `hc run --label herdr.space=<id>` gets no herdr.tab label: only this
  // list says which tab it is in.
  const appLs = (newTab: boolean, stale = false) =>
    JSON.stringify({
      spaces: [
        {
          id: SP_OTHER,
          name: "beta · Mail-service queue",
          folder: "/Users/dev/www/app-beta",
          active: false,
          tabs: [{ id: "tb0099", name: "1", terminals: [{ terminal: "t148", pane: "p9" }, ...(stale ? [{ terminal: "t901", pane: "p8" }] : [])] }],
        },
        {
          id: SP,
          name: "acme · Billing retry flow",
          folder: "/Users/dev/www/app-alfa",
          active: true,
          tabs: [
            { id: TB_PLAN, name: "plano", terminals: [{ terminal: "t900", pane: "p1", status: "idle" }] },
            ...(newTab ? [{ id: TB_NEW, name: "1", terminals: [{ terminal: "t901", pane: "p2", status: "working" }] }] : []),
          ],
        },
      ],
      recent: [],
    });
  const lists = (calls: { cmd: string; args: string[] }[]) => calls.filter((c) => c.cmd === "herdr-app" && c.args[0] === "ls");

  // hc run -> t901; `herdr-app ls` shows t901 in the new tab TB_NEW of SP from the `tabFrom`-th ls on (0 = never);
  // renames answer ok. `hc get` is not a step of opening a session: it fails here.
  function session(tabFrom: number) {
    let n = 0;
    return fake((cmd, args) => {
      if (cmd === "hc" && args[0] === "run") return JSON.stringify({ address: "t901", name: base.name });
      if (cmd === "herdr-app" && args[0] === "ls") {
        n++;
        return appLs(tabFrom > 0 && n >= tabFrom);
      }
      if (cmd === "herdr-app" && args[0] === "do" && args[1] === "tab.rename") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
  }

  it("AC5 base: runs exactly one `hc run` with the options, the labels and the account's CLAUDE_CONFIG_DIR", async () => {
    const calls = session(1);

    await openSession({ ...base, model: "opus", effort: "xhigh", agent: "opus-high-planner" });

    const runs = calls.filter((c) => c.cmd === "hc" && c.args[0] === "run");
    expect(runs).toHaveLength(1);
    const { options, labels, value, argv } = hcRun(runs[0].args);
    for (const flag of ["--bg", "--no-parent", "--json"]) expect(options).toContain(flag);
    expect(value("--name")).toBe("lead-acm-398");
    expect(value("--cwd")).toBe("/Users/dev/www/app-alfa-acm-398");
    expect(labels).toEqual({ "herdr.space": SP, role: "lead", ticket: "ACM-398", client: "claude-acme" });
    expect(argv).toEqual([
      "env",
      "-u",
      "CLAUDE_CONFIG_DIR",
      "-u",
      "CLAUDE_EFFORT",
      "-u",
      "JIDOKA_WORKFLOWS",
      "CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
      "claude",
      "--dangerously-skip-permissions",
      "--agent",
      "opus-high-planner",
      "--model",
      "opus",
      "--effort",
      "xhigh",
      "/orchestrated-development ACM-398",
    ]);
  });

  it("AC5 base: without agent, model and effort the session runs claude with --effort high", async () => {
    const calls = session(1);

    await openSession(base);

    const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
    expect(hcRun(run.args).argv.slice(9)).toEqual([
      "claude",
      "--dangerously-skip-permissions",
      "--effort",
      "high",
      "/orchestrated-development ACM-398",
    ]);
  });

  it("AC5 base: never passes --force", async () => {
    const calls = session(1);

    await openSession({ ...base, model: "opus", agent: "opus-high-planner", env: { LINEAR_API_KEY: "test-token-0000" } });

    for (const c of calls) expect(c.args).not.toContain("--force");
  });

  it("AC26: finds the new tab by the terminal's address in `herdr-app ls` and renames it to the display name, without `hc get`", async () => {
    const calls = session(1);

    const r = await openSession(base);

    expect(r).toEqual({ address: "t901", tab: TB_NEW });
    const ls = lists(calls);
    expect(ls).toHaveLength(1);
    expect(ls[0].args).toEqual(["ls"]);
    expect(calls.indexOf(ls[0])).toBeGreaterThan(calls.findIndex((c) => c.cmd === "hc" && c.args[0] === "run"));
    expect(calls.filter((c) => c.cmd === "hc" && c.args[0] === "get")).toHaveLength(0);
    const rename = calls.filter((c) => c.cmd === "herdr-app" && c.args[1] === "tab.rename");
    expect(rename).toHaveLength(1);
    expect(flags(rename[0].args)).toEqual({ "--id": TB_NEW, "--name": "ACM-398 send invoice emails through" });
    expect(calls.indexOf(rename[0])).toBeGreaterThan(calls.indexOf(ls[0]));
  });

  it("AC26: lists the spaces again until the terminal shows up in a tab, then renames that tab once", async () => {
    const calls = session(3);

    const r = await openSession(base);

    expect(r).toEqual({ address: "t901", tab: TB_NEW });
    expect(lists(calls)).toHaveLength(3);
    const rename = calls.filter((c) => c.args[1] === "tab.rename");
    expect(rename).toHaveLength(1);
    expect(flags(rename[0].args)["--id"]).toBe(TB_NEW);
  });

  it("AC26: when the terminal never shows up: 10 `herdr-app ls` tries JIDOKA_HERDR_WAIT_MS apart, tab null, no rename, no failure", async () => {
    vi.stubEnv("JIDOKA_HERDR_WAIT_MS", "20");
    const calls = session(0);

    const started = Date.now();
    const r = await openSession(base);

    expect(r).toEqual({ address: "t901", tab: null });
    expect(lists(calls)).toHaveLength(10);
    expect(Date.now() - started).toBeGreaterThanOrEqual(9 * 20 - 5); // 9 waits between 10 tries (timer slack)
    expect(calls.filter((c) => c.args[1] === "tab.rename")).toHaveLength(0);
    expect(calls.filter((c) => c.cmd === "hc" && c.args[0] === "run")).toHaveLength(1);
    expect(calls.filter((c) => c.cmd === "hc" && c.args[0] === "get")).toHaveLength(0);
  });

  it("AC26: a failing `herdr-app ls` counts as `not there yet`: the next try finds the tab", async () => {
    let n = 0;
    const calls = fake((cmd, args) => {
      if (cmd === "hc" && args[0] === "run") return JSON.stringify({ address: "t901" });
      if (cmd === "herdr-app" && args[0] === "ls") {
        n++;
        if (n === 1) throw Object.assign(new Error("herdr-app: the app is not running"), { code: 1 });
        if (n === 2) return "not json";
        return appLs(true);
      }
      if (cmd === "herdr-app" && args[1] === "tab.rename") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });

    await expect(openSession(base)).resolves.toEqual({ address: "t901", tab: TB_NEW });
    expect(lists(calls)).toHaveLength(3);
    expect(calls.filter((c) => c.args[1] === "tab.rename").map((c) => flags(c.args)["--id"])).toEqual([TB_NEW]);
  });

  it("AC26: only a tab of the session's own space counts: the same address in another space's tab is never renamed", async () => {
    // Both: the other space is listed first, the session's space has the new tab.
    let calls = fake((cmd, args) => {
      if (cmd === "hc" && args[0] === "run") return JSON.stringify({ address: "t901" });
      if (cmd === "herdr-app" && args[0] === "ls") return appLs(true, true);
      if (cmd === "herdr-app" && args[1] === "tab.rename") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
    await expect(openSession(base)).resolves.toEqual({ address: "t901", tab: TB_NEW });
    expect(calls.filter((c) => c.args[1] === "tab.rename").map((c) => flags(c.args)["--id"])).toEqual([TB_NEW]);

    // Only the other space lists it: not the session's tab, so nothing is renamed.
    calls = fake((cmd, args) => {
      if (cmd === "hc" && args[0] === "run") return JSON.stringify({ address: "t901" });
      if (cmd === "herdr-app" && args[0] === "ls") return appLs(false, true);
      if (cmd === "herdr-app" && args[1] === "tab.rename") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
    await expect(openSession(base)).resolves.toEqual({ address: "t901", tab: null });
    expect(calls.filter((c) => c.args[1] === "tab.rename")).toHaveLength(0);
  });

  it("AC26: a failed rename does not fail the call: the session's tab is still returned", async () => {
    for (const fail of ["error", "throw"] as const) {
      const calls = fake((cmd, args) => {
        if (cmd === "hc" && args[0] === "run") return JSON.stringify({ address: "t901" });
        if (cmd === "herdr-app" && args[0] === "ls") return appLs(true);
        if (cmd === "herdr-app" && args[1] === "tab.rename") {
          if (fail === "error") return JSON.stringify({ error: `no tab with id ${TB_NEW}` });
          throw Object.assign(new Error("herdr-app: the app is not running"), { code: 1 });
        }
        throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
      });

      await expect(openSession(base)).resolves.toEqual({ address: "t901", tab: TB_NEW });
      expect(calls.filter((c) => c.args[1] === "tab.rename")).toHaveLength(1);
    }
  });

  it("AC5 base: JIDOKA_HC names the hc binary of `hc run`, the only hc call of openSession", async () => {
    vi.stubEnv("JIDOKA_HC", "/Users/dev/bin/fake-hc");
    const calls = fake((cmd, args) => {
      if (args[0] === "run") return JSON.stringify({ address: "t901" });
      if (args[0] === "ls") return appLs(true);
      return JSON.stringify({ ok: true });
    });

    await openSession(base);

    const hcCalls = calls.filter((c) => c.cmd !== "herdr-app");
    expect(hcCalls.map((c) => c.cmd)).toEqual(["/Users/dev/bin/fake-hc"]);
    expect(hcCalls[0].args[0]).toBe("run");
  });

  it("AC5: the default account's session (defaultAccount true) has no CLAUDE_CONFIG_DIR= entry; -u CLAUDE_CONFIG_DIR stays", async () => {
    const calls = session(1);

    await openSession({ ...base, client: "claude", configDir: "/Users/dev/.claude", defaultAccount: true });

    const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
    const { argv } = hcRun(run.args);
    expect(argv.some((a) => a.startsWith("CLAUDE_CONFIG_DIR="))).toBe(false);
    expect(argv).toEqual([
      "env",
      "-u",
      "CLAUDE_CONFIG_DIR",
      "-u",
      "CLAUDE_EFFORT",
      "-u",
      "JIDOKA_WORKFLOWS",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
      "claude",
      "--dangerously-skip-permissions",
      "--effort",
      "high",
      "/orchestrated-development ACM-398",
    ]);
  });

  it("AC5: the default account with JIDOKA_WORKFLOWS, env and envFrom: still no CLAUDE_CONFIG_DIR= anywhere", async () => {
    vi.stubEnv("JIDOKA_WORKFLOWS", "/Users/dev/claude-workflows");
    const calls = session(1);

    await openSession({
      ...base,
      client: "claude",
      configDir: "/Users/dev/.claude",
      defaultAccount: true,
      env: { MAIL_VENDOR: "SendHub" },
      envFrom: { LINEAR_API_KEY: ["/usr/local/bin/node", "/Users/dev/www/jidoka/bin/jidoka-secret.mjs", "linear", "claude"] },
    });

    const { argv } = hcRun(calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!.args);
    expect(argv.some((a) => a.includes("CLAUDE_CONFIG_DIR="))).toBe(false);
    expect(argv.slice(0, 11)).toEqual([
      "env",
      "-u",
      "CLAUDE_CONFIG_DIR",
      "-u",
      "CLAUDE_EFFORT",
      "-u",
      "JIDOKA_WORKFLOWS",
      "JIDOKA_WORKFLOWS=/Users/dev/claude-workflows",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
      "MAIL_VENDOR=SendHub",
      "/bin/sh",
    ]);
  });

  it("AC5 base: defaultAccount false keeps CLAUDE_CONFIG_DIR=<configDir> right after the -u options, as without it", async () => {
    for (const defaultAccount of [false, undefined]) {
      const calls = session(1);

      await openSession({ ...base, defaultAccount });

      const { argv } = hcRun(calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!.args);
      expect(argv.slice(7, 9)).toEqual(["CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme", "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1"]);
    }
  });

  it("AC5: a real shell runs the default account's argv: claude gets no CLAUDE_CONFIG_DIR, not even the server's own", async () => {
    const dir = mkdtempSync(join(tmpdir(), "enxuto-default-account-"));
    try {
      mkdirSync(join(dir, "bin"));
      const fakeClaude = join(dir, "bin", "claude");
      writeFileSync(fakeClaude, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ configDir: process.env.CLAUDE_CONFIG_DIR ?? null }));\n`);
      chmodSync(fakeClaude, 0o755);
      const run = async (o: Partial<Parameters<typeof openSession>[0]>) => {
        const calls = session(1);
        await openSession({ ...base, ...o });
        const { argv } = hcRun(calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!.args);
        // The server's own CLAUDE_CONFIG_DIR is in the environment the session inherits.
        const env = { PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`, HOME: dir, CLAUDE_CONFIG_DIR: "/Users/dev/.claude-acme" };
        const { stdout } = await execFileP(argv[0], argv.slice(1), { cwd: dir, env: env as unknown as NodeJS.ProcessEnv });
        return JSON.parse(stdout).configDir as string | null;
      };

      expect(await run({ client: "claude", configDir: "/Users/dev/.claude", defaultAccount: true })).toBeNull();
      expect(await run({ client: "claude-beta", configDir: "/Users/dev/.claude-beta" })).toBe("/Users/dev/.claude-beta");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it("AC5 base: rejects when `hc run` fails, and renames nothing", async () => {
    const calls = fake((cmd) => {
      if (cmd === "hc") throw Object.assign(new Error("hc: name lead-acm-398 is taken"), { code: 1 });
      return JSON.stringify({ ok: true });
    });

    await expect(openSession(base)).rejects.toBeInstanceOf(Error);
    expect(calls.filter((c) => c.args[1] === "tab.rename")).toHaveLength(0);
  });

  it("AC25 base: each env entry becomes KEY=VALUE before `claude` and never a label", async () => {
    const calls = session(1);

    await openSession({ ...base, env: { LINEAR_API_KEY: "test-token-0000", MAIL_VENDOR: "SendHub" } });

    const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
    const { options, labels, argv } = hcRun(run.args);
    expect(argv.slice(7, 11)).toEqual([
      "CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
      "LINEAR_API_KEY=test-token-0000",
      "MAIL_VENDOR=SendHub",
    ]);
    expect(argv[11]).toBe("claude");
    for (const v of Object.values(labels)) expect(v).not.toContain("test-token-0000");
    expect(options.join(" ")).not.toContain("test-token-0000");
  });

  it("AC25 base: a session without env has no token variable", async () => {
    const calls = session(1);

    await openSession({ ...base, client: "claude-beta", configDir: "/Users/dev/.claude-beta" });

    const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
    expect(run.args.some((a) => a.startsWith("LINEAR_API_KEY"))).toBe(false);
    expect(hcRun(run.args).labels.client).toBe("claude-beta");
  });

  it("AC5 base: passes the server's JIDOKA_WORKFLOWS right after CLAUDE_CONFIG_DIR and still unsets the inherited one", async () => {
    vi.stubEnv("JIDOKA_WORKFLOWS", "/Users/dev/claude-workflows");
    const calls = session(1);

    await openSession({ ...base, env: { LINEAR_API_KEY: "test-token-0000" } });

    const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
    const { labels, argv } = hcRun(run.args);
    expect(argv.slice(0, 12)).toEqual([
      "env",
      "-u",
      "CLAUDE_CONFIG_DIR",
      "-u",
      "CLAUDE_EFFORT",
      "-u",
      "JIDOKA_WORKFLOWS",
      "CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme",
      "JIDOKA_WORKFLOWS=/Users/dev/claude-workflows",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
      "LINEAR_API_KEY=test-token-0000",
      "claude",
    ]);
    expect(Object.keys(labels)).not.toContain("JIDOKA_WORKFLOWS");
  });

  it("AC5 base: with JIDOKA_WORKFLOWS unset or empty there is no JIDOKA_WORKFLOWS= entry, and -u JIDOKA_WORKFLOWS stays", async () => {
    for (const value of [undefined, ""]) {
      vi.stubEnv("JIDOKA_WORKFLOWS", value);
      const calls = session(1);

      await openSession(base);

      const run = calls.find((c) => c.cmd === "hc" && c.args[0] === "run")!;
      const { argv } = hcRun(run.args);
      expect(argv.some((a) => a.startsWith("JIDOKA_WORKFLOWS="))).toBe(false);
      expect(argv.slice(5, 7)).toEqual(["-u", "JIDOKA_WORKFLOWS"]);
      expect(argv.slice(7, 10)).toEqual([
        "CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme",
        "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
        "claude",
      ]);
    }
  });

  it("AC5 base: rejects a caller env entry named JIDOKA_WORKFLOWS before anything runs", async () => {
    vi.stubEnv("JIDOKA_WORKFLOWS", "/Users/dev/claude-workflows");
    const calls = session(1);

    await expect(openSession({ ...base, env: { JIDOKA_WORKFLOWS: "/Users/dev/other-workflows" } })).rejects.toBeInstanceOf(Error);
    expect(calls).toHaveLength(0);
  });

  it("AC25 base: rejects an env key that is not [A-Z_][A-Z0-9_]* before anything runs", async () => {
    for (const key of ["linear_api_key", "1KEY", "BAD-KEY", "A=B", "", "KEY NAME"]) {
      const calls = session(1);
      await expect(openSession({ ...base, env: { [key]: "x" } })).rejects.toBeInstanceOf(Error);
      expect(calls).toHaveLength(0);
    }
  });
  // P12: envFrom gives a variable the stdout of a command that runs INSIDE the session at start, so a value such as the
  // Linear token is never in the `hc run` command line (herdr-core keeps that argv: `hc get --json` and `ps` show it).
  describe("envFrom", () => {
    const SECRET = ["/usr/local/bin/node", "/Users/dev/www/jidoka/bin/jidoka-secret.mjs", "linear", "claude-acme"];
    const PREFIX = [
      "env",
      "-u",
      "CLAUDE_CONFIG_DIR",
      "-u",
      "CLAUDE_EFFORT",
      "-u",
      "JIDOKA_WORKFLOWS",
      "CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme",
      "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1",
    ];
    const CLAUDE_ARGS = ["--dangerously-skip-permissions", "--effort", "high"];
    const WEIRD_PROMPT = `say "hi" it's $HOME and \`whoami\` $(id)\nline two \\ ; done`;
    const WEIRD_ACCOUNT = `claude-acme'"$(id)\`uname\`\n$PATH`;
    // A token a command builds at run time: the string itself is never in its argv.
    const TOKEN = "test-token-xxxxxxxxWXYZ";
    const PRINT_TOKEN = [process.execPath, "-e", "process.stdout.write('test-token-' + 'x'.repeat(8) + 'WXYZ')"];

    async function argvOf(o: Partial<Parameters<typeof openSession>[0]>) {
      const calls = session(1);
      await openSession({ ...base, ...o });
      const runs = calls.filter((c) => c.cmd === "hc" && c.args[0] === "run");
      expect(runs).toHaveLength(1);
      return { calls, argv: hcRun(runs[0].args).argv };
    }
    // `sub` appears in `xs` as consecutive elements.
    const hasRun = (xs: string[], sub: string[]) => xs.some((_, i) => sub.every((s, j) => xs[i + j] === s));
    // The wrapper: [...PREFIX, "/bin/sh", "-c", script, "sh", ...positional].
    function wrapper(argv: string[]) {
      expect(argv.slice(0, PREFIX.length)).toEqual(PREFIX);
      expect(argv.slice(PREFIX.length, PREFIX.length + 2)).toEqual(["/bin/sh", "-c"]);
      expect(argv[PREFIX.length + 3]).toBe("sh");
      return { script: argv[PREFIX.length + 2], positional: argv.slice(PREFIX.length + 4) };
    }

    it("AC23: without envFrom, or with an empty one, the argv is byte for byte today's", async () => {
      const today = [...PREFIX, "claude", ...CLAUDE_ARGS, base.prompt];
      expect((await argvOf({})).argv).toEqual(today);
      expect((await argvOf({ envFrom: {} })).argv).toEqual(today);
    });

    it("AC25: with envFrom: today's prefix, then `/bin/sh -c <script> sh`, the command's own argv and claude's arguments as positional parameters", async () => {
      const { argv } = await argvOf({ envFrom: { LINEAR_API_KEY: SECRET } });
      const { script, positional } = wrapper(argv);

      expect(typeof script).toBe("string");
      expect(hasRun(positional, SECRET)).toBe(true);
      expect(hasRun(positional, [...CLAUDE_ARGS, base.prompt])).toBe(true);
      expect(argv.some((a) => a.startsWith("LINEAR_API_KEY="))).toBe(false);
      for (const part of [...SECRET, base.prompt]) expect(script).not.toContain(part);
    });

    it("AC25: env entries keep their KEY=VALUE place in the prefix, before the wrapper", async () => {
      const { argv } = await argvOf({ env: { MAIL_VENDOR: "SendHub" }, envFrom: { LINEAR_API_KEY: SECRET } });

      expect(argv.slice(0, PREFIX.length + 1)).toEqual([...PREFIX, "MAIL_VENDOR=SendHub"]);
      expect(argv.slice(PREFIX.length + 1, PREFIX.length + 3)).toEqual(["/bin/sh", "-c"]);
    });

    it("AC23: the script is a constant: other prompts and command arguments give the same script, never in its text", async () => {
      const a = wrapper((await argvOf({ envFrom: { LINEAR_API_KEY: SECRET } })).argv);
      const weirdCmd = [...SECRET.slice(0, 3), WEIRD_ACCOUNT];
      const b = wrapper((await argvOf({ prompt: WEIRD_PROMPT, envFrom: { LINEAR_API_KEY: weirdCmd } })).argv);

      expect(b.script).toBe(a.script);
      for (const part of [WEIRD_PROMPT, WEIRD_ACCOUNT, "whoami", "$(id)", "uname", "line two", "$HOME", "$PATH"]) expect(b.script).not.toContain(part);
      // they arrive unchanged, each as one positional parameter
      expect(b.positional).toContain(WEIRD_PROMPT);
      expect(hasRun(b.positional, weirdCmd)).toBe(true);
    });

    it("AC23: openSession never runs the command itself: a value it would print is nowhere in what openSession runs", async () => {
      const { calls } = await argvOf({ envFrom: { LINEAR_API_KEY: PRINT_TOKEN } });

      expect(JSON.stringify(calls)).not.toContain(TOKEN);
      expect(calls.every((c) => c.cmd === "hc" || c.cmd === "herdr-app")).toBe(true);
    });

    it("AC25: rejects an envFrom key that breaks the key rule or is reserved, before anything runs", async () => {
      for (const key of ["linear_api_key", "1KEY", "BAD-KEY", "A=B", "", "KEY NAME", "CLAUDE_CONFIG_DIR", "CLAUDE_EFFORT", "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE", "JIDOKA_WORKFLOWS"]) {
        const calls = session(1);
        await expect(openSession({ ...base, envFrom: { [key]: SECRET } })).rejects.toBeInstanceOf(Error);
        expect(calls).toHaveLength(0);
      }
    });

    it("AC25: a real shell runs the argv: each variable from its command, an empty output left unset, the env entries and every argument intact", async () => {
      const dir = mkdtempSync(join(tmpdir(), "enxuto-envfrom-"));
      try {
        // `claude` on PATH: prints the variables it got and its arguments as JSON.
        mkdirSync(join(dir, "bin"));
        const fakeClaude = join(dir, "bin", "claude");
        writeFileSync(
          fakeClaude,
          `#!${process.execPath}\nconst e = process.env;\nprocess.stdout.write(JSON.stringify({ key: e.LINEAR_API_KEY ?? null, argsVar: e.JIDOKA_ARGS ?? null, hasEmpty: "JIDOKA_EMPTY" in e, vendor: e.MAIL_VENDOR ?? null, configDir: e.CLAUDE_CONFIG_DIR ?? null, args: process.argv.slice(2) }));\n`,
        );
        chmodSync(fakeClaude, 0o755);

        const { argv } = await argvOf({
          model: "opus",
          prompt: WEIRD_PROMPT,
          env: { MAIL_VENDOR: "SendHub" },
          envFrom: {
            LINEAR_API_KEY: PRINT_TOKEN,
            JIDOKA_ARGS: [process.execPath, "-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", WEIRD_ACCOUNT],
            JIDOKA_EMPTY: [process.execPath, "-e", ""],
          },
        });
        expect(JSON.stringify(argv)).not.toContain(TOKEN);

        const { stdout } = await execFileP(argv[0], argv.slice(1), { cwd: dir, env: { PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`, HOME: dir } as unknown as NodeJS.ProcessEnv });
        const got = JSON.parse(stdout);

        expect(got.key).toBe(TOKEN);
        expect(JSON.parse(got.argsVar)).toEqual([WEIRD_ACCOUNT]);
        expect(got.hasEmpty).toBe(false);
        expect(got.vendor).toBe("SendHub");
        expect(got.configDir).toBe("/Users/dev/.claude-acme");
        expect(got.args).toEqual(["--dangerously-skip-permissions", "--model", "opus", "--effort", "high", WEIRD_PROMPT]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 20_000);
  });

});

describe("findSession", () => {
  // t300: live lead of ACM-398. t301: an exited planner of ACM-398. t302: live planner of ACM-401.
  // t304: a live shell without labels. T303 (only in the AC17 test): a live terminal whose `hc get` fails.
  const ls = {
    terminals: [
      { address: "t300", agent: "claude-code", name: "lead-acm-398", state: "live" },
      { address: "t301", agent: "claude-code", name: "plan-acm-398", state: "exited" },
      { address: "t302", agent: "claude-code", name: "plan-acm-401", state: "live" },
      { address: "t304", agent: "zsh", name: "scratch", state: "live" },
    ],
  };
  const T303 = { address: "t303", agent: "claude-code", name: "chat-acm-398", state: "live" };
  const gets: Record<string, string> = {
    t300: getJson("t300", { "herdr.space": SP, role: "lead", ticket: "ACM-398", client: "claude-acme" }),
    t301: getJson("t301", { "herdr.space": SP, role: "planner", ticket: "ACM-398", client: "claude-acme" }, "exited"),
    t302: getJson("t302", { "herdr.space": SP, role: "planner", ticket: "ACM-401", client: "claude-acme" }),
    t304: getJson("t304", {}),
  };
  const recorded = (terminals = ls.terminals) =>
    fake((cmd, args) => {
      if (cmd === "hc" && args[0] === "ls") return JSON.stringify({ terminals });
      if (cmd === "hc" && args[0] === "get" && gets[args[1]]) return gets[args[1]];
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });

  it("AC5 base: returns the address of the live terminal whose role and ticket labels match", async () => {
    recorded();
    await expect(findSession({ ticket: "ACM-398", role: "lead" })).resolves.toBe("t300");
    await expect(findSession({ ticket: "ACM-401", role: "planner" })).resolves.toBe("t302");
  });

  it("AC5 base: returns null when only a terminal that is not live matches, or none matches", async () => {
    recorded();
    await expect(findSession({ ticket: "ACM-398", role: "planner" })).resolves.toBeNull();
    await expect(findSession({ ticket: "ACM-398", role: "chat" })).resolves.toBeNull();
    await expect(findSession({ ticket: "ACM-999", role: "lead" })).resolves.toBeNull();
  });

  it("AC17: fails closed: rejects (never null) when `hc get` fails for a terminal that `hc ls` reports as live", async () => {
    // t303 is live in `hc ls`, and its `hc get` throws: a live Lead must never look like "no session".
    const calls = recorded([...ls.terminals, T303]);
    await expect(findSession({ ticket: "ACM-398", role: "chat" })).rejects.toBeInstanceOf(Error);
    await expect(findSession({ ticket: "ACM-401", role: "lead" })).rejects.toBeInstanceOf(Error);
    expect(calls.some((c) => c.args[0] === "get" && c.args[1] === "t303")).toBe(true);
  });

  it("AC17: a terminal of another machine (address with `/`) is never read with `hc get`, never matches and cannot make it reject", async () => {
    // mac-two/t3y: a live terminal of a second machine reached over SSH; it keeps its own CTO and is never touched here.
    const remote = { address: "mac-two/t3y", agent: "claude-code", name: "lead-acm-777", state: "live" };
    const remoteGet = getJson("mac-two/t3y", { "herdr.space": SP, role: "lead", ticket: "ACM-777", client: "claude-acme" });
    for (const remoteFails of [false, true]) {
      const calls = fake((cmd, args) => {
        if (cmd === "hc" && args[0] === "ls") return JSON.stringify({ terminals: [...ls.terminals, remote] });
        if (cmd === "hc" && args[0] === "get" && args[1] === "mac-two/t3y" && !remoteFails) return remoteGet;
        if (cmd === "hc" && args[0] === "get" && gets[args[1]]) return gets[args[1]];
        throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
      });
      await expect(findSession({ ticket: "ACM-777", role: "lead" })).resolves.toBeNull();
      await expect(findSession({ ticket: "ACM-398", role: "lead" })).resolves.toBe("t300");
      expect(calls.some((c) => c.args[0] === "get" && c.args[1].includes("/"))).toBe(false);
    }
  });

  it("AC5 base: fails closed: rejects (never null) when `hc ls` is missing or fails", async () => {
    setRunner(missing);
    await expect(findSession({ ticket: "ACM-398", role: "lead" })).rejects.toBeInstanceOf(Error);
    setRunner(failing);
    await expect(findSession({ ticket: "ACM-398", role: "lead" })).rejects.toBeInstanceOf(Error);
    fake(() => "not json");
    await expect(findSession({ ticket: "ACM-398", role: "lead" })).rejects.toBeInstanceOf(Error);
  });
});

describe("listSpaces", () => {
  const ls = {
    spaces: [
      {
        id: SP,
        name: "acme · Billing retry flow",
        folder: "/Users/dev/www/app-alfa",
        active: true,
        tabs: [
          { id: TB_PLAN, name: "plano", terminals: [{ terminal: "t900", pane: "p1", status: "idle" }] },
          { id: TB_NEW, name: "ACM-398 send invoice emails through", terminals: [{ terminal: "t901" }, { terminal: "t902" }] },
        ],
      },
      { id: "sp00000000000000000000000000000002", name: "beta · empty", folder: "/Users/dev/www/app-beta", active: false, tabs: [] },
    ],
    recent: [],
  };

  it("AC5 base: maps `herdr-app ls` to spaces, tabs and terminal addresses", async () => {
    const calls = fake(() => JSON.stringify(ls));

    const spaces = await listSpaces();

    expect(calls[0]).toEqual({ cmd: "herdr-app", args: ["ls"] });
    expect(spaces).toMatchObject([
      {
        id: SP,
        name: "acme · Billing retry flow",
        tabs: [
          { id: TB_PLAN, name: "plano", terminals: ["t900"] },
          { id: TB_NEW, name: "ACM-398 send invoice emails through", terminals: ["t901", "t902"] },
        ],
      },
      { id: "sp00000000000000000000000000000002", name: "beta · empty", tabs: [] },
    ]);
  });

  it("AC5 base: returns [] when the app is missing or fails", async () => {
    setRunner(missing);
    await expect(listSpaces()).resolves.toEqual([]);
    setRunner(failing);
    await expect(listSpaces()).resolves.toEqual([]);
    fake(() => "not json");
    await expect(listSpaces()).resolves.toEqual([]);
  });
});

describe("close and rename", () => {
  const ok = () => fake(() => JSON.stringify({ ok: true }));

  it("AC5 base: closeTab runs `herdr-app do tab.close --id <tab>`", async () => {
    const calls = ok();
    await closeTab(TB_NEW);
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe("herdr-app");
    expect(calls[0].args.slice(0, 2)).toEqual(["do", "tab.close"]);
    expect(flags(calls[0].args)).toEqual({ "--id": TB_NEW });
  });

  it("AC5 base: closeSpace always passes --confirmed true", async () => {
    const calls = ok();
    await closeSpace(SP);
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(0, 2)).toEqual(["do", "space.close"]);
    expect(flags(calls[0].args)).toEqual({ "--id": SP, "--confirmed": "true" });
  });

  it("AC26: renameSpace runs `herdr-app do space.rename --id <space> --name <name>`", async () => {
    const calls = ok();
    await renameSpace(SP, "acme · Billing retry flow");
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(0, 2)).toEqual(["do", "space.rename"]);
    expect(flags(calls[0].args)).toEqual({ "--id": SP, "--name": "acme · Billing retry flow" });
  });

  it("AC5 base: a close that the app answers with `error` rejects with its text", async () => {
    fake(() => JSON.stringify({ error: "no space with id sp00000000000000000000000000000009" }));
    await expect(closeSpace("sp00000000000000000000000000000009")).rejects.toThrow("no space with id");
  });

  it("AC5 base: JIDOKA_HERDR_APP names the binary for close and rename too", async () => {
    vi.stubEnv("JIDOKA_HERDR_APP", "/Users/dev/bin/fake-herdr-app");
    const calls = ok();
    await closeTab(TB_NEW);
    await closeSpace(SP);
    await renameSpace(SP, "acme · x");
    expect(calls.map((c) => c.cmd)).toEqual(Array(3).fill("/Users/dev/bin/fake-herdr-app"));
  });
});
