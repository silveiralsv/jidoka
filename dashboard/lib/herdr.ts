// Herdr spaces, tabs and sessions: their names, and the commands that open, find, list, rename and close them.
// Spaces and tabs belong to the app (`herdr-app`); a session is a herdr-core terminal (`hc run`) in a space's tab.
// Every command goes through the runner of sources/herdr.ts (setRunner swaps it in the tests). Never --force.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expandHome } from "./paths";
import { hc, isLocal, runCommand } from "./sources/herdr";

// JIDOKA_HERDR_APP names the app binary (a fake for checks), else `herdr-app` on the PATH. Read at call time.
const app = () => process.env.JIDOKA_HERDR_APP || "herdr-app";

export type Role = "planner" | "lead" | "chat";

// The first line of an error, without the command line of a failed `hc run`: it carries the prompt and the env. Any
// other `KEY=value` left in it becomes `KEY=***`: the value could be a token.
export const reasonOf = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .split(/\r?\n/)[0]
    .replace(/Command failed:.*/, "command failed")
    .replace(/\b([A-Z_][A-Z0-9_]*)=\S+/g, "$1=***")
    .trim();

// <workflows>/.runner/spaces.json: the Herdr spaces jidoka opened. `board:<board id>`: the head space of a board, for
// its Planners and chats. `<ticket>`: the space of that ticket's Lead, in its worktree (Herdr lists it under the head).
// For an account in no board, `<root work order>`: the one space of its Planner and Leads. Written by the scheduler
// and by the dashboard.
// ponytail: read-modify-write; two processes that add an entry in the same instant can lose one (a lock file if it bites).
const spacesFile = (workflows: string) => join(workflows, ".runner", "spaces.json");
export async function readSpaces(workflows: string): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(spacesFile(workflows), "utf8"));
  } catch {
    return {};
  }
}
export async function writeSpaces(workflows: string, map: Record<string, string>) {
  await mkdir(join(workflows, ".runner"), { recursive: true });
  const tmp = `${spacesFile(workflows)}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(map, null, 2)}\n`);
  await rename(tmp, spacesFile(workflows));
}

// The first tab of a work order's space, where the Planner runs.
export const PLAN_TAB = "plano";
// The first tab of a board's space: a shell in the board's repository.
export const BOARD_TAB = "board";
// The tab of a Lead in its ticket's own space.
export const LEAD_TAB = "lead";

// Trims, collapses whitespace and cuts at a word boundary to at most `max` characters, with no separator left at the end.
function shorten(text: string, max: number) {
  const s = text.trim().replace(/\s+/g, " ");
  if (s.length <= max) return s;
  const space = s.lastIndexOf(" ", max); // a space at `max` keeps the whole word before it
  return (space > 0 ? s.slice(0, space) : s.slice(0, max)).replace(/[\s,;:·-]+$/, "");
}

// `<client> · <subject>`, the client without its `claude-` prefix: "acme · Billing retry flow".
export const spaceName = (client: string, subject: string) => `${client.replace(/^claude-/, "")} · ${shorten(subject, 40)}`;

// `<TICKET> <short title>`, the title lowercased: "ACM-398 send invoice emails through". The ticket is used as given.
export const tabName = (ticket: string | null, title: string) => [ticket, shorten(title.toLowerCase(), 28)].filter(Boolean).join(" ");

// The hc name of a session: plan-/lead-/chat-<ticket>, within hc's rule (1-32 of a-z 0-9 - _).
export const terminalName = (role: Role, ticket: string) =>
  `${{ planner: "plan", lead: "lead", chat: "chat" }[role]}-${ticket.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`.slice(0, 32);

// `herdr-app do <command> --key value …`, parsed. The app answers {"error":…} on stdout, with exit 1 or not:
// both reject with the app's text.
async function act(command: string, flags: Record<string, string>) {
  // Without an id the app acts on the selected space or tab, usually someone else's.
  if ("id" in flags && !flags.id) throw new Error(`${command}: empty id`);
  const out = await runCommand(app(), ["do", command, ...Object.entries(flags).flatMap(([k, v]) => [`--${k}`, v])]).catch(
    (e: { stdout?: string }) => {
      if (e?.stdout?.includes('"error"')) return e.stdout;
      throw e;
    },
  );
  const json = JSON.parse(out) as { error?: unknown };
  if (json.error) throw new Error(String(json.error));
  return json;
}

// A new space in `folder`, in the background, with its first tab named `plano` (or `tab`).
export const openSpace = (o: { name: string; folder: string; tab?: string }) =>
  act("space.new", { name: o.name, folder: o.folder, tab: o.tab ?? PLAN_TAB, focus: "false" }) as Promise<{ space: string; tab: string; terminal: string }>;

