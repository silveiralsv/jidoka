// JIDOKA-FLUXO "planejar vários" · the wiring and the texts (a source guard: no DOM library here). The sources are
// parsed with the TypeScript compiler, as in fluxo-list-pages.test.ts.
// - The selection lives in the client component `components/plan-many.tsx` ("use client"), which imports the pure
//   lib/plan-many.ts, calls allState, prune and runMany, and plans with the server actions planNotification (a
//   notification row) and planTaskAction (a task row of the Tasks screen), both from app/actions.ts. PLANO-SEM-PAI P3:
//   `summary` and the texts plans/joins/joinsMany are gone (deleted here); the bar also pauses, stops and resumes the
//   checked tickets with pauseTicketsAction and resumeTicketsAction from app/actions.ts. JIDOKA-TASKS B4:
//   planAssigned left with the assigned block of Notificações (tasks-screens.test.ts checks it is never called).
// - app/notifications/page.tsx imports it from "@/components/plan-many" and renders it only for the owner: every element
//   of that module sits under a condition on `owner` (or `canEdit` / mayWrite), or gets `canEdit={owner}`.
// - lib/plan-many.ts reaches no Node built-in and no server module, through its own imports or theirs.
// - The texts: `notifications.many.*`, the same key set in en.json and pt-BR.json, the placeholders below, the pt-BR texts
//   of the approved design.
import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const PAGE = "app/notifications/page.tsx";
const COMPONENT = "components/plan-many.tsx";
const LIB = "lib/plan-many.ts";

const parse = (rel: string) => ts.createSourceFile(rel, readFileSync(join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const all = (node: ts.Node, test: (n: ts.Node) => boolean) => {
  const out: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if (test(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
};
const callsOf = (node: ts.Node, name: string) =>
  all(
    node,
    (n) =>
      ts.isCallExpression(n) &&
      ((ts.isIdentifier(n.expression) && n.expression.text === name) || (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === name)),
  );
const mentionsAny = (node: ts.Node, names: string[]) => all(node, (n) => ts.isIdentifier(n) && names.includes(n.text)).length > 0;
const texts = (node: ts.Node) =>
  all(node, (n) => ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)).map((n) => (n as ts.LiteralLikeNode).text);

const imports = (file: ts.SourceFile) => file.statements.filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier));
const spec = (s: ts.ImportDeclaration) => (s.moduleSpecifier as ts.StringLiteral).text;
const typeOnly = (s: ts.ImportDeclaration) => !!s.importClause?.isTypeOnly;

// A local import (`@/x`, `./x`, `../x`) of `from` to its file under ROOT, or null.
function resolveLocal(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : specifier.startsWith(".") ? join(ROOT, dirname(from), specifier) : null;
  if (!base) return null;
  const hit = [".ts", ".tsx", "/index.ts", "/index.tsx", ""].map((e) => base + e).find((p) => existsSync(p) && !p.endsWith("/"));
  return hit ? relative(ROOT, hit) : null;
}

// The file and the local files it imports (values only, transitively).
function reach(rel: string, seen = new Set<string>()): string[] {
  if (seen.has(rel)) return [];
  seen.add(rel);
  for (const s of imports(parse(rel))) {
    if (typeOnly(s)) continue;
    const local = resolveLocal(rel, spec(s));
    if (local) reach(local, seen);
  }
  return [...seen];
}

// The component's screen: its file and the local components and modules it imports.
const componentFiles = () => reach(COMPONENT).filter((p) => p.startsWith("components/")).map(parse);

describe("lib/plan-many.ts is pure: a client component imports it", () => {
  it("exists", () => {
    expect(existsSync(join(ROOT, LIB))).toBe(true);
  });

  it("reaches no Node built-in and no server module, through its imports or theirs", () => {
    const NODE = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
    const SERVER = ["next/headers", "server-only", "next/cache"];
    const bad: string[] = [];
    for (const file of reach(LIB)) {
      for (const s of imports(parse(file))) {
        if (typeOnly(s)) continue;
        const m = spec(s);
        if (m.startsWith("node:") || NODE.has(m) || SERVER.includes(m) || /(^|\/)app\/actions$/.test(m)) bad.push(`${file}: ${m}`);
      }
      if (/^\s*["']use server["']/.test(readFileSync(join(ROOT, file), "utf8"))) bad.push(`${file}: "use server"`);
    }
    expect(bad).toEqual([]);
  });

  it("exports allState, prune and runMany", () => {
    const file = parse(LIB);
    const exported = new Set(
      file.statements.flatMap((s) => {
        const isExport = ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (!isExport) return [];
        if (ts.isFunctionDeclaration(s) && s.name) return [s.name.text];
        if (ts.isVariableStatement(s)) return s.declarationList.declarations.map((d) => d.name.getText());
        return [];
      }),
    );
    for (const name of ["allState", "prune", "runMany"]) expect(exported.has(name), name).toBe(true);
  });
});

describe("components/plan-many.tsx: the selection, the bar and the run", () => {
  it("is a client component (\"use client\" first)", () => {
    expect(existsSync(join(ROOT, COMPONENT))).toBe(true);
    const first = parse(COMPONENT).statements[0];
    expect(first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text).toBe("use client");
  });

  it("imports lib/plan-many", () => {
    const files = componentFiles();
    expect(files.some((f) => imports(f).some((s) => /(^@\/|\.\.?\/)(.*\/)?lib\/plan-many$/.test(spec(s)) || spec(s) === "@/lib/plan-many"))).toBe(true);
  });

  it.each(["allState", "prune", "runMany"])("calls %s", (name) => {
    expect(componentFiles().some((f) => callsOf(f, name).length > 0)).toBe(true);
  });

  // A plan action is called directly; pauseTicketsAction (Pausar and Parar) and resumeTicketsAction (Retomar) may be
  // picked into a variable that is then called.
  it.each([
    ["planNotification", true],
    ["planTaskAction", true],
    ["pauseTicketsAction", false],
    ["resumeTicketsAction", false],
  ] as const)("uses the server action %s, imported from app/actions (called directly: %s)", (name, direct) => {
    const files = componentFiles();
    expect(files.some((f) => callsOf(f, name).length > 0 || (!direct && mentionsAny(f, [name]))), `a use of ${name}`).toBe(true);
    const from = files.flatMap((f) => imports(f).filter((s) => /(^@\/|\.\.?\/)(.*\/)?app\/actions$/.test(spec(s))));
    expect(from.some((s) => s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) && s.importClause.namedBindings.elements.some((e) => e.name.text === name))).toBe(true);
  });

  it("uses the notifications.many.* texts", () => {
    expect(componentFiles().some((f) => texts(f).some((t) => t.includes("notifications.many.")))).toBe(true);
  });
});

describe("app/notifications/page.tsx renders the selection only for the owner", () => {
  const OWNER = ["owner", "canEdit", "mayWrite"];

  const pageElements = () => {
    const file = parse(PAGE);
    const names = new Set(
      imports(file)
        .filter((s) => spec(s) === "@/components/plan-many")
        .flatMap((s) => {
          const b = s.importClause?.namedBindings;
          return [...(s.importClause?.name ? [s.importClause.name.text] : []), ...(b && ts.isNamedImports(b) ? b.elements.map((e) => e.name.text) : [])];
        }),
    );
    const elements = all(file, (n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && names.has(n.tagName.getText())) as (
      | ts.JsxOpeningElement
      | ts.JsxSelfClosingElement
    )[];
    return { names, elements };
  };

  // Under `cond && <X/>`, `cond ? <X/> : ...` or `if (cond)`, with the condition on the owner.
  const gated = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent, child: ts.Node = n; p; child = p, p = p.parent) {
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.right && mentionsAny(p.left, OWNER)) return true;
      if (ts.isConditionalExpression(p) && child !== p.condition && mentionsAny(p.condition, OWNER)) return true;
      if (ts.isIfStatement(p) && child !== p.expression && mentionsAny(p.expression, OWNER)) return true;
    }
    return false;
  };
  const canEditProp = (e: ts.JsxOpeningElement | ts.JsxSelfClosingElement) =>
    e.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === "canEdit" && !!a.initializer && mentionsAny(a.initializer, OWNER));

  it("imports the selection from @/components/plan-many and renders it", () => {
    const { names, elements } = pageElements();
    expect(names.size, "an import from @/components/plan-many").toBeGreaterThan(0);
    expect(elements.length, "a JSX element of it").toBeGreaterThan(0);
  });

  it("every element of it is under a condition on the owner, or gets canEdit={owner}", () => {
    const loose = pageElements().elements.filter((e) => !gated(e) && !canEditProp(e)).map((e) => e.tagName.getText());
    expect(loose).toEqual([]);
  });

  it("with canEdit={owner}, the component reads canEdit", () => {
    if (pageElements().elements.some(canEditProp)) expect(componentFiles().some((f) => mentionsAny(f, ["canEdit"]))).toBe(true);
  });
});

