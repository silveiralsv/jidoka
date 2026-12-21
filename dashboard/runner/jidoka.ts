// `pnpm jidoka`: the line from a terminal, for a person or a model (skills/jidoka). It reads what the dashboard reads
// (lib/tasks.ts: each tracker at most once a minute) and writes what the dashboard's buttons write. It never calls a
// model, never approves a plan and never answers an ask.
//
//   pnpm --silent jidoka status [--board <id>] [--needs] [--all] [--json]
//   pnpm --silent jidoka show <ticket>
//   pnpm --silent jidoka pause|resume|close|requeue <ticket>...
//   pnpm --silent jidoka plan <ticket>
import { join } from "node:path";
import { readAlarms } from "../lib/alarms";
import { listBoards } from "../lib/boards";
import { summarize } from "../lib/overview";
import { workflowsRoot } from "../lib/paths";
import { planTask } from "../lib/plan-task";
import { readStates } from "../lib/sources/states";
import { stageOf } from "../lib/stage";
import { updateState } from "../lib/state-write";
import { getTask, listTasks, type Task } from "../lib/tasks";
import { pauseTickets, resumeTickets } from "../lib/work-order-actions";

// This process runs on the machine as its owner: the same identity as a local request to the dashboard.
const LOCAL = { host: "localhost" };
const key = (id: string) => id.toUpperCase();

function ago(d: Date | null, now: number) {
  if (!d) return "-";
  const min = Math.max(0, Math.round((now - d.getTime()) / 60_000));
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}
const stageText = (t: Task) => t.jidoka?.end ?? t.jidoka?.stage ?? "-";
const pad = (rows: string[][]) => {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join("  ").trimEnd());
};

async function status(args: string[]) {
  const board = args.includes("--board") ? args[args.indexOf("--board") + 1] : undefined;
  const [{ tasks, errors, syncedAt }, boards, alarms] = await Promise.all([listTasks({}, { board }), listBoards(), readAlarms()]);
  const shown = boards.filter((b) => !board || b.id === board);
  const rows = tasks.filter((t) => (args.includes("--all") ? true : t.jidoka != null && t.jidoka.end === null && (t.jidoka.stage !== null || t.jidoka.marks.length > 0))).filter((t) => !args.includes("--needs") || t.need !== null);
  const summary = summarize(tasks, shown);
  if (args.includes("--json")) {
    const json = {
      syncedAt,
      boards: summary.map(({ id, name, places, inQueue }) => ({ id, name, places, queued: inQueue })),
      tasks: rows.map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        board: t.board,
        column: t.column?.name ?? null,
        columnType: t.column?.type ?? null,
        stage: t.jidoka?.stage ?? null,
        end: t.jidoka?.end ?? null,
        marks: t.jidoka?.marks ?? [],
        need: t.need,
        waits: t.waits,
        pr: t.second.kind === "work_order" ? (t.second.pr?.url ?? null) : null,
        workOrder: t.workOrder,
        updatedAt: t.updatedAt,
      })),
      alarms: alarms.map(({ kind, ticket, since, seen }) => ({ kind, ticket, since, seen })),
      errors,
    };
    return void console.log(JSON.stringify(json, null, 2));
  }
  const now = Date.now();
  for (const b of summary) {
    console.log(`${b.name} · ${b.places.used}/${b.places.max} places · ${b.inQueue} queued`);
    const mine = rows.filter((t) => t.board === b.id);
    if (!mine.length) console.log("  (nothing)");
    else
      for (const line of pad([["COLUMN", "TICKET", "STAGE", "MARKS", "AGE", "TITLE"], ...mine.map((t) => [t.column?.name ?? "-", t.id, stageText(t), t.jidoka?.marks.join(",") || "-", ago(t.updatedAt, now), t.title.slice(0, 60)])]))
        console.log(`  ${line}`);
    console.log("");
  }
  const loose = rows.filter((t) => !shown.some((b) => b.id === t.board));
  if (loose.length && !board) {
    console.log("no board");
    for (const line of pad(loose.map((t) => [t.id, stageText(t), t.jidoka?.marks.join(",") || "-", ago(t.updatedAt, now), t.title.slice(0, 60)]))) console.log(`  ${line}`);
    console.log("");
  }
  console.log(alarms.length ? `alarms: ${alarms.map((a) => `${a.kind} ${a.ticket ?? "-"} (${ago(a.since, now)})`).join("; ")}` : "alarms: none");
  if (errors.length) console.log(`trackers that did not answer: ${errors.map((e) => `${e.source} (${e.kind})`).join(", ")}`);
}

