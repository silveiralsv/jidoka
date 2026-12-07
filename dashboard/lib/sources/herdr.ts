// herdr-core (`hc`): the live terminals and CTOs (`hc ls --json`, then `hc get <address> --json` per terminal), a terminal's
// screen (`hc read`), the terminal of a name, and the one write the dashboard makes, `hc send` to a CTO, a Lead or a Planner.
import { execRun, memo, type Run } from "./run";

// JIDOKA_HC names the binary (a fake hc for checks), else `hc` on the PATH. Read at call time.
export const hc = () => process.env.JIDOKA_HC || "hc";

// `hc ls` also lists the terminals of other machines reached over SSH, as `<machine>/<address>`. Those machines run their
// own sessions (and their own CTO): never read, count or close them from here; an offline one would also fail `hc get`.
export const isLocal = (address: string) => !address.includes("/");

// `msg`: the terminal's status message (what the CTO says it is doing or waiting for).
export type Cto = { name: string; space: string; address: string; status: string | null; msg: string | null };

type Terminal = { address: string; status?: { state?: string; msg?: string } | null; labels?: Record<string, string> };

// A terminal of `hc ls --json`: its name (a Lead's or a Planner's) and its session status (working, idle, done, blocked).
export type Listed = { address: string; name?: string; status?: string };

let run: Run = execRun;

// The current runner (execRun, or the fake of setRunner), so lib/herdr.ts runs its commands through it too.
export const runCommand: Run = (cmd, args) => run(cmd, args);

const ctos = memo(30_000, async (): Promise<{ available: boolean; ctos: Cto[]; terminals: Listed[] }> => {
  try {
    const ls = JSON.parse(await run(hc(), ["ls", "--json"])) as { terminals?: Listed[] };
    const terminals = await Promise.all(
      (ls.terminals ?? []).map((t) =>
        run(hc(), ["get", t.address, "--json"])
          .then((out) => JSON.parse(out) as Terminal)
          .catch(() => null),
      ),
    );
    const found: Cto[] = [];
    for (const t of terminals) {
      const labels = t?.labels ?? {};
      const space = labels["herdr.space"];
      // Two CTOs in one space: the first one in `ls` order wins.
      if (!t || labels.role !== "cto" || !space || found.some((c) => c.space === space)) continue;
      found.push({ name: (labels.where ?? "").split(" / ")[0] || space, space, address: t.address, status: t.status?.state ?? null, msg: t.status?.msg || null });
    }
    return { available: true, ctos: found, terminals: ls.terminals ?? [] };
  } catch {
    return { available: false, ctos: [], terminals: [] }; // hc missing or failing
  }
});

export const listCtos = () => ctos.get().then(({ available, ctos }) => ({ available, ctos }));
// Every terminal of `hc ls --json`; [] when hc is missing or failing. Same call as listCtos.
export const listTerminals = () => ctos.get().then((r) => r.terminals);

// The terminal's screen with `lines` lines of history above it, as plain text.
export const readScreen = (address: string, lines = 150) => run(hc(), ["read", address, "--lines", String(lines)]);

// Pastes `text` into the terminal and presses Enter. No flags: never --force, so a CTO waiting on a
// permission dialog makes the send fail instead of answering the dialog.
export const sendText = (address: string, text: string) => run(hc(), ["send", address, text]);

// The address of the terminal whose `name` in `hc ls --json` is exactly `name`; null when none, or hc fails.
export async function findTerminal(name: string): Promise<string | null> {
  try {
    const ls = JSON.parse(await run(hc(), ["ls", "--json"])) as { terminals?: { address: string; name?: string }[] };
    return ls.terminals?.find((t) => t.name === name)?.address ?? null;
  } catch {
    return null;
  }
}

export function setRunner(r: Run) {
  run = r;
  ctos.clear();
}