// ---------- the texts ----------

const load = (lang: string) => JSON.parse(readFileSync(join(ROOT, "lib/i18n", `${lang}.json`), "utf8")) as Record<string, unknown>;
const leaves = (o: unknown, prefix = ""): string[] =>
  o && typeof o === "object" ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => leaves(v, `${prefix}${prefix ? "." : ""}${k}`)) : [prefix];
const at = (dict: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// key under notifications.many -> its placeholders.
const KEYS: Record<string, string[]> = {
  "selected.one": [],
  "selected.other": ["n"],
  account: ["account"],
  accounts: ["n"],
  clear: [],
  plan: ["n"],
  running: ["i", "n"],
  counts: ["failed", "queued", "running"],
  "failed.one": [],
  "failed.other": ["n"],
  retry: ["n"],
  "row.queued": [],
  "row.done": [],
  "row.failed": ["error"],
};

// The pt-BR texts of the approved design (design-multi/*.png).
const PT: [string, string][] = [
  ["selected.other", "{n} selecionados"],
  ["account", "na conta {account}"],
  ["accounts", "em {n} contas"],
  ["clear", "Limpar"],
  ["plan", "Planejar {n}"],
  ["running", "Planejando {i} de {n}"],
  ["counts", "{running} planejando · {failed} falhou · {queued} na fila"],
  ["failed.other", "{n} falharam"],
  ["retry", "Tentar de novo {n}"],
  ["row.queued", "Na fila"],
];

describe("the texts notifications.many.*", () => {
  it.each(["en", "pt-BR"])("%s has exactly the keys of the contract", (lang) => {
    expect(leaves(at(load(lang), "notifications.many")).sort()).toEqual(Object.keys(KEYS).sort());
  });

  it.each(Object.entries(KEYS))("%s: a non-empty text with the placeholders %j in both files", (key, want) => {
    for (const lang of ["en", "pt-BR"]) {
      const text = at(load(lang), `notifications.many.${key}`);
      expect(typeof text, `${lang} ${key}`).toBe("string");
      expect((text as string).trim(), `${lang} ${key}`).not.toBe("");
      expect(holes(text as string), `${lang} ${key}`).toEqual([...want].sort());
    }
  });

  it.each(PT)("pt-BR %s is %j", (key, text) => {
    expect(at(load("pt-BR"), `notifications.many.${key}`)).toBe(text);
  });
});
