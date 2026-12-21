// JIDOKA-ENXUTO P13 · the cleanup, as scans of the repository's own files. Reads only; no DOM, no network.
// - AC27 (RF16): no CTO path is left in the dashboard, the scheduler, the skills, the agents and bin/.
// - AC30 (RNF2): the dashboard and bin/ never call a model.
// - AC32 (RNF5): no real-looking token prefix anywhere in the repository.
// - AC33 (RNF6): the raw `status:` words of a state.md are read in one module (lib/status.ts; JIDOKA-TASKS B2 adds
//   lib/task-status.ts for the six task statuses) and in the modules that implement the protocol on purpose; the
//   screens never see a raw status.
// - RNF6: the CTO code is gone, not switched off: its files, its exports and the modules nothing imports any more.
// Every allow-list entry names one file, what it may contain, and why. A new hit fails with its file and line.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SKIP = new Set(["node_modules", ".next", ".git"]);

// Every file under `dir` (repo-relative), without node_modules, .next and .git.
function files(dir: string): string[] {
  const abs = join(REPO, dir);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [dir];
  const out: string[] = [];
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const rel = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

// The text of a file, or null for a binary one (a NUL byte in its first 8 KB).
function text(rel: string): string | null {
  const buf = readFileSync(join(REPO, rel));
  return buf.subarray(0, 8192).includes(0) ? null : buf.toString("utf8");
}

type Hit = { file: string; where: string; text: string };
const show = (hits: Hit[]) => hits.map((h) => `${h.file}${h.where}: ${h.text.trim().slice(0, 160)}`);

// The lines of the files that match one of `res`.
function lineHits(paths: string[], res: RegExp[]): Hit[] {
  const out: Hit[] = [];
  for (const file of paths) {
    const t = text(file);
    if (t === null) continue;
    t.split(/\r?\n/).forEach((line, i) => {
      if (res.some((re) => re.test(line))) out.push({ file, where: `:${i + 1}`, text: line });
    });
  }
  return out;
}

// The string values (and the keys) of a JSON file, with their key path.
function jsonEntries(rel: string): { key: string; name: string; value: string | null }[] {
  const out: { key: string; name: string; value: string | null }[] = [];
  const walk = (o: unknown, path: string) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const key = path ? `${path}.${k}` : k;
      out.push({ key, name: k, value: typeof v === "string" ? v : null });
      walk(v, key);
    }
  };
  walk(JSON.parse(readFileSync(join(REPO, rel), "utf8")), "");
  return out;
}

type Allow = { file: string; line?: RegExp; key?: string; reason: string };
const allowed = (allow: Allow[], h: Hit) =>
  allow.some((a) => a.file === h.file && ((a.line && a.line.test(h.text)) || (a.key !== undefined && h.where === `#${a.key}`)));

// ---------- AC27: no CTO path ----------

const AC27_DIRS = ["dashboard/app", "dashboard/components", "dashboard/lib", "dashboard/runner", "agents", "skills", "bin"];

// The word CTO (case-sensitive, whole word, plural too), a `role=cto` label, and "cto" as a string value.
const CTO_WORD = /\bCTOs?\b/;
const CTO_ROLE = /role=cto\b/;
const CTO_VALUE = /["'`]cto["'`]/;

// The hits that stay after the cleanup, each with its reason. Nothing else may match.
const OLD_COST = "the Costs page covers the last 90 days of transcripts: a session of the old coordinator that ran before the cutover (`<command-name>/jidoka`) keeps its own cost row, role `cto`. Past data, read only; no session is started, read or sent to";
const OLD_ASKS = "an old asks file (frontmatter `type: cto`) stays in the workflows root after the cutover: state files are never migrated or deleted (RNF4), and it is not a work order";
const AC27_ALLOW: Allow[] = [
  { file: "dashboard/lib/sources/usage.ts", line: /"cto"|jidoka\|cto/, reason: OLD_COST },
  { file: "dashboard/lib/labels.ts", line: /key === "cto"/, reason: OLD_COST },
  { file: "dashboard/app/costs/page.tsx", line: /new Set\(\["lead", "cto", "other"\]\)/, reason: OLD_COST },
  { file: "dashboard/lib/i18n/en.json", key: "agents.cto", reason: OLD_COST },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "agents.cto", reason: OLD_COST },
  { file: "dashboard/lib/work-orders.ts", line: /\.type !== "cto"/, reason: OLD_ASKS },
  { file: "dashboard/lib/work-order-actions.ts", line: /\.type !== "cto"/, reason: OLD_ASKS },
];

