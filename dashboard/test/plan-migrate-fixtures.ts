// Fixtures for lib/plan-migrate.ts and runner/migrate-plans.ts (PLANO-SEM-PAI P5): state.md texts in the old format, as
// found on a machine before the plans migration, with fictional names (acme, ACM-..., P-...).

// A state file: the frontmatter fields in the given order, the usual sections, and the Log lines (without "- ").
export function stateFile(fields: [string, string][], log: string[], extra = ""): string {
  return `---
${fields.map(([k, v]) => `${k}: ${v}`).join("\n")}
---

## Score

## Needs you

## Answered

## Decisions
${extra}
## Log

${log.map((l) => `- ${l}`).join("\n")}
`;
}

const common = (ticket: string, title: string) =>
  [
    ["ticket", ticket],
    ["title", `"${title}"`],
    ["url", `https://linear.app/acme/issue/${ticket.toLowerCase()}`],
    ["kind", "work_order"],
  ] as [string, string][];

// A parent work order (a project with an approved plan).
export function parent(ticket: string, status: string, opts: { updated?: string | null; stack?: boolean; log?: string[]; extra?: string } = {}): string {
  const updated = opts.updated === undefined ? "2026-12-10T09:00:00-0300" : opts.updated;
  return stateFile(
    [
      ["ticket", ticket],
      ["title", `"Project ${ticket}"`],
      ["url", `https://linear.app/acme/project/${ticket.toLowerCase()}`],
      ["kind", "work_order"],
      ["shape", "parent"],
      ["parent", "none"],
      ["depends_on", "none"],
      ["score", "none"],
      ["type", "plan-only"],
      ["space", `acme ${ticket}`],
      ["repo", "/Users/dev/www/app-alfa"],
      ["worktree", "none"],
      ["planner", "none"],
      ["lead", "none"],
      ["client", "acme"],
      ["pr", "none"],
      ...(opts.stack ? ([["stack", "true"]] as [string, string][]) : []),
      ["status", status],
      ...(updated === null ? [] : ([["updated", updated]] as [string, string][])),
    ],
    opts.log ?? [
      "2026-12-01T10:00:00-0300 planning: plan requested (dashboard)",
      "2026-12-02T11:00:00-0300 converted to v2 by the CTO (parent work order, plan approved)",
      '2026-12-03T12:00:00-0300 APPROVED by Alex: "go: ship it"',
      "2026-12-10T09:00:00-0300 paused by the user (dashboard)",
    ],
    opts.extra,
  );
}

// A child work order of `parentTicket`.
export function child(ticket: string, parentTicket: string, status: string, opts: { updated?: string | null; dependsOn?: string } = {}): string {
  const updated = opts.updated === undefined ? "2026-12-11T08:30:00-0300" : opts.updated;
  return stateFile(
    [
      ...common(ticket, `Export step ${ticket}: CSV`),
      ["shape", "child"],
      ["parent", parentTicket],
      ["depends_on", opts.dependsOn ?? "none"],
      ["score", "8"],
      ["type", "feature"],
      ["repo", "/Users/dev/www/app-alfa"],
      ["worktree", status === "ready" || status === "done" ? "none" : `/Users/dev/www/app-alfa-${ticket.toLowerCase()}`],
      ["planner", "none"],
      ["lead", status === "implementing" || status === "testing" ? `lead-${ticket.toLowerCase()}` : "none"],
      ["client", "acme"],
      ["pr", status === "done" ? "https://github.com/example-org/app-alfa/pull/7" : "none"],
      ["status", status],
      ...(updated === null ? [] : ([["updated", updated]] as [string, string][])),
    ],
    [`2026-12-05T10:00:00-0300 ready: a ticket of the plan ${parentTicket}`],
  );
}

// A single work order (no project).
export function single(ticket: string, status: string, opts: { updated?: string | null } = {}): string {
  const updated = opts.updated === undefined ? "2026-12-12T14:00:00-0300" : opts.updated;
  return stateFile(
    [
      ...common(ticket, `Fix the "export" button: wrong header`),
      ["shape", "single"],
      ["parent", "none"],
      ["depends_on", "none"],
      ["score", "9"],
      ["type", "feature"],
      ["repo", "/Users/dev/www/app-beta"],
      ["worktree", "none"],
      ["planner", "none"],
      ["lead", "none"],
      ["client", "acme"],
      ["pr", "none"],
      ["status", status],
      ...(updated === null ? [] : ([["updated", updated]] as [string, string][])),
    ],
    ["2026-12-06T10:00:00-0300 planning: plan requested (dashboard)", "2026-12-06T11:00:00-0300 approved by the user"],
  );
}

