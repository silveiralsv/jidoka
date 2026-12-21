// The scheduler: a model-free process that does the mechanical work of the line (RNF2). A pass reads the state files,
// the live sessions (`hc ls` + `hc get` labels) and the PR states (`gh pr view`), calls decide() and applies the actions
// one by one. A process lock keeps one scheduler per workflows root; a restart re-reads everything (RNF3).
//
//   tsx runner/main.ts [--once] [--dry-run]
//
// --once: one pass, then exit. --dry-run: print the decided actions and the waiting list as JSON lines, apply nothing,
// write nothing and take no lock. Otherwise: a pass at start, every 60 s (a merged PR or a dead session changes no
// file), and ~2 s after a change to a `<ticket>/state.md` or the root's `settings.json`, the only files that change a
// decision. A pass that is not a dry run also runs the auto-intake watch (runner/intake.ts), at most once every 15
// minutes: one log line per planned or joined ticket and per error; and records the alarms (runner/alarms.ts) in
// .runner/alarms.json: one log line per new alarm.
import { realpathSync, watch } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listAccounts, repoAccounts } from "../lib/accounts";
import { readAlarms } from "../lib/alarms";
import { boardClientOf, boardOf, listBoards, reposOf, type Board } from "../lib/boards";
import { intakeRepo, readClientSettings, type ClientSettings } from "../lib/client-settings";
import { closeTab, findSession, listSpaces, moveSpace, openSession, openSpace, renameSpace, type Role } from "../lib/herdr";
import { intakeDeps, joinPlan, planWorkOrder } from "../lib/intake";
import { createLinear } from "../lib/linear";
import { workflowsRoot } from "../lib/paths";
import { boardToken, linearToken, sessionEnvFrom, shortcutToken } from "../lib/secrets";
import { createShortcut } from "../lib/shortcut";
import { hc, isLocal } from "../lib/sources/herdr";
import { execRun, runFor, type Run } from "../lib/sources/run";
import { readStates } from "../lib/sources/states";
import { stamp, updateState } from "../lib/state-write";
import { fiveHourUsedOf, readLimits, sessionOfTerminal, weekUsedOf } from "../lib/usage-limits";
import { listTasks } from "../lib/tasks";
import { recordAlarms } from "./alarms";
import { apply, type ApplyCtx } from "./apply";
import { boardPass, type Tracker } from "./board";
import { decide, FOLLOWS_PR, type Action, type Input, type Waiting } from "./decide";
import { failover, readTerminals, stoppedLeads } from "./failover";
import { readPriorities } from "./priorities";
import { watchIntake } from "./intake";

export type RunCtx = ApplyCtx & {
  maxParallel: (group: string) => number;
  weekUsed: (client: string) => number | null;
  groupOf?: (client: string) => string; // decide's grouping: the accounts of one board share its maxParallel
  priority?: (ticket: string) => number | null; // the ticket's priority in its tracker (runner/priorities.ts)
  stopped?: Set<string>; // Leads that take no place (runner/failover.ts stoppedLeads)
  dryRun?: boolean;
  log?: (line: string) => void; // one line per applied action and per error
};

const ROLES = new Set<string>(["planner", "lead", "chat"]);
const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0];
// The ticket an error line names: `<action or board> <ticket>: <reason>`, else none.
const ticketOf = (line: string) => /^\S+ ([A-Za-z0-9][A-Za-z0-9._-]*):/.exec(line)?.[1] ?? null;
const label = (a: Action) => `${a.type} ${a.type === "sweep_worktrees" ? a.repo : a.ticket}`;

// The live local terminals with a work-order role and a ticket. Throws when `hc ls` fails or prints no list, and when
// `hc get` fails for any live local terminal: one unread terminal could be the Lead of a ticket about to start again
// (AC17). Another machine's terminals are dropped before any `hc get`.
async function liveSessions(run: Run): Promise<Input["sessions"]> {
  const ls = JSON.parse(await run(hc(), ["ls", "--json"])) as { terminals?: { address: string; state?: string }[] } | null;
  if (!Array.isArray(ls?.terminals)) throw new Error("hc ls printed no terminal list");
  const live = ls.terminals.filter((t) => t.state === "live" && isLocal(t.address));
  const got = await Promise.all(
    live.map(async (t) => ({ address: t.address, ...(JSON.parse(await run(hc(), ["get", t.address, "--json"])) as { state?: string; labels?: Record<string, string> }) })),
  );
  return got.flatMap((t) =>
    t.state === "live" && t.labels?.ticket && ROLES.has(t.labels.role) ? [{ address: t.address, role: t.labels.role as Role, ticket: t.labels.ticket }] : [],
  );
}

