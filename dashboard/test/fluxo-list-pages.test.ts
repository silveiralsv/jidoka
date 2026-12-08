// JIDOKA-FLUXO F1 and F3 · the wiring of the list screens (a source guard: no DOM library here). The sources are parsed
// with the TypeScript compiler, as in client-filter-pages.test.ts: the guard matches identifiers, never formatting.
// A screen is its file plus the local components it imports (`@/components/...`), so a row may live in either.
// - AC5 (RF8): every list row renders the row date with the one formatter (`relTime(...)` or `fmt.ago(...)`, see
//   fluxo-rel-time.test.ts) and puts the exact date in a `title` or `dateTime` attribute. The date of each list:
//   a work order's `updatedAt`, a chat's `lastAt` (the session file's last write, already on Chat), a notification's
//   `createdAt` (already on NotificationItem), an assigned ticket's `updatedAt`.
// - Chats: the date leaves the second line (secondLine) for its own right column, headed `chats.columns.updated`.
// - AC7 (RF10): the work order row calls needOf and shows `workOrders.need.<reason>` and `workOrders.needAction.<reason>`;
//   the Work orders page has the `needs_you` tab and the group header labels `workOrders.columns.needsYou` and
//   `workOrders.columns.updated`.
// - The row's second line says why a ready row waits: it reads `w.waits` and shows `workOrders.waits.<reason>`
//   (dependency: `.one` / `.other` with `{ids}`).
// - AC8 (RF2): Notificações calls listAssigned (lib/assigned.ts), filters its groups by the query's client with
//   filterNotifications (so every filterNotifications call is checked by client-filter-pages.test.ts), and shows the
//   block `notifications.assigned.title` with the Planejar button (`notifications.plan`, the server action
//   planAssigned) or "Entra em <parent>" (`notifications.assigned.joins`).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

