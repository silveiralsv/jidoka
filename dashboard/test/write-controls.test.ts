// JIDOKA-ENXUTO FINAL-FIX · AC29 (RNF1), the screen half: a visitor who may not write is not offered a write control.
// - lib/auth.ts `mayWrite(headers)`: the one answer to "may this request write?", shared by every page. Today it is
//   exactly canSend(headers) (owner from JIDOKA_DASHBOARD_OWNER), and it calls canSend: one implementation.
// - A source guard (no DOM library here): each page imports `mayWrite` from "@/lib/auth", calls it, imports no
//   `canSend`, and passes the result as the prop `canEdit` (the convention app/settings/page.tsx already follows with
//   ClientSettingsForm) to every client component that renders a write control. Each such component declares
//   `canEdit` and uses it. The composer and the citation popover read it from CitationProvider, as they read `chat`.
//   Notificações hides its "Planejar" link (notifications.plan) behind the same answer.
// The sources are parsed with the TypeScript compiler: the guard matches identifiers, never whitespace or line breaks.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = () => import("../lib/auth");
const ROOT = join(import.meta.dirname, "..");

// ---------- mayWrite ----------

describe("AC29: mayWrite answers as canSend, for every request shape canSend is tested with", () => {
  const TAILNET = "dashboard-host.tail00000.ts.net";
  afterEach(() => vi.unstubAllEnvs());

  const CASES: [string, Headers | Record<string, string>, string, boolean][] = [
    ["the owner's Tailscale login (Headers, any case)", new Headers({ "Tailscale-User-Login": "Dev@Example.com", host: TAILNET }), "dev@example.com", true],
    ["the owner's Tailscale login (a plain object)", { "tailscale-user-login": "dev@example.com", host: TAILNET }, "dev@example.com", true],
    ["the owner's login and owner with spaces around", { "tailscale-user-login": "  dev@example.com ", host: TAILNET }, " Dev@Example.com ", true],
    ["another Tailscale login", new Headers({ "Tailscale-User-Login": "someone@example.com", host: TAILNET }), "dev@example.com", false],
    ["another Tailscale login on a local host", new Headers({ "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" }), "dev@example.com", false],
    ["an empty Tailscale login on a local host", { "tailscale-user-login": "", host: "127.0.0.1:4400" }, "dev@example.com", false],
    ["a Tailscale login with no owner set", new Headers({ "Tailscale-User-Login": "dev@example.com", host: TAILNET }), "", false],
    ["another tailscale-* header on a local host", new Headers({ "Tailscale-User-Name": "Alex", host: "127.0.0.1:4400" }), "dev@example.com", false],
    ["127.0.0.1:4400 without Tailscale headers", new Headers({ host: "127.0.0.1:4400" }), "dev@example.com", true],
    ["localhost:4400 without Tailscale headers", { host: "localhost:4400" }, "", true],
    ["127.0.0.1 without a port", { host: "127.0.0.1" }, "", true],
    ["localhost without a port", new Headers({ host: "localhost" }), "", true],
    ["the tailnet host without a login", new Headers({ host: TAILNET }), "dev@example.com", false],
    ["a host that only starts with localhost", new Headers({ host: "localhost.example.com:4400" }), "dev@example.com", false],
    ["a host that only starts with 127.0.0.1", new Headers({ host: "127.0.0.1.example.com" }), "dev@example.com", false],
    ["no host at all", new Headers(), "dev@example.com", false],
  ];

  for (const [name, headers, owner, expected] of CASES)
    it(`AC29: ${name}: ${expected ? "may" : "may not"} write`, async () => {
      vi.stubEnv("JIDOKA_DASHBOARD_OWNER", owner);
      const { mayWrite, canSend } = await auth();
      expect(mayWrite(headers)).toBe(expected);
      expect(mayWrite(headers)).toBe(canSend(headers));
    });

  it("AC29: one implementation: mayWrite calls canSend", () => {
    const fn = declared(parse("lib/auth.ts"), "mayWrite");
    expect(fn, "lib/auth.ts exports mayWrite").not.toBeNull();
    expect(calls(fn!.body!, "canSend")).toBeGreaterThan(0);
  });
});

// ---------- canSend (P13: ported from cto-reply.test.ts, removed with lib/reply.ts) ----------