export const closeTab = async (tab: string) => {
  await act("tab.close", { id: tab });
};
// --confirmed true: else the app asks the person first; the caller has decided already.
export const closeSpace = async (space: string) => {
  await act("space.close", { id: space, confirmed: "true" });
};
export const moveSpace = async (space: string, index: number) => {
  await act("space.move", { id: space, index: String(index) });
};
export const renameSpace = async (space: string, name: string) => {
  await act("space.rename", { id: space, name });
};

// The head space of a board: its Planners and chats open there, each in its own tab, and Herdr's sidebar lists the
// spaces of its Leads under it. The sidebar reads a space's repository from its first tab, and lists a space whose
// first tab is in a linked worktree under the FIRST space, in the list's order, that is on the repository's main
// checkout. So a new head keeps its first tab, `board`, a shell in `folder` (the repository), and goes to the top of
// the list. The space spaces.json names while the app still has it, else an open space with the board's name (made by
// hand, or the file was lost), else a new one. `placeholder` is always null (kept for the callers' shape).
// ponytail: one head per board, on the repository of its first session; the Leads of a board's other repositories are
// listed under that repository's own first space, or alone. A head per board and repository if that bites.
export async function boardSpace(
  workflows: string,
  board: { id: string; name: string },
  folder: string,
  d: { listSpaces: typeof listSpaces; openSpace: typeof openSpace; moveSpace?: typeof moveSpace } = { listSpaces, openSpace, moveSpace },
): Promise<{ space: string; placeholder: string | null }> {
  const key = `board:${board.id}`;
  const map = await readSpaces(workflows);
  const open = await d.listSpaces();
  if (map[key] && open.some((s) => s.id === map[key])) return { space: map[key], placeholder: null };
  const named = open.find((s) => s.name === board.name);
  const opened = named ? null : await d.openSpace({ name: board.name, folder, tab: BOARD_TAB });
  const space = named?.id ?? opened!.space;
  // A space the sidebar could not move is only listed lower: the sessions still open.
  if (opened) await d.moveSpace?.(space, 1).catch(() => {});
  await writeSpaces(workflows, { ...(await readSpaces(workflows)), [key]: space });
  return { space, placeholder: null };
}

export type Session = {
  space: string; // the space it opens in (herdr.space label)
  tab: string; // the display name of its tab (tabName)
  name: string; // its hc name (terminalName)
  cwd: string;
  role: Role;
  ticket: string;
  client: string;
  configDir: string; // CLAUDE_CONFIG_DIR of the client's account
  defaultAccount?: boolean; // the account is ~/.claude: the session runs without CLAUDE_CONFIG_DIR (see openSession)
  prompt: string; // left out of the command with `resume`
  resume?: string; // a session id: `claude --resume <id>` continues that conversation, and the terminal gets the label moved=pending
  agent?: string;
  model?: string;
  effort?: string; // default high
  env?: Record<string, string>; // extra variables: never a label, never in an error
  envFrom?: Record<string, string[]>; // variables set from a command's stdout inside the session, for a token
};

// The variables openSession sets itself; a caller's env cannot override them.
const RESERVED = ["CLAUDE_CONFIG_DIR", "CLAUDE_EFFORT", "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE", "JIDOKA_WORKFLOWS"];

type Got = { address: string; state?: string; labels?: Record<string, string> };
const get = async (address: string) => JSON.parse(await runCommand(hc(), ["get", address, "--json"])) as Got;

// envFrom's shell, the same string for every call: the values, the commands and claude's arguments are only positional
// parameters, so no value (a token) is in the hc command line, which herdr-core keeps and `ps` shows. Parameters:
// <variables> then, per variable, <KEY> <argc> <argv...>, then claude's argv. Each command's stdout sets its variable
// (unset when empty); its stdin, stderr and exit status are dropped, so a failed lookup never stops the session.
const ENV_FROM = [
  'n=$1; shift',
  'while [ "$n" -gt 0 ]; do',
  '  k=$1; c=$2; shift 2',
  '  v=$(exec </dev/null 2>/dev/null; i=0; for a in "$@"; do [ "$i" -eq 0 ] && set --; [ "$i" -lt "$c" ] && set -- "$@" "$a"; i=$((i + 1)); done; exec "$@")',
  '  shift "$c"',
  '  if [ -n "$v" ]; then export "$k=$v"; else unset "$k"; fi',
  '  n=$((n - 1))',
  'done',
  'exec "$@"',
].join("\n");