function ac27Hits(): Hit[] {
  const all = AC27_DIRS.flatMap(files);
  const hits = lineHits(
    all.filter((f) => !f.endsWith(".json")),
    [CTO_WORD, CTO_ROLE, CTO_VALUE],
  );
  for (const f of all.filter((f) => f.endsWith(".json")))
    for (const e of jsonEntries(f))
      if (e.name === "cto" || (e.value !== null && (CTO_WORD.test(e.value) || CTO_ROLE.test(e.value))))
        hits.push({ file: f, where: `#${e.key}`, text: e.value ?? "" });
  return hits;
}

describe("AC27: no CTO path in the dashboard, the scheduler, the skills, the agents and bin/", () => {
  it("AC27: no word CTO, no role=cto and no \"cto\" value outside the allow-list", () => {
    expect(show(ac27Hits().filter((h) => !allowed(AC27_ALLOW, h)))).toEqual([]);
  });

  it("AC27: every allow-list entry has a reason and still matches something (no stale entry)", () => {
    const hits = ac27Hits();
    for (const a of AC27_ALLOW) {
      expect(a.reason.length, a.file).toBeGreaterThan(20);
      expect(
        hits.some((h) => allowed([a], h)),
        `${a.file} ${a.line ?? a.key}`,
      ).toBe(true);
    }
  });

  it("AC27: no skill or agent sends to another session (hc send, READY <, DONE <, PR_OPEN <, PLAN_READY, DESIGN_READY)", () => {
    const sends = [/\bhc send\b/, /\bREADY </, /\bDONE </, /\bPR_OPEN </, /\bPLAN_READY\b/, /\bDESIGN_READY\b/];
    expect(show(lineHits([...files("skills"), ...files("agents")], sends))).toEqual([]);
  });

  // A new skill named jidoka (it reads and operates the line through the `pnpm jidoka` CLI) may exist: it must not be
  // the old coordinator skill, which carried the worktree sweep and opened and drove Lead sessions.
  it("AC27: the CTO skill and the Herdr board mod are gone", () => {
    expect(existsSync(join(REPO, "skills/jidoka/worktree-sweep.sh"))).toBe(false);
    const skill = join(REPO, "skills/jidoka/SKILL.md");
    if (existsSync(skill)) {
      const text = readFileSync(skill, "utf8");
      expect(text).not.toMatch(CTO_WORD);
      expect(text).not.toMatch(/\bhc send\b|worktree-sweep/);
      expect(text).toMatch(/pnpm jidoka/);
    }
    expect(existsSync(join(REPO, "herdr"))).toBe(false);
  });
});

// ---------- AC30: no model call ----------

describe("AC30: the dashboard and bin/ never call a model", () => {
  it("AC30: no Anthropic SDK, no api.anthropic.com, no `claude -p` or `--print`", () => {
    // Built from parts, so this file does not match itself.
    const sdk = new RegExp(["@anthropic", "-ai/"].join(""));
    const api = new RegExp(["api", "anthropic", "com"].join("\\."));
    const print = new RegExp(["\\bclaude\\s+(-p|--", "print)\\b"].join(""));
    const flag = new RegExp(["[\"'`]--", "print[\"'`]"].join(""));
    const self = relative(REPO, fileURLToPath(import.meta.url));
    const paths = [...files("dashboard"), ...files("bin")].filter((f) => f !== self);
    expect(show(lineHits(paths, [sdk, api, print, flag]))).toEqual([]);
  });
});

// ---------- AC32: no real-looking token ----------