const parse = (rel: string) => ts.createSourceFile(rel, readFileSync(join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

const all = (node: ts.Node, test: (n: ts.Node) => boolean) => {
  const out: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if (test(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
};

// Calls of `name(...)` or `x.name(...)`.
const callsOf = (node: ts.Node, name: string) =>
  all(
    node,
    (n) =>
      ts.isCallExpression(n) &&
      ((ts.isIdentifier(n.expression) && n.expression.text === name) || (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === name)),
  ) as ts.CallExpression[];

// Whether the node holds the identifier `name` (`w.updatedAt`, `updatedAt`, `{ updatedAt }`).
const mentions = (node: ts.Node, name: string) => all(node, (n) => ts.isIdentifier(n) && n.text === name).length > 0;

// The string literals and template texts of a node.
const texts = (node: ts.Node) =>
  all(node, (n) => ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)).map((n) => (n as ts.LiteralLikeNode).text);

// A screen: the file and the local components it imports, parsed.
function screen(rel: string): ts.SourceFile[] {
  const file = parse(rel);
  const local = file.statements
    .filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.startsWith("@/components/"))
    .map((s) => `${(s.moduleSpecifier as ts.StringLiteral).text.slice(2)}.tsx`)
    .filter((p) => existsSync(join(ROOT, p)) && p !== rel);
  return [file, ...local.map(parse)];
}

// The date formatter calls of the files whose arguments hold `field`.
const dateCalls = (files: ts.SourceFile[], field: string) =>
  files.flatMap((f) => [...callsOf(f, "relTime"), ...callsOf(f, "ago")]).filter((c) => c.arguments.some((a) => mentions(a, field)));

// The `title` and `dateTime` attributes whose value holds `field`.
const exactDate = (files: ts.SourceFile[], field: string) =>
  files.flatMap(
    (f) => all(f, (n) => ts.isJsxAttribute(n) && ["title", "dateTime"].includes(n.name.getText()) && !!n.initializer && mentions(n.initializer, field)) as ts.JsxAttribute[],
  );

const mentionsAny = (node: ts.Node, names: Set<string>) => all(node, (n) => ts.isIdentifier(n) && names.has(n.text)).length > 0;

const hasText = (files: ts.SourceFile[], text: string) => files.some((f) => texts(f).some((t) => t.includes(text)));

// ---------- AC5: the date on every row ----------

const DATES: [list: string, file: string, field: string][] = [
  ["Work orders (and a project's children)", "components/work-order-row.tsx", "updatedAt"],
  ["Chats", "app/chats/page.tsx", "lastAt"],
  ["Notificações, a notification", "app/notifications/page.tsx", "createdAt"],
  ["Notificações, an assigned ticket", "app/notifications/page.tsx", "updatedAt"],
];

describe("AC5: every list row shows its date, relative, with the exact date on hover", () => {
  for (const [list, file, field] of DATES) {
    it(`AC5: ${list}: ${file} formats \`${field}\` with relTime or fmt.ago`, () => {
      expect(dateCalls(screen(file), field).length, `a relTime(...) or fmt.ago(...) call on ${field}`).toBeGreaterThan(0);
    });

    it(`AC5: ${list}: ${file} puts the exact \`${field}\` in a title or dateTime attribute`, () => {
      expect(exactDate(screen(file), field).length, `title={...${field}...} or dateTime={...${field}...}`).toBeGreaterThan(0);
    });
  }

  it("AC5: Chats: the date leaves the second line (secondLine formats no date)", () => {
    const file = parse("app/chats/page.tsx");
    const fn = all(file, (n) => ts.isFunctionDeclaration(n) && n.name?.text === "secondLine")[0];
    if (fn) expect([...callsOf(fn, "ago"), ...callsOf(fn, "relTime")]).toHaveLength(0);
  });

  it("AC5: Chats: the date column has the header chats.columns.updated", () => {
    expect(hasText(screen("app/chats/page.tsx"), "chats.columns.updated")).toBe(true);
  });
});

// ---------- AC7: what needs you, on the row and as a tab ----------

describe("AC7: the Work orders row and page show what needs you", () => {
  const ROW = "components/work-order-row.tsx";
  const PAGE = "app/work-orders/page.tsx";

  it("AC7: the row calls needOf (lib/work-orders.ts) for its marker, reason and action", () => {
    const file = parse(ROW);
    expect(callsOf(file, "needOf").length).toBeGreaterThan(0);
  });

  it("AC7: the row's reason and action are workOrders.need.<reason> and workOrders.needAction.<reason>", () => {
    const files = screen(ROW);
    expect(hasText(files, "workOrders.need.")).toBe(true);
    expect(hasText(files, "workOrders.needAction.")).toBe(true);
  });

  it("waits: the row's second line says why a ready row waits: it reads `waits` and shows workOrders.waits.<reason>", () => {
    const files = screen(ROW);
    const readsWaits = (n: ts.Node) => all(n, (x) => ts.isPropertyAccessExpression(x) && x.name.text === "waits").length > 0;
    expect(files.some(readsWaits), "the row reads w.waits").toBe(true);
    expect(hasText(files, "workOrders.waits.")).toBe(true);
    // When the row keeps its `second` value (the line under the title), the wait is part of it: `second` reads waits, or
    // a name whose value reads waits.
    const decls = files.flatMap((f) => all(f, (n) => ts.isVariableDeclaration(n) && !!n.initializer)) as ts.VariableDeclaration[];
    const bound = new Set(decls.filter((d) => readsWaits(d.initializer!)).map((d) => d.name.getText()));
    for (const d of decls.filter((x) => x.name.getText() === "second"))
      expect(readsWaits(d.initializer!) || mentionsAny(d.initializer!, bound), "the second line holds the wait").toBe(true);
  });

  it("AC7: the page has the needs_you tab", () => {
    expect(hasText([parse(PAGE)], "needs_you")).toBe(true);
  });

  it("AC7: the group header has the column labels workOrders.columns.needsYou and workOrders.columns.updated", () => {
    const files = [...screen(PAGE), parse(ROW)];
    expect(hasText(files, "workOrders.columns.needsYou")).toBe(true);
    expect(hasText(files, "workOrders.columns.updated")).toBe(true);
  });
});

// ---------- AC8: the assigned tickets on Notificações ----------

describe("AC8: Notificações shows the assigned tickets without a work order", () => {
  const PAGE = "app/notifications/page.tsx";

  it("AC8: the page calls listAssigned from @/lib/assigned", () => {
    const file = parse(PAGE);
    const from = file.statements.filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && (s.moduleSpecifier as ts.StringLiteral).text === "@/lib/assigned");
    expect(from.length, "imports @/lib/assigned").toBeGreaterThan(0);
    expect(callsOf(file, "listAssigned").length).toBeGreaterThan(0);
  });

  it("AC8: the client filter applies to the assigned groups too: filterNotifications runs on both lists", () => {
    expect(callsOf(parse(PAGE), "filterNotifications").length).toBeGreaterThanOrEqual(2);
  });

  it("AC8: the block title, the Planejar button and \"Entra em <parent>\" use notifications.assigned.title, notifications.plan, notifications.assigned.joins", () => {
    const files = screen(PAGE);
    for (const key of ["notifications.assigned.title", "notifications.plan", "notifications.assigned.joins"]) expect(hasText(files, key), key).toBe(true);
  });

  it("AC8: Planejar calls the server action planAssigned", () => {
    const files = screen(PAGE);
    expect(files.some((f) => mentions(f, "planAssigned"))).toBe(true);
  });
});
