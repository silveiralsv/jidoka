// The owner's tailnet (RNF1), from `tailscale status --json`: this machine and the owner's own devices, never another
// person's. Reads only. JIDOKA_TAILSCALE names the binary (a fake for checks), else `tailscale` on the PATH.
import { runCommand } from "./sources/herdr";

export type Device = { name: string; os: string | null; online: boolean; lastSeen: Date | null; self: boolean };
export type Tailnet = { self: { name: string; online: boolean }; devices: Device[] };

type Node = { HostName?: string; OS?: string; UserID?: number; Online?: boolean; LastSeen?: string };

// LastSeen is the zero date (0001-01-01) for a node tailscale never saw go offline: null, as a missing one.
const seen = (s?: string) => {
  const at = Date.parse(s ?? "");
  return at > 0 ? new Date(at) : null;
};
const device = (n: Node, self: boolean): Device => ({ name: n.HostName ?? "", os: n.OS || null, online: !!n.Online, lastSeen: seen(n.LastSeen), self });

// null when tailscale is missing, fails, prints no JSON, or is not running.
async function read(): Promise<Tailnet | null> {
  try {
    const st = JSON.parse(await runCommand(process.env.JIDOKA_TAILSCALE || "tailscale", ["status", "--json"]));
    const me: Node | undefined = st?.Self;
    if (st?.BackendState !== "Running" || !me) return null;
    const peers = Object.values((st.Peer ?? {}) as Record<string, Node>)
      .filter((p) => me.UserID !== undefined && p.UserID === me.UserID)
      .map((p) => device(p, false))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { self: { name: me.HostName ?? "", online: !!me.Online }, devices: [device(me, true), ...peers] };
  } catch {
    return null;
  }
}

// Every page render asks: one command per minute at most.
let kept: { at: number; value: Promise<Tailnet | null> } | null = null;

export function tailnetStatus(now = new Date()): Promise<Tailnet | null> {
  if (!kept || now.getTime() - kept.at >= 60_000) kept = { at: now.getTime(), value: read() };
  return kept.value;
}