describe("AC32: no real-looking token prefix in the repository", () => {
  it("AC32: no Linear, Anthropic, GitHub or Slack token prefix in any file (node_modules, .next and .git aside)", () => {
    // Built from parts, so this file does not match itself.
    const prefixes = [["lin", "_api_"], ["sk", "-ant-"], ["ghp", "_"], ["xoxb", "-"]].map((p) => p.join(""));
    const re = new RegExp(prefixes.map((p) => p.replace(/[-_]/g, (c) => `\\${c}`)).join("|"));
    expect(show(lineHits(files("."), [re]))).toEqual([]);
  });
});

// ---------- AC33: one translation of the raw status ----------

// The raw `status:` values of a state.md (the table of status.test.ts) that are not also one of the seven screen
// statuses. Left out on purpose: todo, planning, running, pr_open, blocked and done (screen statuses too, see
// STATUSES; JIDOKA-FLUXO F1 made `planning` one), the empty value, `idle` (also the terminal status of hc, which the
// chats show) and `new` (an everyday word in code).
const RAW_ONLY = new Set([
  "queued",
  "designing",
  "design_ready",
  "plan_ready",
  "waiting_approval",
  "approved",
  "ready",
  "on_hold",
  "testing",
  "implementing",
  "verifying",
  "publishing",
  "promoting",
  "monitoring",
  "failed",
  "cancelled",
  "closed",
]);