async function show(id: string) {
  const found = await getTask(id);
  if (!found) return fail(`no ticket ${id}`);
  const { task: t, detail } = found;
  const state = t.workOrder ? (await readStates()).find((s) => s.folder === t.workOrder) : undefined;
  const lines = [
    `${t.id} · ${t.title}`,
    `board: ${t.board ?? "-"} · column: ${t.column?.name ?? "-"}${t.url ? ` · ${t.url}` : ""}`,
    `jidoka: ${t.jidoka ? `${stageText(t)}${t.jidoka.marks.length ? ` · ${t.jidoka.marks.join(", ")}` : ""}` : "no work order"}${state ? ` · status: ${state.status}` : ""}`,
    ...(t.need ? [`needs you: ${t.need.reason}`] : []),
    ...(t.waits ? [`waits: ${t.waits.reason}${"ids" in t.waits ? ` ${t.waits.ids.join(", ")}` : ""}`] : []),
    ...(state?.pr ? [`pr: ${state.pr}`] : []),
    ...(state?.boardMoved?.length ? [`board moved by jidoka: ${state.boardMoved.join(", ")}`] : []),
    ...(detail?.asks.length ? ["open asks:", ...detail.asks.map((a) => `  ${a.id} · ${a.text}`)] : []),
    ...(state?.log.length ? ["log:", ...state.log.slice(-10).map((l) => `  ${l.at ? l.at.toISOString() : "-"} ${l.text}`)] : []),
    ...(t.workOrder ? [`state file: ${join(workflowsRoot(), t.workOrder, "state.md")}`] : []),
  ];
  console.log(lines.join("\n"));
}

// The work order folders of the tickets, as the task list has them; a ticket with none is reported.
async function folders(ids: string[]) {
  const { tasks } = await listTasks();
  return ids.map((id) => ({ id, folder: tasks.find((t) => key(t.id) === key(id) || (t.workOrder !== null && key(t.workOrder) === key(id)))?.workOrder ?? null }));
}

async function each(ids: string[], act: (input: { ids: string[]; headers: Record<string, string> }) => ReturnType<typeof pauseTickets>) {
  const found = await folders(ids);
  const result = await act({ ids: found.flatMap((f) => f.folder ?? []), headers: LOCAL });
  if ("error" in result) return fail(result.error);
  for (const f of found) console.log(`${f.id}: ${!f.folder ? "no work order" : result.done.includes(f.folder) ? "ok" : (result.skipped.find((s) => s.id === f.folder)?.reason ?? "skipped")}`);
}

async function close(ids: string[]) {
  const states = await readStates();
  for (const f of await folders(ids)) {
    const s = f.folder ? states.find((x) => x.folder === f.folder) : undefined;
    if (!s) console.log(`${f.id}: no work order`);
    else if (stageOf(s.status).end) console.log(`${f.id}: already ended (${s.status})`);
    else {
      await updateState(join(workflowsRoot(), s.folder, "state.md"), { fields: { status: "cancelled" }, log: "cancelled: closed by the user (cli)" }, new Date());
      console.log(`${f.id}: ok`);
    }
  }
}

// An ended work order goes back to the queue, when its ticket is open on the board: the board always wins, so a ticket
// in a done column is reopened on the board first. It is a new round of work: `pr:` and `board_moved:` start empty, so
// the next pull request is the one the scheduler follows and the board moves again.
async function requeue(ids: string[]) {
  const [{ tasks }, states] = await Promise.all([listTasks(), readStates()]);
  for (const id of ids) {
    const t = tasks.find((x) => key(x.id) === key(id) || (x.workOrder !== null && key(x.workOrder) === key(id)));
    const s = t?.workOrder ? states.find((x) => x.folder === t.workOrder) : undefined;
    if (!t || !s) console.log(`${id}: no work order (a ticket done for more than 14 days is not listed)`);
    else if (!stageOf(s.status).end) console.log(`${id}: not ended (${s.status})`);
    else if (t.status === "done") console.log(`${id}: the board has it in ${t.column?.name ?? "a done column"}: reopen the ticket on the board first`);
    else {
      await updateState(join(workflowsRoot(), s.folder, "state.md"), { fields: { status: "ready", paused: "none", pause_sent: "none", pr: "none", board_moved: "none" }, log: `ready: requeued by the user (cli)${s.pr ? `; the earlier pull request was ${s.pr}` : ""}` }, new Date());
      console.log(`${id}: ok`);
    }
  }
}

function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}

// `pnpm jidoka status | head` closes the pipe early: that is the end of the output, not an error.
process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" ? 0 : 1));

const [command, ...args] = process.argv.slice(2);
const ids = args.filter((a) => !a.startsWith("--"));
if (command === "status") await status(args);
else if (command === "show" && ids.length === 1) await show(ids[0]);
else if (command === "pause" && ids.length) await each(ids, pauseTickets);
else if (command === "resume" && ids.length) await each(ids, resumeTickets);
else if (command === "close" && ids.length) await close(ids);
else if (command === "requeue" && ids.length) await requeue(ids);
else if (command === "plan" && ids.length === 1) console.log(JSON.stringify(await planTask({ id: ids[0], headers: LOCAL })));
else fail("usage: pnpm --silent jidoka status [--board <id>] [--needs] [--all] [--json] | show <ticket> | pause|resume|close|requeue <ticket>... | plan <ticket>");