// Starts claude in a new tab of the space, on the client's account, then renames the tab. The app gives a terminal
// started with `hc run` no herdr.tab label, so the tab is found through the app's own list (`herdr-app ls`): the tab of
// the session's space that holds its address, tried 10 times JIDOKA_HERDR_WAIT_MS apart; tab null when it never shows
// up. Rejects before running anything on a bad env key.
export async function openSession(o: Session): Promise<{ address: string; tab: string | null }> {
  const env = o.env ?? {};
  const from = Object.entries(o.envFrom ?? {});
  for (const key of [...Object.keys(env), ...from.map(([k]) => k)])
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || RESERVED.includes(key)) throw new Error(`invalid env key: ${JSON.stringify(key)}`);
  const workflows = process.env.JIDOKA_WORKFLOWS;
  const labels = { "herdr.space": o.space, role: o.role, ticket: o.ticket, client: o.client, ...(o.resume ? { moved: "pending" } : {}) };
  const args = [
    "run", "--bg", "--no-parent", "--json", "--name", o.name, "--cwd", o.cwd,
    ...Object.entries(labels).flatMap(([k, v]) => ["--label", `${k}=${v}`]),
    // The server's own variables are unset, so only these reach the session.
    "env", "-u", "CLAUDE_CONFIG_DIR", "-u", "CLAUDE_EFFORT", "-u", "JIDOKA_WORKFLOWS",
    // With CLAUDE_CONFIG_DIR set, Claude Code looks for its config inside that folder, so the default account (~/.claude,
    // whose config is ~/.claude.json) would start as a fresh install: its session runs without the variable.
    ...(o.defaultAccount ? [] : [`CLAUDE_CONFIG_DIR=${o.configDir}`]),
    ...(workflows ? [`JIDOKA_WORKFLOWS=${expandHome(workflows)}`] : []),
    "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1", // keeps the transcript, so the session can be resumed and measured
    ...Object.entries(env).map(([k, v]) => `${k}=${v}`),
    ...(from.length ? ["/bin/sh", "-c", ENV_FROM, "sh", String(from.length), ...from.flatMap(([k, cmd]) => [k, String(cmd.length), ...cmd])] : []),
    "claude", "--dangerously-skip-permissions",
    ...(o.agent ? ["--agent", o.agent] : []),
    ...(o.model ? ["--model", o.model] : []),
    "--effort", o.effort || "high",
    ...(o.resume ? ["--resume", o.resume] : [o.prompt]),
  ];

  let address: string;
  try {
    address = (JSON.parse(await runCommand(hc(), args)) as { address?: string }).address ?? "";
    if (!address) throw new Error("no address in the output");
  } catch (e) {
    // The failed command line carries the env values: they never leave in the error.
    let msg = e instanceof Error ? e.message : String(e);
    for (const v of Object.values(env)) if (v) msg = msg.replaceAll(v, "***");
    throw new Error(`hc run ${o.name} failed: ${msg}`);
  }

  const wait = Number(process.env.JIDOKA_HERDR_WAIT_MS || 500);
  let tab: string | null = null;
  for (let i = 0; i < 10 && !tab; i++) {
    if (i) await sleep(wait);
    tab = (await listSpaces()).find((s) => s.id === o.space)?.tabs.find((t) => t.terminals.includes(address))?.id ?? null;
  }
  // The session is open either way: a failed rename only leaves the app's default tab name.
  if (tab) await act("tab.rename", { id: tab, name: o.tab }).catch(() => {});
  return { address, tab };
}

// The address of the live local session with these role and ticket labels; null when none. Rejects when `hc ls` fails,
// or `hc get` fails for any live local terminal (it could be the one asked for), so a caller never takes "hc is down"
// for "no session" and opens a second one.
export async function findSession(o: { ticket: string; role: Role }): Promise<string | null> {
  const ls = JSON.parse(await runCommand(hc(), ["ls", "--json"])) as { terminals?: { address: string; state?: string }[] };
  const live = (ls.terminals ?? []).filter((t) => t.state === "live" && isLocal(t.address));
  const got = await Promise.all(live.map((t) => get(t.address)));
  return got.find((t) => t.state === "live" && t.labels?.role === o.role && t.labels?.ticket === o.ticket)?.address ?? null;
}

export type Space = { id: string; name: string; tabs: { id: string; name: string; terminals: string[] }[] };

type AppLs = { spaces?: { id: string; name: string; tabs?: { id: string; name: string; terminals?: { terminal: string }[] }[] }[] };

// The spaces of the open window, their tabs and each tab's terminal addresses; [] when the app is missing or failing.
export async function listSpaces(): Promise<Space[]> {
  try {
    const ls = JSON.parse(await runCommand(app(), ["ls"])) as AppLs;
    return (ls.spaces ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      tabs: (s.tabs ?? []).map((t) => ({ id: t.id, name: t.name, terminals: (t.terminals ?? []).map((x) => x.terminal) })),
    }));
  } catch {
    return [];
  }
}
