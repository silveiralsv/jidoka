// JIDOKA-ENXUTO CLIENT-FILTER · RF1, the wiring (a source guard: no DOM library here). The sources are parsed with the
// TypeScript compiler, as in write-controls.test.ts: the guard matches identifiers, never formatting.
// - The four list pages read the query (readQuery) and pass its client to their filter: Work orders to boardOf,
//   Chats to filterChats and filterBars, Notificações to filterNotifications, Custos to getCosts. "Passes its client"
//   = a call argument holds `query.client`, the whole query, or a name bound to `query.client`.
// - Each renders the shared chip <ClientChip client={...} clearHref={...} /> from components/client-filter.tsx:
//   `client` holds the query's client and `clearHref` is built with clientHref (the "all" link).
// - components/sidebar.tsx builds its client links with clientHref(pathname, ...) and its nav links (sidebar and tab
//   bar) with href(path, query): the query's client survives a move between screens.
// - app/layout.tsx gives the sidebar clientList(...) (every account, with its work-order count).
// - What stays global: the sidebar's week bars (layout calls no filterBars) and the unread badge (unread-badge.tsx calls
//   no filterNotifications).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

// ---------- the TypeScript helpers ----------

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

const callsOf = (node: ts.Node, name: string) =>
  all(node, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) as ts.CallExpression[];

const importsFrom = (file: ts.SourceFile, module: string) =>
  file.statements
    .filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === module)
    .flatMap((s) => {
      const b = s.importClause?.namedBindings;
      return b && ts.isNamedImports(b) ? b.elements.map((e) => (e.propertyName ?? e.name).text) : [];
    });

const elements = (node: ts.Node, tag: string) =>
  all(node, (n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === tag) as (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[];

const attribute = (el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) =>
  el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name) ?? null;

const declarations = (file: ts.SourceFile) => all(file, ts.isVariableDeclaration) as ts.VariableDeclaration[];

// The names bound to a readQuery(...) result.
const queryNames = (file: ts.SourceFile) =>
  new Set(declarations(file).flatMap((d) => (ts.isIdentifier(d.name) && d.initializer && callsOf(d.initializer, "readQuery").length ? [d.name.text] : [])));

// An identifier used as a value: not the name of a property access, a property key or a JSX attribute.
const isValue = (n: ts.Identifier) =>
  !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) &&
  !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) &&
  !(ts.isJsxAttribute(n.parent) && n.parent.name === n) &&
  !(ts.isVariableDeclaration(n.parent) && n.parent.name === n) &&
  !ts.isBindingElement(n.parent);

// `query.client`, for one of the query names.
const isClientAccess = (n: ts.Node, queries: Set<string>) =>
  ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && queries.has(n.expression.text) && n.name.text === "client";

// The names bound to the query's client: `const x = <mentions query.client>` and `const { client: x } = query`.
function clientNames(file: ts.SourceFile, queries: Set<string>) {
  const names = new Set<string>();
  for (const d of declarations(file)) {
    if (!d.initializer) continue;
    if (ts.isIdentifier(d.name) && all(d.initializer, (n) => isClientAccess(n, queries)).length) names.add(d.name.text);
    if (ts.isObjectBindingPattern(d.name) && ts.isIdentifier(d.initializer) && queries.has(d.initializer.text))
      for (const e of d.name.elements) if ((e.propertyName ?? e.name).getText() === "client" && ts.isIdentifier(e.name)) names.add(e.name.text);
  }
  return names;
}

// Whether the node holds the query's client: `query.client`, the whole query, or a name bound to its client.
function holdsClient(node: ts.Node, file: ts.SourceFile) {
  const queries = queryNames(file);
  const bound = clientNames(file, queries);
  return (
    all(
      node,
      (n) =>
        isClientAccess(n, queries) ||
        (ts.isIdentifier(n) && isValue(n) && queries.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n)) ||
        (ts.isIdentifier(n) && isValue(n) && bound.has(n.text)) ||
        (ts.isShorthandPropertyAssignment(n) && bound.has(n.name.text)),
    ).length > 0
  );
}

