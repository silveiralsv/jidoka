// The live CTOs from herdr-core: `hc ls --json`, then `hc get <address> --json` per terminal.
import { execRun, memo, type Run } from "./run";

// `msg`: the terminal's status message (what the CTO says it is doing or waiting for).
export type Cto = { name: string; space: string; address: string; status: string | null; msg: string | null };

type Terminal = { address: string; status?: { state?: string; msg?: string } | null; labels?: Record<string, string> };

let run: Run = execRun;

const ctos = memo(30_000, async (): Promise<{ available: boolean; ctos: Cto[] }> => {
  try {
    const ls = JSON.parse(await run("hc", ["ls", "--json"])) as { terminals?: { address: string }[] };
    const terminals = await Promise.all(
      (ls.terminals ?? []).map((t) =>
        run("hc", ["get", t.address, "--json"])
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
    return { available: true, ctos: found };
  } catch {
    return { available: false, ctos: [] }; // hc missing or failing
  }
});

export const listCtos = () => ctos.get();

export function setRunner(r: Run) {
  run = r;
  ctos.clear();
}
