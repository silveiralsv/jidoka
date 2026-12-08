// JIDOKA-ENXUTO P13 · RNF1, the tailnet line of the approved design (the sidebar footer "Só tailnet · <this machine>"
// and the "Segurança" block of the settings page). New module lib/tailnet.ts:
//   tailnetStatus(now?: Date): Promise<{ self: { name, online }, devices: { name, os, online, lastSeen, self }[] } | null>
// - one `tailscale status --json` through the shared runner of lib/sources/herdr.ts (runCommand, so setRunner fakes
//   it); the binary is JIDOKA_TAILSCALE, else `tailscale`, read at call time;
// - self = Self.HostName and Self.Online;
// - devices = this machine first, then the peers whose UserID is Self.UserID (the owner's own devices: never another
//   person's machine), sorted by name; os = OS ("" is null); lastSeen = LastSeen (the zero date 0001-01-01… is null);
// - null when the binary is missing, fails, prints invalid JSON, or BackendState is not "Running";
// - the answer is kept for 60 s: `now` is the injected clock;
// - it only reads: the one argv it ever runs is ["status", "--json"].
// The module is loaded fresh per test, with a fresh lib/sources/herdr.ts, so the 60 s memory never leaks between tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "./helpers";

type Device = { name: string; os: string | null; online: boolean; lastSeen: Date | null; self: boolean };
type Status = { self: { name: string; online: boolean }; devices: Device[] } | null;

const ZERO = "0001-01-01T00:00:00Z";
const T0 = new Date("2026-12-07T12:00:00-03:00");
const OWNER_ID = 1000001;
const OTHER_ID = 2000002;

// A `tailscale status --json` of an owner with a Mac (this machine), an iPhone, an iPad, and two machines shared by
// another person on the same tailnet. Map order is not name order on purpose.
function status(over: Record<string, unknown> = {}) {
  return {
    Version: "1.90.0",
    BackendState: "Running",
    TailscaleIPs: ["100.64.0.1"],
    Self: {
      ID: "nSelf",
      HostName: "mac-dev",
      DNSName: "mac-dev.tail00000.ts.net.",
      OS: "macOS",
      UserID: OWNER_ID,
      Online: true,
      LastSeen: ZERO,
    },
    Peer: {
      "nodekey:aaa": { ID: "n1", HostName: "iphone-dev", DNSName: "iphone-dev.tail00000.ts.net.", OS: "iOS", UserID: OWNER_ID, Online: true, LastSeen: ZERO },
      "nodekey:bbb": { ID: "n2", HostName: "build-box", DNSName: "build-box.tail00000.ts.net.", OS: "linux", UserID: OTHER_ID, Online: true, LastSeen: ZERO },
      "nodekey:ccc": {
        ID: "n3",
        HostName: "ipad-dev",
        DNSName: "ipad-dev.tail00000.ts.net.",
        OS: "iOS",
        UserID: OWNER_ID,
        Online: false,
        LastSeen: "2026-12-06T21:30:00Z",
      },
      "nodekey:ddd": { ID: "n4", HostName: "alex-laptop", DNSName: "alex-laptop.tail00000.ts.net.", OS: "windows", UserID: OTHER_ID, Online: false, LastSeen: "2026-12-01T10:00:00Z" },
    },
    User: {
      [OWNER_ID]: { ID: OWNER_ID, LoginName: "dev@example.com", DisplayName: "Dev" },
      [OTHER_ID]: { ID: OTHER_ID, LoginName: "someone@example.com", DisplayName: "Someone" },
    },
    ...over,
  };
}

let calls: string[][] = [];
let answer: () => Promise<string>;
const fake: Run = async (cmd, args) => {
  calls.push([cmd, ...args]);
  return answer();
};
const prints = (o: unknown) => () => Promise.resolve(typeof o === "string" ? o : JSON.stringify(o));
const throws = (e: Error & { code?: unknown }) => () => Promise.reject(e);

// A fresh lib/tailnet.ts and lib/sources/herdr.ts pair, with the fake runner.
async function load() {
  vi.resetModules();
  const herdr = await import("../lib/sources/herdr");
  herdr.setRunner(fake);
  const mod = await import("../lib/tailnet");
  return (now?: Date) => (mod.tailnetStatus as unknown as (now?: Date) => Promise<Status>)(now);
}

