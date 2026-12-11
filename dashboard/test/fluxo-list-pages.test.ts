// JIDOKA-FLUXO F1 and F3 · the wiring of the list screens (a source guard: no DOM library here). The sources are parsed
// with the TypeScript compiler, as in client-filter-pages.test.ts: the guard matches identifiers, never formatting.
// A screen is its file plus the local components it imports (`@/components/...`), so a row may live in either.
// - AC5 (RF8): every list row renders the row date with the one formatter (`relTime(...)` or `fmt.ago(...)`, see
//   fluxo-rel-time.test.ts) and puts the exact date in a `title` or `dateTime` attribute. The date of each list:
//   a task's `updatedAt` (JIDOKA-TASKS B4: the Tasks row replaces the Work orders row), a chat's `lastAt` (the session
//   file's last write, already on Chat), a notification's `createdAt` (already on NotificationItem).
// - Chats: the date leaves the second line (secondLine) for its own right column, headed `chats.columns.updated`.
// - JIDOKA-TASKS B4 / B6 removed the Work orders checks (AC7) and the assigned block of Notificações (AC8): see the
//   note at the end of this file.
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

const hasText = (files: ts.SourceFile[], text: string) => files.some((f) => texts(f).some((t) => t.includes(text)));

// ---------- AC5: the date on every row ----------

const DATES: [list: string, file: string, field: string][] = [
  // JIDOKA-TASKS B4: the Tasks row replaces the Work orders row; the assigned block left Notificações.
  ["Tasks", "app/tasks/page.tsx", "updatedAt"],
  ["Chats", "app/chats/page.tsx", "lastAt"],
  ["Notificações, a notification", "app/notifications/page.tsx", "createdAt"],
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

// JIDOKA-TASKS B4 / B6: the Work orders row and page (AC7) and the assigned block of Notificações (AC8) are gone. What
// needs you is on the Tasks row (task-view.test.ts needLink and secondLine, tasks-screens.test.ts), and Notificações
// has no assigned block (tasks-screens.test.ts AC14).
