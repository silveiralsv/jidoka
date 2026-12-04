// SETTINGS safety net: current behavior the Settings tab builds on and keeps.
// - lib/sources/herdr.ts: the live CTOs (`listCtos`), the terminal of a name (`findTerminal`), `sendText` argv.
// - lib/auth.ts `canSend`: the edges the AC2 tests of cto-reply.test.ts do not cover.
// - The read APIs write nothing under the workflows root (the Settings save is the only file write).
// This file never imports lib/settings, so it loads and passes before that module exists.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { canSend } from "../lib/auth";
import { getCtoSummary, getCtos, getLog, getOverview, getWorkOrder, getWorkOrders } from "../lib/data";
import { setRunner as setGithubRunner } from "../lib/sources/github";
import { findTerminal, listCtos, sendText, setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, NOW, SP_ALFA, SP_GAMA, failing, ghRecorded, hcRecorded, missing, snapshot, type Run } from "./helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
});

describe("safety net: listCtos", () => {
  it("maps status and msg of each live CTO; msg is null when the terminal has none", async () => {
    setHerdrRunner(hcRecorded);
    const { ctos } = await listCtos();
    const byName = Object.fromEntries(ctos.map((c) => [c.name, c]));
    expect(byName["app-gama"]).toEqual({ name: "app-gama", space: SP_GAMA, address: "t13t", status: "error", msg: "monthly spend limit" });
    // t148 runs in an app-gama cwd, but its `where` label names app-alfa: the label wins.
    expect(byName["app-alfa"]).toEqual({ name: "app-alfa", space: SP_ALFA, address: "t148", status: "done", msg: null });
  });

  it("a failing `hc get` skips only that terminal; role=cto without a space is skipped; no `where` names it by its space", async () => {
    const terminals: Record<string, unknown> = {
      t1: { address: "t1", labels: { role: "cto", "herdr.space": "sp-one", where: "app-alfa / cto" }, status: { state: "done" } },
      t3: { address: "t3", labels: { role: "cto", where: "app-beta / cto" }, status: { state: "done" } },
      t4: { address: "t4", labels: { role: "cto", "herdr.space": "sp-four" }, status: null },
    };
    const run: Run = async (cmd, args) => {
      if (args[0] === "ls") return JSON.stringify({ terminals: [{ address: "t1" }, { address: "t2" }, { address: "t3" }, { address: "t4" }] });
      if (args[0] === "get" && terminals[args[1]]) return JSON.stringify(terminals[args[1]]);
      throw new Error(`hc: no terminal ${args[1]}`);
    };
    setHerdrRunner(run);
    expect(await listCtos()).toEqual({
      available: true,
      ctos: [
        { name: "app-alfa", space: "sp-one", address: "t1", status: "done", msg: null },
        { name: "sp-four", space: "sp-four", address: "t4", status: null, msg: null },
      ],
    });
  });

  it("missing or failing hc: not available, no CTOs", async () => {
    setHerdrRunner(missing);
    expect(await listCtos()).toEqual({ available: false, ctos: [] });
    setHerdrRunner(failing);
    expect(await listCtos()).toEqual({ available: false, ctos: [] });
  });
});

describe("safety net: findTerminal and sendText", () => {
  it("findTerminal matches the exact name in `hc ls`, else null; null when hc fails", async () => {
    setHerdrRunner(async (cmd, args) => {
      if (args[0] === "ls") return JSON.stringify({ terminals: [{ address: "t9", name: "lead-acm-9601" }, { address: "t8", name: "lead-acm-96" }] });
      throw new Error("unexpected");
    });
    expect(await findTerminal("lead-acm-9601")).toBe("t9");
    expect(await findTerminal("lead-acm")).toBeNull();
    setHerdrRunner(failing);
    expect(await findTerminal("lead-acm-9601")).toBeNull();
  });

  it("sendText runs `<hc> send <address> <text>` with no flags; JIDOKA_HC names the binary", async () => {
    const calls: string[][] = [];
    setHerdrRunner(async (cmd, args) => {
      calls.push([cmd, ...args]);
      return "";
    });
    vi.stubEnv("JIDOKA_HC", "");
    await sendText("t13t", "--force");
    vi.stubEnv("JIDOKA_HC", "/tmp/fake-hc");
    await sendText("t148", "Settings changed");
    expect(calls).toEqual([
      ["hc", "send", "t13t", "--force"],
      ["/tmp/fake-hc", "send", "t148", "Settings changed"],
    ]);
  });
});

describe("safety net: canSend edges", () => {
  const TAILNET = "dashboard-host.tail00000.ts.net";

  it("trims the login and the owner before comparing", () => {
    expect(canSend({ "tailscale-user-login": "  dev@example.com ", host: TAILNET }, { owner: " Dev@Example.com " })).toBe(true);
  });

  it("an empty Tailscale login may not send, also on a local host", () => {
    expect(canSend({ "tailscale-user-login": "", host: "127.0.0.1:4400" }, { owner: "dev@example.com" })).toBe(false);
  });

  it("localhost with a port is local access", () => {
    expect(canSend({ host: "localhost:4400" })).toBe(true);
  });
});

describe("safety net: the read APIs write nothing", () => {
  const saved = process.env.JIDOKA_WORKFLOWS;
  let tmp: string;
  let root: string;

  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "settings-safety-"));
    root = join(tmp, "workflows");
    cpSync(`${FIXTURES}work-orders/workflows`, root, { recursive: true });
    cpSync(`${FIXTURES}workflows`, root, { recursive: true });
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.JIDOKA_WORKFLOWS;
    else process.env.JIDOKA_WORKFLOWS = saved;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("Overview, Log, CTOs and Work orders leave the workflows root as it was, with no settings.json", async () => {
    process.env.JIDOKA_WORKFLOWS = root;
    setHerdrRunner(hcRecorded);
    setGithubRunner(ghRecorded());
    const before = snapshot(root);
    const q = { cto: "all", days: 14, now: NOW };
    await getOverview(q);
    await getLog(q);
    await getCtos();
    await getCtoSummary();
    await getWorkOrders(q);
    await getWorkOrder({ ticket: "ACM-9401" });
    expect(snapshot(root)).toEqual(before);
    expect(Object.keys(before)).not.toContain("settings.json");
  });
});