beforeEach(() => {
  calls = [];
  answer = prints(status());
  vi.stubEnv("JIDOKA_TAILSCALE", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("RNF1: tailnetStatus reads this machine and the owner's own devices", () => {
  it("RNF1: self is this machine's HostName and Online", async () => {
    const tailnet = await load();
    expect((await tailnet(T0))!.self).toEqual({ name: "mac-dev", online: true });
  });

  it("RNF1: this machine first, then the owner's peers by name; another person's machines are never listed", async () => {
    const tailnet = await load();
    const s = (await tailnet(T0))!;
    expect(s.devices.map((d) => d.name)).toEqual(["mac-dev", "ipad-dev", "iphone-dev"]);
    expect(s.devices.map((d) => d.name)).not.toContain("build-box");
    expect(s.devices.map((d) => d.name)).not.toContain("alex-laptop");
  });

  it("RNF1: each device has its OS, online, lastSeen and whether it is this machine", async () => {
    const tailnet = await load();
    const s = (await tailnet(T0))!;
    expect(s.devices).toEqual([
      { name: "mac-dev", os: "macOS", online: true, lastSeen: null, self: true },
      { name: "ipad-dev", os: "iOS", online: false, lastSeen: new Date("2026-12-06T21:30:00Z"), self: false },
      { name: "iphone-dev", os: "iOS", online: true, lastSeen: null, self: false },
    ]);
  });

  it("RNF1: an empty OS is null; a peer without LastSeen has lastSeen null", async () => {
    const s0 = status();
    const peers = s0.Peer as Record<string, Record<string, unknown>>;
    peers["nodekey:aaa"] = { ...peers["nodekey:aaa"], OS: "" };
    delete peers["nodekey:ccc"].LastSeen;
    answer = prints(s0);
    const tailnet = await load();
    const s = (await tailnet(T0))!;
    expect(s.devices.find((d) => d.name === "iphone-dev")!.os).toBeNull();
    expect(s.devices.find((d) => d.name === "ipad-dev")!.lastSeen).toBeNull();
  });

  it("RNF1: a tailnet with no peer at all has this machine only", async () => {
    answer = prints(status({ Peer: undefined }));
    const tailnet = await load();
    expect((await tailnet(T0))!.devices).toEqual([{ name: "mac-dev", os: "macOS", online: true, lastSeen: null, self: true }]);
  });

  it("RNF1: this machine offline is self.online false", async () => {
    answer = prints(status({ Self: { ...status().Self, Online: false } }));
    const tailnet = await load();
    expect((await tailnet(T0))!.self).toEqual({ name: "mac-dev", online: false });
  });
});

describe("RNF1: tailnetStatus is null when the tailnet cannot be read", () => {
  const cases: [string, () => Promise<string>][] = [
    ["the binary is missing", throws(Object.assign(new Error("spawn tailscale ENOENT"), { code: "ENOENT" }))],
    ["the command fails", throws(Object.assign(new Error("failed to connect to local tailscaled"), { code: 1 }))],
    ["the output is not JSON", prints("Tailscale is stopped.")],
    ["the backend is Stopped", prints(status({ BackendState: "Stopped" }))],
    ["the backend needs a login", prints(status({ BackendState: "NeedsLogin" }))],
    ["the backend state is missing", prints(status({ BackendState: undefined }))],
  ];
  for (const [name, a] of cases)
    it(`RNF1: null when ${name}`, async () => {
      answer = a;
      const tailnet = await load();
      expect(await tailnet(T0)).toBeNull();
    });
});

describe("RNF1: the command tailnetStatus runs", () => {
  it("RNF1: it only reads: the one argv it ever runs is status --json, with the default binary `tailscale`", async () => {
    const tailnet = await load();
    await tailnet(T0);
    await tailnet(new Date(T0.getTime() + 61_000));
    answer = throws(Object.assign(new Error("failed"), { code: 1 }));
    await tailnet(new Date(T0.getTime() + 122_000));
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c).toEqual(["tailscale", "status", "--json"]);
  });

  it("RNF1: JIDOKA_TAILSCALE names the binary, read at call time", async () => {
    const tailnet = await load();
    vi.stubEnv("JIDOKA_TAILSCALE", "/opt/fake/tailscale");
    await tailnet(T0);
    expect(calls).toEqual([["/opt/fake/tailscale", "status", "--json"]]);
  });
});

describe("RNF1: the answer is kept for 60 s", () => {
  it("RNF1: a second call within 60 s runs no command and gives the same answer", async () => {
    const tailnet = await load();
    const first = await tailnet(T0);
    answer = prints(status({ Self: { ...status().Self, Online: false } }));
    const second = await tailnet(new Date(T0.getTime() + 59_000));
    expect(calls).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it("RNF1: after 60 s the command runs again and the new answer comes", async () => {
    const tailnet = await load();
    await tailnet(T0);
    answer = prints(status({ Self: { ...status().Self, Online: false } }));
    const later = await tailnet(new Date(T0.getTime() + 61_000));
    expect(calls).toHaveLength(2);
    expect(later!.self.online).toBe(false);
  });
});