export async function runOnce(ctx: RunCtx): Promise<{ actions: Action[]; waiting: Waiting[]; errors: string[] }> {
  const states = await ctx.readStates();
  let sessions: Input["sessions"];
  try {
    sessions = await liveSessions(ctx.run);
  } catch (e) {
    const error = `sessions: ${firstLine(e)}`;
    ctx.log?.(`error ${error}`);
    return { actions: [], waiting: [], errors: [error] };
  }

  // The PR state of each done work order that still has a Lead, and of each one that follows its pull request with no
  // live Lead (nobody else would see the merge); a gh failure leaves it unknown, and nothing changes.
  const leads = new Set(sessions.filter((x) => x.role === "lead").map((x) => x.ticket));
  const prs: Record<string, string> = {};
  for (const s of states) {
    const pr = s.status === "done" ? (leads.has(s.ticket) ? s.pr : null) : s.kind === "work_order" && FOLLOWS_PR.has(s.status) && !leads.has(s.ticket) ? s.prField : null;
    if (pr) prs[s.ticket] = await ctx.run("gh", ["pr", "view", pr, "--json", "state", "-q", ".state"]).then((o) => o.trim(), () => "");
  }

  const out = decide({ states, sessions, prs, clientOf: ctx.clientOf, groupOf: ctx.groupOf, maxParallel: ctx.maxParallel, weekUsed: ctx.weekUsed, priority: ctx.priority, stopped: ctx.stopped, now: ctx.now });
  if (ctx.dryRun) return { ...out, errors: [] };

  const errors: string[] = [];
  for (const a of out.actions) {
    try {
      await apply(a, ctx);
      ctx.log?.(`applied ${label(a)}`);
    } catch (e) {
      errors.push(`${label(a)}: ${firstLine(e)}`);
      ctx.log?.(`error ${errors.at(-1)}`);
    }
  }
  return { ...out, errors };
}

// The auto-intake watch runs at most once every 15 minutes: Linear asks for no tight polling.
const INTAKE_EVERY_MS = 15 * 60_000;
export const dueIntake = (last: number | null, now: number) => last === null || now - last >= INTAKE_EVERY_MS;

const alive = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

// <root>/.runner/lock holds the pid of the scheduler that runs. Null while that pid lives (this process's own too);
// the lock of a dead pid is taken over. The release removes the lock while it is still ours.
// ponytail: two schedulers that start in the same instant can both take over a dead lock; launchd starts one.
export async function acquireLock(root: string): Promise<(() => Promise<void>) | null> {
  const dir = join(root, ".runner");
  const file = join(dir, "lock");
  await mkdir(dir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, `${process.pid}\n`, { flag: "wx" });
      return async () => {
        if ((await readFile(file, "utf8").catch(() => "")).trim() === String(process.pid)) await rm(file, { force: true });
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (alive(Number((await readFile(file, "utf8").catch(() => "")).trim()))) return null;
      await rm(file, { force: true });
    }
  }
  return null;
}