describe("AC29: canSend, with an explicit owner or the env one (ported from cto-reply.test.ts AC2)", () => {
  const OWNER = { owner: "dev@example.com" };
  const TAILNET = "dashboard-host.tail00000.ts.net";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("AC29: the owner's Tailscale login may send (case-insensitive)", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Login": "Dev@Example.com", host: TAILNET }), OWNER)).toBe(true);
    expect(canSend({ "tailscale-user-login": "dev@example.com", host: TAILNET }, OWNER)).toBe(true);
  });

  it("AC29: another Tailscale login may not send, also when the host is local", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: TAILNET }), OWNER)).toBe(false);
    // `tailscale serve` proxies to 127.0.0.1:4400: the login decides, not the host.
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" }), OWNER)).toBe(false);
  });

  it("AC29: local access without Tailscale headers may send", async () => {
    const { canSend } = await auth();
    for (const host of ["127.0.0.1:4400", "localhost:4400", "127.0.0.1", "localhost"]) {
      expect(canSend(new Headers({ host }), OWNER)).toBe(true);
      expect(canSend({ host }, {})).toBe(true); // no owner needed for local access
    }
  });

  it("AC29: an external host without a Tailscale login may not send", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ host: TAILNET }), OWNER)).toBe(false);
    expect(canSend(new Headers({ host: "localhost.example.com:4400" }), OWNER)).toBe(false);
    expect(canSend(new Headers({ host: "127.0.0.1.example.com" }), OWNER)).toBe(false);
    expect(canSend(new Headers(), OWNER)).toBe(false); // no host at all
  });

  it("AC29: any Tailscale-* header without the owner's login may not send, also on a local host", async () => {
    const { canSend } = await auth();
    expect(canSend(new Headers({ "Tailscale-User-Name": "Alex", host: "127.0.0.1:4400" }), OWNER)).toBe(false);
  });

  it("AC29: without an owner, a Tailscale login may not send", async () => {
    const { canSend } = await auth();
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "");
    expect(canSend(new Headers({ "Tailscale-User-Login": "dev@example.com", host: TAILNET }), {})).toBe(false);
    expect(canSend(new Headers({ "Tailscale-User-Login": "dev@example.com", host: TAILNET }))).toBe(false);
  });

  it("AC29: the owner defaults to JIDOKA_DASHBOARD_OWNER", async () => {
    const { canSend } = await auth();
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
    expect(canSend(new Headers({ "Tailscale-User-Login": "DEV@example.com", host: TAILNET }))).toBe(true);
    expect(canSend(new Headers({ "Tailscale-User-Login": "someone@example.com", host: TAILNET }))).toBe(false);
  });
});

// ---------- the TypeScript helpers ----------

const parse = (rel: string) => ts.createSourceFile(rel, readFileSync(join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function each(node: ts.Node, f: (n: ts.Node) => void) {
  f(node);
  ts.forEachChild(node, (c) => each(c, f));
}

const all = (node: ts.Node, test: (n: ts.Node) => boolean) => {
  const out: ts.Node[] = [];
  each(node, (n) => test(n) && out.push(n));
  return out;
};

// How many calls `name(...)` the node holds.
const calls = (node: ts.Node, name: string) =>
  all(node, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name).length;

// Whether the node mentions one of the identifiers.
const mentions = (node: ts.Node, names: Set<string>) => all(node, (n) => ts.isIdentifier(n) && names.has(n.text)).length > 0;

// A top-level function `name`, declared as a function or as a const arrow / function expression.
function declared(file: ts.SourceFile, name: string): ts.FunctionLikeDeclaration | null {
  for (const s of file.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s;
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)))
          return d.initializer;
  }
  return null;
}

// The names the first parameter destructures: `{ id, canEdit }` gives ["id", "canEdit"].
function props(fn: ts.FunctionLikeDeclaration): string[] {
  const p = fn.parameters[0]?.name;
  if (!p || !ts.isObjectBindingPattern(p)) return [];
  return p.elements.map((e) => (e.propertyName ?? e.name).getText());
}

const importsFrom = (file: ts.SourceFile, module: string) =>
  file.statements
    .filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === module)
    .flatMap((s) => {
      const b = s.importClause?.namedBindings;
      return b && ts.isNamedImports(b) ? b.elements.map((e) => (e.propertyName ?? e.name).text) : [];
    });

const allImports = (file: ts.SourceFile) => file.statements.filter(ts.isImportDeclaration).flatMap((s) => importsFrom(file, (s.moduleSpecifier as ts.StringLiteral).text));

// The names bound to an expression that calls mayWrite: `const owner = mayWrite(...)` gives "owner".
const writeNames = (file: ts.SourceFile) =>
  new Set(
    all(file, (n) => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && !!n.initializer && calls(n.initializer, "mayWrite") > 0).map(
      (n) => ((n as ts.VariableDeclaration).name as ts.Identifier).text,
    ),
  );

// Whether the node holds the mayWrite answer: a name bound to it, or the call itself.
const holdsAnswer = (node: ts.Node, names: Set<string>) => mentions(node, names) || calls(node, "mayWrite") > 0;

