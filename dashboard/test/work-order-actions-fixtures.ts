// Shared world for the tests of the work order page's actions (JIDOKA-ENXUTO P8b): state files in a temp folder and a
// fake `hc` with the live terminals behind them. Nothing here touches a live Herdr or the user's real folders.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Run } from "./helpers";

export const OWNER = "dev@example.com";
export const LOCAL = { host: "127.0.0.1:4400" };
export const OTHER = { "tailscale-user-login": "someone@example.com", host: "127.0.0.1:4400" };
export const ALFA = "/Users/dev/www/app-alfa";
export const SP = "sp00000000000000000000000000000148";
// 2026-12-01 18:00 at -03:00 (vitest.config.ts sets TZ): what updateState stamps with a fake Date.
export const STAMP = "2026-12-01T18:00:00-0300";

export type StateOpts = {
  ticket?: string; // the frontmatter ticket; the folder name by default
  kind?: string | null; // null: a v1 file, without `kind:`
  type?: string;
  plan?: string; // PLANO-SEM-PAI: the plan record id, "none" by default
  paused?: string; // the time of the user's pause request, "none" by default
  pauseSent?: string; // `pause_sent:`, when the scheduler sent PAUSE to the Lead; "none" by default
  pr?: string;
  extra?: string[]; // more frontmatter lines, "<key>: <value>"
  status: string;
  score?: string;
  scoreLines?: string[];
  planner?: string;
  lead?: string;
  asks?: string[]; // raw lines under "## Needs you"
  answered?: string[]; // raw lines under "## Answered"
  log?: string[]; // log lines after the first one, "<time> <text>"
};

export function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

// <root>/<folder>/state.md, in the shape the Planner and the Lead write.
export function stateFile(root: string, folder: string, o: StateOpts) {
  const ticket = o.ticket ?? folder;
  const fm = [
    `ticket: ${ticket}`,
    `title: "Billing: export the invoices of ${ticket}"`,
    `url: https://linear.app/acme/issue/${ticket}/billing-export`,
    `type: ${o.type ?? "feature"}`,
    ...(o.kind === null ? [] : [`kind: ${o.kind ?? "work_order"}`]),
    `plan: ${o.plan ?? "none"}`,
    `paused: ${o.paused ?? "none"}`,
    `pause_sent: ${o.pauseSent ?? "none"}`,
    "depends_on: none",
    `score: ${o.score ?? "none"}`,
    `planner: ${o.planner ?? `plan-${ticket.toLowerCase()}`}`,
    `lead: ${o.lead ?? "none"}`,
    `space: ${SP}`,
    `repo: ${ALFA}`,
    `pr: ${o.pr ?? "none"}`,
    ...(o.extra ?? []),
    `status: ${o.status}`,
    "updated: 2026-12-01T16:00:00-0300",
  ];
  const body = [
    ...(o.scoreLines ? ["## Score", "", ...o.scoreLines.map((l) => `- ${l}`), ""] : []),
    "## Needs you",
    "",
    ...(o.asks ?? []),
    "",
    "## Answered",
    "",
    ...(o.answered ?? []),
    "",
    "## Log",
    "",
    "- 2026-12-01T15:00:00-0300 planning: Planner started",
    ...(o.log ?? []).map((l) => `- ${l}`),
    "",
  ];
  return write(join(root, folder, "state.md"), ["---", ...fm, "---", "", ...body].join("\n"));
}

// PLANO-SEM-PAI · <root>/<folder>/state.md of a plan record (`kind: plan`), as the register-plan skill writes it.
export function planFile(root: string, folder: string, o: { ticket?: string; title?: string; closed?: string; repo?: string } = {}) {
  const ticket = o.ticket ?? folder;
  const fm = [
    "kind: plan",
    `ticket: ${ticket}`,
    `title: "${o.title ?? `Plan ${ticket}`}"`,
    `url: https://linear.app/acme/project/${ticket.toLowerCase()}`,
    `repo: ${o.repo ?? ALFA}`,
    "approved: 2026-12-01T09:00:00-0300",
    `closed: ${o.closed ?? "none"}`,
    "updated: 2026-12-01T09:00:00-0300",
  ];
  return write(join(root, folder, "state.md"), ["---", ...fm, "---", "", "## Log", "", "- 2026-12-01T09:00:00-0300 plan registered", ""].join("\n"));
}

// A live terminal of `hc ls --json` and its `hc get --json` labels (null: `hc get` fails for it).
export type Term = { address: string; name: string; labels: Record<string, string> | null; state?: string; agent?: string };

export const planner = (address: string, ticket: string): Term => ({
  address,
  name: `plan-${ticket.toLowerCase()}`,
  labels: { role: "planner", ticket, client: "claude-acme", "herdr.space": SP },
});
export const lead = (address: string, ticket: string): Term => ({
  address,
  name: `lead-${ticket.toLowerCase()}`,
  labels: { role: "lead", ticket, client: "claude-acme", "herdr.space": SP },
});

// A recording hc: `ls` lists `terms`, `get` answers their labels, `send` resolves. Every call goes to `calls`.
export function fakeHc(terms: Term[], calls: string[][], opts: { lsFails?: boolean; sendFails?: boolean } = {}): Run {
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd !== "hc") throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    if (args[0] === "ls") {
      if (opts.lsFails) throw Object.assign(new Error("hc: the Herdr server is not running"), { code: 1 });
      return JSON.stringify({
        terminals: terms.map((t) => ({
          address: t.address,
          agent: t.agent ?? "claude-code",
          cwd: ALFA,
          name: t.name,
          state: t.state ?? "live",
          status: "idle",
          where: "acme · Billing export / plano",
        })),
      });
    }
    if (args[0] === "get") {
      const t = terms.find((x) => x.address === args[1]);
      if (!t?.labels) throw Object.assign(new Error(`hc: no terminal ${args[1]}`), { code: 1 });
      return JSON.stringify({
        address: t.address,
        argv: ["claude", "--agent", "opus-high-planner"],
        created_ms: 0,
        cwd: ALFA,
        labels: t.labels,
        name: t.name,
        state: t.state ?? "live",
        status: { state: "idle", msg: "" },
        title: "✳ Plan",
      });
    }
    if (args[0] === "send") {
      if (opts.sendFails) throw Object.assign(new Error("hc: the terminal is waiting for a permission"), { code: 1 });
      return "";
    }
    throw new Error(`unexpected command: hc ${args.join(" ")}`);
  };
}

export const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");