// The names bound to a value whose initializer calls `fn`.
const boundToCall = (file: ts.SourceFile, fn: string) =>
  new Set(declarations(file).flatMap((d) => (ts.isIdentifier(d.name) && d.initializer && callsOf(d.initializer, fn).length ? [d.name.text] : [])));

// Whether the node calls `fn`, or uses a name bound to a call of it.
const usesCall = (node: ts.Node, file: ts.SourceFile, fn: string) => {
  const bound = boundToCall(file, fn);
  return callsOf(node, fn).length > 0 || all(node, (n) => ts.isIdentifier(n) && isValue(n) && bound.has(n.text)).length > 0;
};

const line = (file: ts.SourceFile, n: ts.Node) => file.getLineAndCharacterOfPosition(n.getStart()).line + 1;

// ---------- the list pages ----------

const PAGES: Record<string, string[]> = {
  "app/work-orders/page.tsx": ["boardOf"],
  "app/chats/page.tsx": ["filterChats", "filterBars"],
  "app/notifications/page.tsx": ["filterNotifications"],
  "app/costs/page.tsx": ["getCosts"],
};

describe("RF1: every list page filters by the query's client", () => {
  for (const [page, filters] of Object.entries(PAGES)) {
    it(`RF1: ${page} reads the query with readQuery and reads its client`, () => {
      const file = parse(page);
      const queries = queryNames(file);
      expect(queries.size, `${page} binds readQuery(...) to a name`).toBeGreaterThan(0);
      expect(all(file, (n) => isClientAccess(n, queries)).length, `${page} reads query.client`).toBeGreaterThan(0);
    });

    for (const fn of filters)
      it(`RF1: ${page} calls ${fn} with the query's client`, () => {
        const file = parse(page);
        const found = callsOf(file, fn);
        expect(found.length, `${page} calls ${fn}`).toBeGreaterThan(0);
        for (const call of found)
          expect(
            call.arguments.some((a) => holdsClient(a, file)),
            `${fn} at line ${line(file, call)} gets the query's client`,
          ).toBe(true);
      });

    it(`RF1: ${page} renders <ClientChip> from @/components/client-filter with the client and a clientHref clear link`, () => {
      const file = parse(page);
      expect(importsFrom(file, "@/components/client-filter")).toContain("ClientChip");
      const els = elements(file, "ClientChip");
      expect(els.length, "<ClientChip> is on the page").toBeGreaterThan(0);
      for (const el of els) {
        const client = attribute(el, "client");
        const clear = attribute(el, "clearHref");
        expect(client?.initializer && holdsClient(client.initializer, file), `client of <ClientChip> at line ${line(file, el)} is the query's client`).toBe(true);
        expect(clear?.initializer && usesCall(clear.initializer, file, "clientHref"), `clearHref of <ClientChip> at line ${line(file, el)} is built with clientHref`).toBe(
          true,
        );
      }
    });
  }
});

// ---------- the chip ----------