const elements = (file: ts.SourceFile, tag: string) =>
  all(file, (n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === tag) as (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[];

const attribute = (el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) =>
  el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name) ?? null;

// ---------- the pages ----------

const PROP = "canEdit";

// Each page and the client components on it that render a write control.
const PAGES: Record<string, string[]> = {
  // JIDOKA-TASKS B4-B6: the task page replaces the work order page (a task is never a parent: no ParentButton), the
  // Tasks list plans through the selection (PlanMany), /work-orders only redirects, and Settings shows boards (its
  // canEdit is checked in tasks-screens.test.ts).
  "app/tasks/[id]/page.tsx": ["PlanButtons", "VetoLine", "AsksBlock", "CitationProvider"],
  "app/tasks/page.tsx": ["PlanMany"],
  "app/chats/page.tsx": ["NewChat"],
  "app/chats/[id]/page.tsx": ["CitationProvider"],
  "app/notifications/page.tsx": [],
  "app/settings/page.tsx": [],
};

describe("AC29: every page asks mayWrite and passes the answer to its write controls", () => {
  for (const [page, components] of Object.entries(PAGES)) {
    it(`AC29: ${page} imports mayWrite from @/lib/auth, calls it and imports no canSend`, () => {
      const file = parse(page);
      expect(importsFrom(file, "@/lib/auth")).toContain("mayWrite");
      expect(calls(file, "mayWrite")).toBeGreaterThan(0);
      expect(allImports(file)).not.toContain("canSend");
    });

    for (const c of components)
      it(`AC29: ${page} passes ${PROP} = the mayWrite answer to every <${c}>`, () => {
        const file = parse(page);
        const names = writeNames(file);
        const els = elements(file, c);
        expect(els.length, `<${c}> is on the page`).toBeGreaterThan(0);
        for (const el of els) {
          const a = attribute(el, PROP);
          expect(a, `<${c}> at line ${file.getLineAndCharacterOfPosition(el.getStart()).line + 1} has ${PROP}`).not.toBeNull();
          expect(!!a!.initializer && holdsAnswer(a!.initializer, names), `${PROP} of <${c}> is the mayWrite answer`).toBe(true);
        }
      });
  }

  it("AC29: app/notifications/page.tsx offers its Planejar link (notifications.plan) only under the mayWrite answer", () => {
    const file = parse("app/notifications/page.tsx");
    const names = writeNames(file);
    const keys = all(file, (n) => ts.isStringLiteralLike(n) && n.text === "notifications.plan");
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      let guarded = false;
      for (let n: ts.Node | undefined = k.parent; n && !guarded; n = n.parent) {
        if (ts.isConditionalExpression(n) && holdsAnswer(n.condition, names)) guarded = true;
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && holdsAnswer(n.left, names)) guarded = true;
        if (ts.isIfStatement(n) && holdsAnswer(n.expression, names)) guarded = true;
      }
      expect(guarded).toBe(true);
    }
  });
});

// ---------- the components ----------

// Each component that takes the prop: it declares `canEdit` and uses it.
const TAKES: Record<string, string[]> = {
  "components/work-order-actions.tsx": ["PlanButtons", "VetoLine", "TicketAction", "AsksBlock"], // PLANO-SEM-PAI: TicketAction (pause, stop, resume, plan only) replaces ParentButton
  "components/chat-client.tsx": ["CitationProvider", "NewChat"],
  "components/plan-bar.tsx": ["PlanBar"],
};
// The components that read it from CitationProvider: the composer and the citation popover (both send).
const READS: Record<string, string[]> = { "components/chat-client.tsx": ["Composer", "CitationLayer"] };

describe("AC29: every write control takes the answer and uses it", () => {
  for (const [rel, names] of Object.entries(TAKES))
    for (const name of names)
      it(`AC29: ${name} (${rel}) declares the prop ${PROP} and uses it`, () => {
        const fn = declared(parse(rel), name);
        expect(fn, `${name} is declared in ${rel}`).not.toBeNull();
        expect(props(fn!)).toContain(PROP);
        expect(mentions(fn!.body!, new Set([PROP])), `${name} uses ${PROP}`).toBe(true);
      });

  for (const [rel, names] of Object.entries(READS))
    for (const name of names)
      it(`AC29: ${name} (${rel}) reads ${PROP} from CitationProvider and uses it`, () => {
        const fn = declared(parse(rel), name);
        expect(fn, `${name} is declared in ${rel}`).not.toBeNull();
        expect(mentions(fn!.body!, new Set([PROP]))).toBe(true);
      });
});
