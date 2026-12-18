// The plans migration (PLANO-SEM-PAI, rules M1-M8): the old work orders become plan records and tickets with `plan:`
// and `paused:`. A parent work order (`shape: parent`) becomes a `kind: plan` record (M1, M2); a child gets `plan:
// <parent>` (M3), is paused when it is ready and its parent is on_hold (M4), and gets the parent's `stack: true` (M5); a
// single gets `plan: none` (M6); an on_hold work order becomes ready and paused at its `updated` (M7). A file already in
// the new format does not change, but for stray `shape`/`parent` lines a live Lead wrote back (M8). Files with no
// `kind`, or a kind other than work_order, never change. A work order with neither `shape` nor `plan` has no rule.
// Only frontmatter lines change and Log lines are added at the end of the file (the Log is its last section): every
// other byte stays, CRLF and a missing trailing newline included. `updated:` never changes.
import { stamp } from "./state-write";

export type PlanFile = { folder: string; text: string };
export type PlanMigrationReport = {
  plans: number; // plan records made
  closed: number; // of them, closed (M2)
  withPlan: number; // tickets given a plan other than `none`
  paused: number; // tickets paused (M4 or M7), each once
  cleaned: number; // work orders in the new format that only lost stray `shape`/`parent` lines
  unchanged: number; // files not in `changes`
  notes: string[]; // one per odd case
};

// The fields a parent work order loses when it becomes a plan record (M1).
const WORK_ORDER_ONLY = new Set(["status", "shape", "parent", "depends_on", "score", "type", "space", "worktree", "planner", "lead", "pr", "stack"]);

type Doc = { lines: string[]; cr: string; end: number; fields: Map<string, string> };

const bare = (line: string) => line.replace(/\r$/, "");
const keyOf = (line: string) => /^([\w-]+):/.exec(bare(line))?.[1];

// The text split in lines (each keeps its `\r`), the closing `---` line and the frontmatter fields (the last value of
// a key wins). Null with no frontmatter.
function parse(text: string): Doc | null {
  const lines = text.split("\n");
  if (bare(lines[0]).trim() !== "---") return null;
  const end = lines.findIndex((l, i) => i > 0 && bare(l).trim() === "---");
  if (end < 0) return null;
  const fields = new Map<string, string>();
  for (const l of lines.slice(1, end)) {
    const m = /^([\w-]+):(.*)$/.exec(bare(l));
    if (m) fields.set(m[1], m[2].trim());
  }
  return { lines, cr: lines[0].endsWith("\r") ? "\r" : "", end, fields };
}

// The text with each frontmatter line replaced by `change(key)` (null keeps the line as it is), `extra` lines added at
// the end of the frontmatter, and the Log lines appended at the end of the file.
function rewrite(doc: Doc, now: string, change: (key: string | undefined) => string[] | null, extra: string[] = [], log: string[] = []): string {
  const add = (l: string) => l + doc.cr;
  const fm = doc.lines.slice(1, doc.end).flatMap((l) => change(keyOf(l))?.map(add) ?? [l]);
  let text = [doc.lines[0], ...fm, ...extra.map(add), ...doc.lines.slice(doc.end)].join("\n");
  const eol = `${doc.cr}\n`;
  for (const l of log) text = text.endsWith("\n") ? `${text}- ${now} ${l}${eol}` : `${text}${eol}- ${now} ${l}`;
  return text;
}

// The stamp of the first Log line that says "approved", in any case.
function approvedAt(doc: Doc): string | undefined {
  const start = doc.lines.findIndex((l, i) => i > doc.end && bare(l).trim() === "## Log");
  if (start < 0) return undefined;
  for (const l of doc.lines.slice(start + 1)) {
    if (bare(l).startsWith("## ")) break;
    const m = /^- (\S+) (.*)$/.exec(bare(l));
    if (m && /approved/i.test(m[2])) return m[1];
  }
  return undefined;
}

// The changes (work orders first, then plan records: a run that stops half way leaves the parents in the old format,
// so a second run still knows them) and the report. Pure.
export function migratePlans(files: PlanFile[], now: Date): { changes: PlanFile[]; report: PlanMigrationReport } {
  const t = stamp(now);
  const docs = new Map(files.map((f) => [f.folder, parse(f.text)]));
  const report: PlanMigrationReport = { plans: 0, closed: 0, withPlan: 0, paused: 0, cleaned: 0, unchanged: 0, notes: [] };
  const orders: PlanFile[] = [];
  const plans: PlanFile[] = [];

  for (const { folder } of files) {
    const doc = docs.get(folder);
    if (!doc || doc.fields.get("kind") !== "work_order") continue;
    const field = (k: string) => doc.fields.get(k);
    const shape = field("shape");

    if (shape === "parent") {
      // M1, M2
      const status = field("status") ?? "none";
      const closed = status === "done" || status === "cancelled" ? (field("updated") ?? t) : "none";
      const text = rewrite(
        doc,
        t,
        (k) => (k === "kind" ? ["kind: plan"] : k && WORK_ORDER_ONLY.has(k) ? [] : null),
        [`approved: ${approvedAt(doc) ?? field("updated") ?? t}`, `closed: ${closed}`],
        [`migrated: plan record (was a parent work order, status ${status})`],
      );
      plans.push({ folder, text });
      report.plans++;
      if (closed !== "none") report.closed++;
      continue;
    }

    if (doc.fields.has("plan")) {
      // M8: already in the new format; only stray lines go.
      if (shape === undefined && !doc.fields.has("parent")) continue;
      orders.push({ folder, text: rewrite(doc, t, (k) => (k === "shape" || k === "parent" ? [] : null)) });
      report.cleaned++;
      continue;
    }
    if (shape === undefined) continue; // neither shape nor plan: no rule

    // M3, M6: the plan is the parent folder when it is (or was) a plan.
    const parentId = shape === "child" ? (field("parent") ?? "none") : "none";
    const parentDoc = parentId === "none" ? null : docs.get(parentId);
    const oldParent = parentDoc?.fields.get("kind") === "work_order" && parentDoc.fields.get("shape") === "parent";
    const isPlan = oldParent || parentDoc?.fields.get("kind") === "plan";
    const plan = isPlan ? parentId : "none";
    const log: string[] = [];
    if (parentId !== "none" && !isPlan) {
      report.notes.push(`${folder}: parent ${parentId} is not a plan; plan: none`);
      log.push(`migrated: parent ${parentId} is not a plan`);
    }

    // M7, then M4.
    let paused = "none";
    const onHold = field("status") === "on_hold";
    if (onHold) {
      paused = field("updated") ?? t;
      log.push("paused: was on_hold");
    } else if (field("status") === "ready" && oldParent && parentDoc.fields.get("status") === "on_hold") {
      paused = t;
      log.push("paused: project pause moved to the ticket");
    }

    // M5
    const stack = oldParent && parentDoc.fields.get("stack") === "true";
    const text = rewrite(
      doc,
      t,
      (k) => {
        if (k === "shape") return [`plan: ${plan}`, `paused: ${paused}`, ...(stack && !doc.fields.has("stack") ? ["stack: true"] : [])];
        if (k === "parent" || k === "paused") return [];
        if (k === "status" && onHold) return ["status: ready"];
        if (k === "stack" && stack) return ["stack: true"];
        return null;
      },
      [],
      log,
    );
    orders.push({ folder, text });
    if (plan !== "none") report.withPlan++;
    if (paused !== "none") report.paused++;
  }

  const changes = [...orders, ...plans];
  report.unchanged = files.length - changes.length;
  return { changes, report };
}