// A legacy v1 file: no `kind` at all.
export function legacy(ticket: string, status: string, parentTicket = "none"): string {
  return stateFile(
    [
      ["ticket", ticket],
      ["title", `"Legacy ${ticket}"`],
      ["parent", parentTicket],
      ["repo", "/Users/dev/www/app-beta"],
      ["status", status],
      ["updated", "2026-11-02T10:00:00-0300"],
    ],
    ["2026-11-01T10:00:00-0300 started"],
  );
}

// A work order already in the new format.
export function current(ticket: string, plan: string, status = "ready"): string {
  return stateFile(
    [
      ...common(ticket, `Current ${ticket}`),
      ["plan", plan],
      ["paused", "none"],
      ["depends_on", "none"],
      ["score", "none"],
      ["type", "feature"],
      ["repo", "/Users/dev/www/app-alfa"],
      ["worktree", "none"],
      ["planner", "none"],
      ["lead", "none"],
      ["client", "acme"],
      ["auto", "false"],
      ["pr", "none"],
      ["status", status],
      ["updated", "2026-12-17T10:00:00-0300"],
    ],
    [`2026-12-17T10:00:00-0300 ready: a ticket of the plan ${plan}`],
  );
}

// A plan record already in the new format.
export function planRecord(ticket: string, closed = "none"): string {
  return stateFile(
    [
      ["kind", "plan"],
      ["ticket", ticket],
      ["title", `"Project ${ticket}"`],
      ["url", `https://linear.app/acme/project/${ticket.toLowerCase()}`],
      ["repo", "/Users/dev/www/app-alfa"],
      ["approved", "2026-12-02T11:00:00-0300"],
      ["closed", closed],
      ["updated", "2026-12-10T09:00:00-0300"],
    ],
    ["2026-12-17T09:00:00-0300 migrated: plan record (was a parent work order, status ready)"],
  );
}

// The mixed set of the counting test: 2 parents (one on_hold, one done), 5 children (2 ready and 1 implementing of the
// on_hold parent, 2 done of the done parent), 1 single, 1 non-parent on_hold, 2 legacy files.
export function mixedSet(): { folder: string; text: string }[] {
  return [
    { folder: "ACM-101", text: child("ACM-101", "P-BILLING-EXPORT", "ready") },
    { folder: "ACM-102", text: child("ACM-102", "P-BILLING-EXPORT", "ready") },
    { folder: "ACM-103", text: child("ACM-103", "P-BILLING-EXPORT", "implementing") },
    { folder: "ACM-201", text: child("ACM-201", "P-MAIL-RELAY", "done") },
    { folder: "ACM-202", text: child("ACM-202", "P-MAIL-RELAY", "done") },
    { folder: "ACM-301", text: single("ACM-301", "pr_open") },
    { folder: "ACM-302", text: single("ACM-302", "on_hold") },
    { folder: "LEGACY-1", text: legacy("LEGACY-1", "done") },
    { folder: "LEGACY-2", text: legacy("LEGACY-2", "on_hold", "P-BILLING-EXPORT") },
    { folder: "P-BILLING-EXPORT", text: parent("P-BILLING-EXPORT", "on_hold") },
    { folder: "P-MAIL-RELAY", text: parent("P-MAIL-RELAY", "done", { updated: "2026-12-09T18:00:00-0300" }) },
  ];
}

// The frontmatter of a state text: its lines (without the line break), and each key's values in order.
export function front(text: string): { lines: string[]; values: (key: string) => string[]; get: (key: string) => string | undefined } {
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  const fm = lines.slice(1, end);
  const values = (key: string) => fm.filter((l) => l.startsWith(`${key}:`)).map((l) => l.slice(key.length + 1).trim());
  return { lines: fm, values, get: (key) => values(key).at(-1) };
}

// The text after the closing `---` of the frontmatter, byte for byte.
export function body(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/.exec(text);
  if (!m) throw new Error("no frontmatter");
  return text.slice(m[0].length);
}