// A pass that never ends holds the scheduler for ever: `busy` stays set, and every later tick returns at once. It
// happens when an await is lost, for example a request that was open while the machine went to sleep. So a pass has a
// deadline; after it the process exits, and launchd starts a new scheduler.
export const PASS_LIMIT_MS = 10 * 60_000;
export class PassStuck extends Error {}
export function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PassStuck(`no end after ${Math.round(ms / 60_000)} min`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// git (fetch, worktree add) can take longer than the 20 s of execRun.
const slow = runFor(120_000);
// The sweep script removes one worktree after another, and a large one takes about a minute: at 120 s it was killed
// after one or two, and the merged worktrees piled up. It stays under PASS_LIMIT_MS, so a long sweep ends the command,
// not the scheduler.
// ponytail: a backlog of more than about 7 large worktrees still needs more than one sweep; a detached sweep would end that.
export const SWEEP_LIMIT_MS = 8 * 60_000;
const sweep = runFor(SWEEP_LIMIT_MS);

// The scheduler's limits and post-PR skill from the boards (RF6). The accounts of a board are one group, whose
// maxParallel is the board's, and their Leads run the board's onPrOpen (none included). An account in no board keeps
// its client's rules; with no boards these are today's per-client functions, unchanged (RNF6). A board's group key has
// a `:`, which no account name has. Pure.
export function boardRules(
  boards: Board[],
  settings: ClientSettings,
): { groupOf: (client: string) => string; maxParallel: (group: string) => number; postPrSkill: (account: string, repo: string) => string | null } {
  const own = { groupOf: (client: string) => client, maxParallel: (client: string) => settings.client(client).maxParallel, postPrSkill: settings.postPrSkill };
  if (!boards.length) return own;
  const key = (b: Board) => `board:${b.id}`;
  return {
    groupOf: (client) => {
      const b = boardOf(client, boards);
      return b ? key(b) : client;
    },
    maxParallel: (group) => boards.find((b) => key(b) === group)?.maxParallel ?? own.maxParallel(group),
    postPrSkill: (account, repo) => {
      const b = boardOf(account, boards);
      return b ? b.onPrOpen : own.postPrSkill(account, repo);
    },
  };
}

async function realCtx(dryRun: boolean, log: (line: string) => void): Promise<RunCtx> {
  const [repoClient, settings, limits, boards] = await Promise.all([repoAccounts(), readClientSettings(), readLimits(), listBoards()]);
  const { groupOf, maxParallel, postPrSkill } = boardRules(boards, settings);
  const weekUsed = weekUsedOf(limits);
  // A Lead runs on its board's account with the most weekly limit left, not on the account that ran the repo most; a
  // repo no account ran yet, on the org board whose folder has it.
  const found = Object.fromEntries(await Promise.all(boards.map(async (b) => [b.id, await reposOf(b, { run: execRun })] as const)));
  const clientOf = boardClientOf(repoClient, boards, weekUsed, found, fiveHourUsedOf(limits));
  return {
    workflows: workflowsRoot(),
    now: new Date(),
    readStates,
    updateState,
    clientOf,
    postPrSkill,
    sessionEnvFrom,
    listAccounts,
    boardOf: (client) => boardOf(client, boards),
    findSession,
    listSpaces,
    openSpace,
    moveSpace,
    openSession,
    closeTab,
    run: (cmd, args) => (cmd === "bash" ? sweep : cmd === "git" ? slow : execRun)(cmd, args),
    groupOf,
    maxParallel,
    weekUsed,
    dryRun,
    log,
  };
}

async function main(args: string[]) {
  const once = args.includes("--once");
  const dryRun = args.includes("--dry-run");
  const root = workflowsRoot();
  const log = (line: string) => console.log(`${stamp(new Date())} ${line}`);

  // A dry run takes no lock: it never stands in the way of the scheduler that runs.
  const release = dryRun ? null : await acquireLock(root);
  if (!dryRun && !release) {
    log("another scheduler holds the lock");
    process.exit(1); // launchd tries again later
  }

  let lastIntake: number | null = null;
  // The error lines of the last two intake watches: a line in both is a repeated error (an alarm) until a watch is
  // without it.
  let intakeErrors: [string[], string[]] = [[], []];
  // The tickets' priorities, asked from the trackers as often as the intake watch; the last answer serves in between.
  let lastPriorities: number | null = null;
  let priority: (ticket: string) => number | null = () => null;
  const pass = async () => {
    if (dueIntake(lastPriorities, Date.now())) {
      lastPriorities = Date.now();
      priority = await readPriorities({ listBoards, listAccounts, boardToken, linearToken, shortcutToken, createLinear, createShortcut }).catch((e) => {
        log(`error priorities: ${firstLine(e)}`);
        return priority;
      });
    }
    const base = await realCtx(dryRun, log);
    // The live terminals are read once per pass: for the places (a Lead stopped on its limit), failover and the alarms.
    let termsError: string | null = null;
    const terms = await readTerminals(base.run).catch((e) => void (termsError = firstLine(e)));
    const stopped = terms ? stoppedLeads(terms, await listBoards(), await readLimits(), base.now) : undefined;
    const ctx = { ...base, priority, stopped };
    // The board first (runner/board.ts): a ticket the board closed ends its work order before this pass could start it.
    const board = await boardPass({
      workflows: root,
      now: base.now,
      dryRun,
      readStates,
      listBoards,
      listTasks: () => listTasks(),
      tracker: async (id, ticket): Promise<Tracker | null> => {
        const kind = /^sc-\d+$/i.test(ticket) ? "shortcut" : "linear";
        const token = await boardToken(id, kind);
        return token ? (kind === "linear" ? createLinear({ token }) : createShortcut({ token })) : null;
      },
      updateState,
      log: dryRun ? undefined : log,
    }).catch((e) => ({ actions: [], errors: [`board: ${firstLine(e)}`] }));
    const out = await runOnce(ctx);
    if (dryRun) {
      for (const action of board.actions) console.log(JSON.stringify({ action }));
      for (const error of board.errors) console.log(JSON.stringify({ error }));
      for (const action of out.actions) console.log(JSON.stringify({ action }));
      for (const waiting of out.waiting) console.log(JSON.stringify({ waiting }));
      for (const error of out.errors) console.log(JSON.stringify({ error }));
      return out;
    }
    // This pass's error lines, for the alarms: the sessions and the actions (runOnce's), then failover's.
    const errors = [...board.errors, ...out.errors];
    const logError = (line: string) => {
      if (line.startsWith("error ")) errors.push(line.slice("error ".length));
      log(line);
    };
    // A session stopped by its account's spend limit moves to the board's next account (runner/failover.ts).
    if (termsError) logError(`error failover: ${termsError}`);
    if (terms)
      await failover({ workflows: root, now: ctx.now, run: ctx.run, listBoards, readLimits, listAccounts, readStates, updateState, sessionOfTerminal, sessionEnvFrom, openSession, listSpaces, renameSpace, log: logError }, terms).catch((e) =>
        logError(`error failover: ${firstLine(e)}`),
      );
    if (dueIntake(lastIntake, Date.now())) {
      lastIntake = Date.now();
      const intake = await watchIntake({
        workflows: root,
        listAccounts,
        readClientSettings,
        intakeRepo,
        linearToken,
        createLinear,
        shortcutToken,
        createShortcut,
        readStates,
        planWorkOrder: (input) => planWorkOrder(input, intakeDeps()),
        joinPlan: (input, plan) => joinPlan(input, plan, intakeDeps()),
        listBoards,
        boardToken,
        weekUsed: ctx.weekUsed,
        fiveHourUsed: fiveHourUsedOf(await readLimits()),
      }).catch((e) => ({ planned: [], joined: [], errors: [firstLine(e)] }));
      for (const t of intake.planned) log(`intake planned ${t}`);
      for (const t of intake.joined) log(`intake joined ${t}`);
      for (const e of intake.errors) log(`error intake ${e}`);
      intakeErrors = [intakeErrors[1], intake.errors];
    }
    // The alarms, with the terminals failover read (none read: no alarm pass, the memory stays as it is).
    if (terms) {
      const repeated = intakeErrors[1].filter((line) => intakeErrors[0].includes(line));
      const before = new Set((await readAlarms()).map((a) => a.id));
      const alarms = await recordAlarms(
        root,
        {
          states: await readStates(),
          terminals: terms,
          limits: await readLimits(ctx.now),
          waiting: out.waiting,
          errors: [...errors, ...repeated].map((line) => ({ ticket: ticketOf(line), line })),
        },
        ctx.now,
      ).catch((e) => (log(`error alarms: ${firstLine(e)}`), []));
      for (const a of alarms) if (!before.has(a.id)) log(`alarm ${a.kind} ${a.ticket ?? "-"}`);
    }
    return out;
  };

  if (once) {
    const out = await pass().finally(() => release?.());
    process.exitCode = out.errors.length ? 1 : 0;
    return;
  }

  // One pass at a time: a trigger during a pass runs one more pass after it.
  let busy = false;
  let again = false;
  let stopping = false;
  const stop = async () => {
    await release?.();
    process.exit(0);
  };
  const tick = async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        await withDeadline(pass(), PASS_LIMIT_MS).catch(async (e) => {
          log(`error pass: ${firstLine(e)}`);
          if (!(e instanceof PassStuck)) return;
          // The stuck pass can still end later and act a second time: only a new process is safe.
          await release?.();
          process.exit(1);
        });
      } while (again && !stopping);
    } finally {
      busy = false;
      if (stopping) await stop();
    }
  };
  // A stop during a pass waits for it, so no action is left half done.
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.on(sig, () => {
      stopping = true;
      if (!busy) void stop();
    });

  // Only a state file or the settings can change a decision. Leads write many other files (evidence, logs), and this
  // process writes .runner/: waking on those would run passes back to back.
  let timer: NodeJS.Timeout | undefined;
  try {
    watch(root, { recursive: true }, (_event, name) => {
      if (name && !/^(?:[^/]+\/state\.md|settings\.json)$/.test(String(name))) return;
      clearTimeout(timer);
      timer = setTimeout(tick, 2_000);
    }).on("error", (e) => log(`error watch: ${firstLine(e)}`));
  } catch (e) {
    log(`error watch, polling only: ${firstLine(e)}`);
  }
  setInterval(tick, 60_000);
  void tick();
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((e) => {
    console.error(`${stamp(new Date())} error ${firstLine(e)}`);
    process.exit(1);
  });