// The places of a .ts/.tsx file that hold a raw status as code, comments aside: a string that is exactly the word, a
// name or key that is exactly the word, or the word in a regular expression.
function rawCodeHits(rel: string): Hit[] {
  const src = readFileSync(join(REPO, rel), "utf8");
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Hit[] = [];
  const add = (n: ts.Node, word: string) => out.push({ file: rel, where: `:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, text: word });
  const visit = (n: ts.Node) => {
    if ((ts.isStringLiteralLike(n) || ts.isIdentifier(n)) && RAW_ONLY.has(n.text)) add(n, n.text);
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral)
      for (const w of RAW_ONLY) if (new RegExp(`\\b${w}\\b`).test(n.getText(sf))) add(n, n.getText(sf));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// The keys of a JSON file that are exactly a raw status.
const rawJsonHits = (rel: string): Hit[] =>
  jsonEntries(rel)
    .filter((e) => RAW_ONLY.has(e.name))
    .map((e) => ({ file: rel, where: `#${e.key}`, text: e.name }));

const rawHits = (dirs: string[]) =>
  dirs
    .flatMap(files)
    .flatMap((f) => (/\.tsx?$/.test(f) ? rawCodeHits(f) : f.endsWith(".json") ? rawJsonHits(f) : []));

// The modules that read raw statuses on purpose, each with its reason.
const AC33_ALLOW: Allow[] = [
  { file: "dashboard/lib/status.ts", line: /./, reason: "the one translation: statusOf() maps every raw value to one of the seven statuses" },
  // JIDOKA-TASKS B2: the six task statuses, next to the seven above until the old pages go.
  {
    file: "dashboard/lib/task-status.ts",
    line: /./,
    reason: "the one task translation: taskStatusOf() maps every raw value and the tracker's state type to one of the six task statuses (or hides a cancelled task)",
  },
  {
    file: "dashboard/lib/work-orders.ts",
    line: /./,
    reason: "the protocol gates of a work order: what the user may do now (approve in waiting_approval, stop in the planning veto window, resume on_hold, pause ready), and who answers an ask (Planner while planning)",
  },
  { file: "dashboard/lib/work-order-actions.ts", line: /./, reason: "writes the protocol's raw status of a parent: on_hold when paused, ready or running when resumed" },
  { file: "dashboard/lib/intake.ts", line: /./, reason: "writes the first state.md of a work order (status planning) and marks a Planner that could not open (failed)" },
  { file: "dashboard/runner/decide.ts", line: /./, reason: "the scheduler implements the protocol: it starts ready work orders and holds the others by their raw status" },
  // PLANO-SEM-PAI P1: `approved` and `closed` are the plan record's time fields, not statuses.
  { file: "dashboard/lib/sources/states.ts", line: /^(approved|closed)$/, reason: "the plan record's time fields `approved` and `closed` (kind: plan), parsed as times; not a work-order status" },
  { file: "dashboard/lib/plan-match.ts", line: /^closed$/, reason: "findPlan skips a plan record whose `closed` time is set (D3); a field of the plan record, not a work-order status" },
  // PLANO-SEM-PAI P5: the one-time plans migration reads and rewrites the old raw statuses (rules M1-M8).
  { file: "dashboard/lib/plan-migrate.ts", line: /./, reason: "the plans migration: a parent done or cancelled is closed, an on_hold work order becomes ready and paused" },
  { file: "dashboard/runner/migrate-plans.ts", line: /^closed$/, reason: "prints the migration report's count of closed plan records; a field of the report, not a status" },
  { file: "dashboard/runner/apply.ts", line: /./, reason: "the scheduler writes the raw status back (ready after a failed start) and skips a work order that left ready" },
  // Board lifecycle: the stage of a work order is read from its raw status; the board step closes a work order.
  { file: "dashboard/lib/stage.ts", line: /./, reason: "the one stage translation: stageOf() maps every raw value to the jidoka stage, end and marks of a work order" },
  { file: "dashboard/runner/board.ts", line: /^cancelled$/, reason: "the board step writes the raw status cancelled when the board closed the ticket or gave it to another person" },
  { file: "dashboard/runner/board.ts", line: /^failed$/, reason: "the boards whose tracker failed to answer in this pass (a local set), not a work-order status" },
  { file: "dashboard/lib/overview.ts", line: /^(queued|closed)$/, reason: "counts work orders by their jidoka marks and end (lib/stage.ts: the mark queued, the end closed), never by a raw status" },
  { file: "dashboard/runner/jidoka.ts", line: /^(queued|cancelled|ready)$/, reason: "the CLI prints the jidoka mark queued, and writes the raw status as the dashboard's buttons do: cancelled for close, ready for requeue" },
  { file: "dashboard/lib/i18n/en.json", key: "stage.closed", reason: "a mark or an end of the jidoka vocabulary (lib/stage.ts: the mark queued, the end closed), not a raw status value" },
  { file: "dashboard/lib/i18n/en.json", key: "mark.queued", reason: "a mark or an end of the jidoka vocabulary (lib/stage.ts: the mark queued, the end closed), not a raw status value" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "stage.closed", reason: "a mark or an end of the jidoka vocabulary (lib/stage.ts: the mark queued, the end closed), not a raw status value" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "mark.queued", reason: "a mark or an end of the jidoka vocabulary (lib/stage.ts: the mark queued, the end closed), not a raw status value" },
  // Not a status: the same word in another sense.
  { file: "dashboard/lib/herdr.ts", line: /^\/Command failed:/, reason: "the error text of a failed `hc run` (the regex strips the command line from it), not a status" },
  { file: "dashboard/lib/plan-many.ts", line: /./, reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/en.json", key: "notifications.many.failed", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/en.json", key: "notifications.many.row.queued", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/en.json", key: "notifications.many.row.failed", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "notifications.many.failed", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "notifications.many.row.queued", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "notifications.many.row.failed", reason: "a step of the Notificações batch plan (a row that failed, a row waiting its turn), not a work-order status" },
  { file: "dashboard/lib/i18n/en.json", key: "tasks.status.queued", reason: "the label of the task status queued (a ready work order waits in the queue), named by taskStatusOf()" },
  { file: "dashboard/lib/i18n/pt-BR.json", key: "tasks.status.queued", reason: "the label of the task status queued (a ready work order waits in the queue), named by taskStatusOf()" },
];

describe("AC33: the raw status words live in lib/status.ts and the protocol modules only", () => {
  it("AC33: app/ and components/ hold no raw status word: the screens call statusOf()", () => {
    // The batch plan's own step words (failed, queued), read from lib/plan-many.ts: not a work-order status.
    const ui: Allow[] = [
      { file: "dashboard/components/plan-many.tsx", line: /./, reason: "the batch plan's step words, not a status" },
      { file: "dashboard/components/task-bits.tsx", line: /^queued$/, reason: "the task status queued of taskStatusOf(): its color and icon, not a raw state value" },
    ];
    expect(show(rawHits(["dashboard/app", "dashboard/components"]).filter((h) => !allowed(ui, h)))).toEqual([]);
  });

  it("AC33: in lib/ and runner/, raw status words only in the listed modules", () => {
    const hits = rawHits(["dashboard/lib", "dashboard/runner"]).filter((h) => !allowed(AC33_ALLOW, h));
    expect(show(hits)).toEqual([]);
  });

  it("AC33: every listed module exists, has a reason, and still holds a raw word (no stale entry)", () => {
    const hits = rawHits(["dashboard/lib", "dashboard/runner"]);
    for (const a of AC33_ALLOW) {
      expect(existsSync(join(REPO, a.file)), a.file).toBe(true);
      expect(a.reason.length, a.file).toBeGreaterThan(20);
      expect(
        hits.some((h) => allowed([a], h)),
        `${a.file} ${a.line ?? a.key}`,
      ).toBe(true);
    }
  });
});

// ---------- RNF6: the CTO code is gone, not switched off ----------

describe("RNF6: the old pages and the CTO modules are deleted", () => {
  const GONE = [
    "dashboard/app/overview",
    "dashboard/app/prs",
    "dashboard/app/plans",
    "dashboard/lib/data.ts",
    "dashboard/lib/reply.ts",
    "dashboard/lib/conversation.ts",
    "dashboard/lib/settings.ts",
    "dashboard/components/ask-panel.tsx",
    "dashboard/components/ask-sheet.tsx",
  ];
  for (const path of GONE)
    it(`RNF6: ${path} does not exist`, () => {
      expect(existsSync(join(REPO, path))).toBe(false);
    });

  it("RNF6: lib/sources/herdr.ts keeps hc, runCommand, isLocal and setRunner, and nothing of the CTO", async () => {
    const herdr = (await import("../lib/sources/herdr")) as Record<string, unknown>;
    for (const name of ["hc", "runCommand", "isLocal", "setRunner"]) expect(typeof herdr[name], name).toBe("function");
    for (const name of ["listCtos", "listTerminals", "readScreen", "sendText", "findTerminal"]) expect(herdr[name], name).toBeUndefined();
    expect(readFileSync(join(REPO, "dashboard/lib/sources/herdr.ts"), "utf8")).not.toMatch(/\btype Cto\b/);
  });
});

// Every .ts/.tsx module of lib/ and components/ is reached from a page, a layout, the server actions or the scheduler.
// A module that only the removed pages used is removed with them.
describe("RNF6: no module is left that nothing imports", () => {
  const DASH = join(REPO, "dashboard");
  const SOURCES = ["app", "components", "lib", "runner"].flatMap((d) => files(`dashboard/${d}`)).filter((f) => /\.tsx?$/.test(f));
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? join(DASH, spec.slice(2)) : spec.startsWith(".") ? join(REPO, dirname(from), spec) : null;
    if (!base) return null;
    for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      const abs = base + ext;
      if (existsSync(abs) && statSync(abs).isFile()) return relative(REPO, abs);
    }
    return null;
  };
  const importsOf = (rel: string) =>
    [...readFileSync(join(REPO, rel), "utf8").matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)]
      .map((m) => resolve(rel, m[1]))
      .filter((r): r is string => r !== null);

  it("RNF6: every module of lib/ and components/ is reached from app/ or runner/", () => {
    // Entry points: every file of app/ (pages, layouts, not-found, the server actions) and of runner/.
    const seen = new Set(SOURCES.filter((f) => f.startsWith("dashboard/app/") || f.startsWith("dashboard/runner/")));
    const todo = [...seen];
    while (todo.length)
      for (const dep of importsOf(todo.pop()!))
        if (!seen.has(dep)) {
          seen.add(dep);
          todo.push(dep);
        }
    const orphans = SOURCES.filter((f) => !seen.has(f));
    expect(orphans).toEqual([]);
  });
});