describe("RF1: the shared chip", () => {
  it("RF1: components/client-filter.tsx exports ClientChip, which takes client and clearHref", () => {
    expect(existsSync(join(ROOT, "components/client-filter.tsx"))).toBe(true);
    const file = parse("components/client-filter.tsx");
    const fn = file.statements.find(
      (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "ClientChip" && !!s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
    );
    expect(fn, "export function ClientChip").toBeDefined();
    const p = fn!.parameters[0]?.name;
    const props = p && ts.isObjectBindingPattern(p) ? p.elements.map((e) => (e.propertyName ?? e.name).getText()) : [];
    expect(props).toEqual(expect.arrayContaining(["client", "clearHref"]));
  });
});

// ---------- the sidebar ----------

describe("RF1: the sidebar keeps the client across screens", () => {
  const SIDEBAR = "components/sidebar.tsx";

  it("RF1: the client links are built with clientHref(pathname, ...), imported from @/lib/query", () => {
    const file = parse(SIDEBAR);
    expect(importsFrom(file, "@/lib/query")).toContain("clientHref");
    const found = callsOf(file, "clientHref");
    expect(found.length).toBeGreaterThan(0);
    const pathnames = new Set(
      declarations(file).flatMap((d) => (ts.isIdentifier(d.name) && d.initializer && ts.isCallExpression(d.initializer) && d.initializer.expression.getText() === "usePathname" ? [d.name.text] : [])),
    );
    for (const call of found) {
      const first = call.arguments[0];
      const isPathname = !!first && ((ts.isIdentifier(first) && pathnames.has(first.text)) || (ts.isCallExpression(first) && first.expression.getText() === "usePathname"));
      expect(isPathname, `clientHref at line ${line(file, call)} gets the current pathname`).toBe(true);
    }
  });

  it("RF1: no client link goes to /work-orders by a fixed href any more", () => {
    const file = parse(SIDEBAR);
    const fixed = callsOf(file, "href").filter((c) => {
      const extra = c.arguments[2];
      return !!extra && ts.isObjectLiteralExpression(extra) && extra.properties.some((p) => p.name?.getText() === "client");
    });
    expect(fixed.map((c) => line(file, c))).toEqual([]);
  });

  for (const list of ["NAV", "TABS"])
    it(`RF1: every <Link> of ${list}.map has href = href(path, query), so the query's client stays`, () => {
      const file = parse(SIDEBAR);
      const maps = all(
        file,
        (n) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map" && n.expression.expression.getText() === list,
      );
      expect(maps.length, `${list}.map(...) is rendered`).toBeGreaterThan(0);
      for (const m of maps) {
        const links = elements(m, "Link");
        expect(links.length).toBeGreaterThan(0);
        for (const el of links) {
          const a = attribute(el, "href");
          const calls = a?.initializer ? callsOf(a.initializer, "href") : [];
          expect(calls.length, `href of the ${list} <Link> at line ${line(file, el)} calls href(...)`).toBeGreaterThan(0);
          expect(
            calls.some((c) => !!c.arguments[1] && holdsClient(c.arguments[1], file)),
            `href(...) of the ${list} <Link> at line ${line(file, el)} gets the query`,
          ).toBe(true);
        }
      }
    });
});

// ---------- the layout and what stays global ----------

describe("RF1: the layout", () => {
  it("RF1: app/layout.tsx gives the sidebar's clients from clientList (@/lib/clients) and listAccounts", () => {
    const file = parse("app/layout.tsx");
    expect(importsFrom(file, "@/lib/clients")).toContain("clientList");
    expect(callsOf(file, "clientList").length).toBeGreaterThan(0);
    expect(callsOf(file, "listAccounts").length).toBeGreaterThan(0);
    const sidebars = elements(file, "Sidebar");
    expect(sidebars.length).toBeGreaterThan(0);
    for (const el of sidebars) {
      const a = attribute(el, "clients");
      expect(a?.initializer && usesCall(a.initializer, file, "clientList"), `clients of <Sidebar> at line ${line(file, el)} comes from clientList`).toBe(true);
    }
  });

  it("RF1: the sidebar's week bars stay global: app/layout.tsx calls no filterBars", () => {
    expect(callsOf(parse("app/layout.tsx"), "filterBars")).toHaveLength(0);
  });

  it("RF1: the unread badge stays global: components/unread-badge.tsx calls no filterNotifications", () => {
    const file = parse("components/unread-badge.tsx");
    expect(callsOf(file, "unreadCount").length).toBeGreaterThan(0);
    expect(callsOf(file, "filterNotifications")).toHaveLength(0);
  });
});
