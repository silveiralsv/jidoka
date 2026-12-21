// JIDOKA-TASKS B4-B6 · the wiring of the new screens (a source guard: no DOM library here). The sources are parsed
// with the TypeScript compiler, as in plan-many-wiring.test.ts and fluxo-list-pages.test.ts: the guard matches
// identifiers and string literals, never formatting. A screen is its file plus the local modules under components/ it
// reaches through value imports, so a piece may live in either.
// B4 · Tasks
// - /tasks (app/tasks/page.tsx) and /tasks/[id] exist; `/` redirects to /tasks; /work-orders and /work-orders/[ticket]
//   are redirect pages only (redirect(tasksRedirect(...)), no component); no other screen links to /work-orders or
//   calls workOrderHref (taskHref instead); app/work-orders/[ticket]/not-found.tsx is gone.
// - The Tasks screen lists through listTasks with the query's filters. PLANO-SEM-PAI P3: one flat table (no groupTasks,
//   no visibleGroups, no `tasks.needs.*` group count): planFilters, filterByPlan, missingPlans and byPriority give the
//   plan chips, the notice and the order; each row shows its board column and JidokaChips (board lifecycle: the status
//   is the board's column) and the button of rowAction (TicketAction). Its
//   rows use secondLine, canPlan and needLink; the Status menu statusCounts, toggleStatus and toggleSource (links, no client
//   state); the bar barAccount, with pickAccount on the server. It renders the selection of components/plan-many only
//   for the owner, with task keys `task:<id>`, and the row date the way every list does (fmt.ago / relTime of
//   updatedAt, the exact date in title or dateTime).
// - components/plan-many.tsx plans a task with planTaskAction({ id }), a repo choice with planTaskAction({ id, repo }),
//   a board group's notification with planNotification({ ..., board }), never planAssigned; it reads `asked`.
// - The sidebar: Tasks first in the nav and the tab bar; Boards ("boards.title", "boards.all", boardHref) in place of
//   the clients (no clientHref, no nav.clients); the layout gives it boardCounts(...) of listBoards(), not clientList.
// B6 · Task page and Notificações
// - /tasks/[id]: getTask, notFound, timeline, readTab; the work order page's pieces (ChatThread, the chat client,
//   MarkdownDoc, AsksBlock, PlanButtons); no WorkOrderRow and no tree of children as its content; Planejar through
//   planTaskAction; the task's plan line (PLANO-SEM-PAI P3: planLabel, no parent line) and tracker link.
// - Notificações: getNotifications and notificationHint; no listAssigned (lib/assigned.ts is gone); the
//   "notifications.onlyTracker" line.
// B5 · Settings
// - getBoardSettings, not getClientSettings; no ClientSettingsForm (components/client-settings-form.tsx and
//   lib/auto-intake.ts, which only it used, are gone); the board writers createBoardAction, saveBoardAction,
//   deleteBoardAction, saveBoardSourceAction, removeBoardSourceAction and migrateBoardsAction; the tab of ?board=; the
//   texts settings.board.new and settings.board.migrate.action; no repositories field (no settings.repos /
//   settings.board.repos text, no saveClientSettings).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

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
  ) as ts.CallExpression[];
const mentions = (node: ts.Node, name: string) => all(node, (n) => ts.isIdentifier(n) && n.text === name).length > 0;
const mentionsAny = (node: ts.Node, names: string[]) => names.some((x) => mentions(node, x));
const texts = (node: ts.Node) =>
  all(node, (n) => ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)).map((n) => (n as ts.LiteralLikeNode).text);
const imports = (file: ts.SourceFile) => file.statements.filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier));
const spec = (s: ts.ImportDeclaration) => (s.moduleSpecifier as ts.StringLiteral).text;
const named = (s: ts.ImportDeclaration) => {
  const b = s.importClause?.namedBindings;
  return [...(s.importClause?.name ? [s.importClause.name.text] : []), ...(b && ts.isNamedImports(b) ? b.elements.map((e) => e.name.text) : [])];
};

function resolveLocal(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : specifier.startsWith(".") ? join(ROOT, dirname(from), specifier) : null;
  if (!base) return null;
  const hit = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => base + e).find((p) => existsSync(p));
  return hit ? relative(ROOT, hit) : null;
}
function reach(rel: string, seen = new Set<string>()): string[] {
  if (seen.has(rel)) return [];
  seen.add(rel);
  for (const s of imports(parse(rel))) {
    if (s.importClause?.isTypeOnly) continue;
    const local = resolveLocal(rel, spec(s));
    if (local) reach(local, seen);
  }
  return [...seen];
}
// The file and the components/ modules it reaches (ui/ primitives aside), parsed.
const screen = (rel: string) => reach(rel).filter((p) => p === rel || (p.startsWith("components/") && !p.startsWith("components/ui/"))).map(parse);
const screenCalls = (files: ts.SourceFile[], name: string) => files.some((f) => callsOf(f, name).length > 0);
const screenTexts = (files: ts.SourceFile[]) => files.flatMap(texts);
const exists = (rel: string) => existsSync(join(ROOT, rel));
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((n) => {
    const rel = `${dir}/${n}`;
    return statSync(join(ROOT, rel)).isDirectory() ? files(rel) : /\.tsx?$/.test(n) ? [rel] : [];
  });

const TASKS = "app/tasks/page.tsx";
const TASK = "app/tasks/[id]/page.tsx";
const NOTIFICATIONS = "app/notifications/page.tsx";
const SETTINGS = "app/settings/page.tsx";
const PLAN_MANY = "components/plan-many.tsx";
const SIDEBAR = "components/sidebar.tsx";
const LAYOUT = "app/layout.tsx";

// ---------- routes ----------

describe("RF1: /tasks replaces /work-orders", () => {
  it.each([TASKS, TASK])("%s exists", (rel) => {
    expect(exists(rel)).toBe(true);
  });

  // Board lifecycle: `/` is the Overview page (lib/overview.ts over the task list), no longer a redirect to /tasks.
  it("/ is the Overview page: it reads the task list and summarizes it, no redirect", () => {
    const file = parse("app/page.tsx");
    expect(callsOf(file, "redirect")).toHaveLength(0);
    for (const fn of ["listTasks", "summarize", "donePerDay", "boardEvents"]) expect(callsOf(file, fn).length, fn).toBeGreaterThan(0);
    expect(texts(file).some((t) => t.includes("/work-orders"))).toBe(false);
  });

  it.each(["app/work-orders/page.tsx", "app/work-orders/[ticket]/page.tsx"])("%s only redirects: redirect(tasksRedirect(...)), no component, no work order read", (rel) => {
    const file = parse(rel);
    expect(callsOf(file, "redirect").some((c) => c.arguments.some((a) => callsOf(a, "tasksRedirect").length > 0 || (ts.isCallExpression(a) && mentions(a.expression, "tasksRedirect"))))).toBe(true);
    expect(imports(file).filter((s) => spec(s).startsWith("@/components/")).map(spec)).toEqual([]);
    for (const name of ["listWorkOrders", "getWorkOrder", "WorkOrderRow", "PlanBar"]) expect(mentions(file, name), name).toBe(false);
  });

  it("app/work-orders/[ticket]/not-found.tsx is gone", () => {
    expect(exists("app/work-orders/[ticket]/not-found.tsx")).toBe(false);
  });

  it("no screen links to /work-orders or calls workOrderHref (the redirect pages aside)", () => {
    const bad = [...files("app"), ...files("components")]
      .filter((f) => !f.startsWith("app/work-orders/"))
      .flatMap((f) => {
        const file = parse(f);
        return [...(texts(file).some((t) => t.includes("/work-orders")) ? [`${f}: "/work-orders"`] : []), ...(callsOf(file, "workOrderHref").length ? [`${f}: workOrderHref(...)`] : [])];
      });
    expect(bad).toEqual([]);
  });
});

// ---------- B4: the Tasks screen ----------

describe("B4: the Tasks screen", () => {
  it("lists through listTasks with the query's filters (statuses, sources, board, needs)", () => {
    const page = parse(TASKS);
    const calls = callsOf(page, "listTasks");
    expect(calls.length, "a listTasks(...) call").toBeGreaterThan(0);
    const passes = (c: ts.CallExpression) => c.arguments.some((a) => mentions(a, "query") || ["statuses", "sources", "board", "needs"].every((k) => mentions(a, k)));
    expect(calls.some(passes)).toBe(true);
    expect(mentions(page, "readQuery")).toBe(true);
  });

  it.each([
    "planFilters",
    "filterByPlan",
    "missingPlans",
    "byPriority",
    "rowAction",
    "secondLine",
    "canPlan",
    "needLink",
    "statusCounts",
    "toggleStatus",
    "toggleSource",
    "barAccount",
  ])("the screen calls %s", (name) => {
    expect(screenCalls(screen(TASKS), name)).toBe(true);
  });

  it("the page asks pickAccount for each board's account on the server (the bar's text)", () => {
    expect(callsOf(parse(TASKS), "pickAccount").length).toBeGreaterThan(0);
  });

  it("the screen uses the Tasks texts: the status labels, the needs shortcut, the plan chips and the notice of a project without plan", () => {
    const t = screenTexts(screen(TASKS));
    for (const key of ["tasks.status.", "tasks.filters.needsYou", "tasks.plans.", "tasks.missing."]) expect(t.some((x) => x.includes(key)), key).toBe(true);
  });

  it("P3: a flat table: no groupTasks, no visibleGroups, no `tasks.needs.` group count", () => {
    const files = screen(TASKS);
    expect(screenCalls(files, "groupTasks")).toBe(false);
    expect(screenCalls(files, "visibleGroups")).toBe(false);
    expect(screenTexts(files).some((x) => x.includes("tasks.needs."))).toBe(false);
  });

  it("AC10 / AC12: each row's button is TicketAction from @/components/work-order-actions", () => {
    const page = parse(TASKS);
    expect(imports(page).filter((s) => spec(s) === "@/components/work-order-actions").flatMap(named)).toContain("TicketAction");
  });

  it("the row date: fmt.ago or relTime of updatedAt, the exact date in a title or dateTime attribute", () => {
    const files = screen(TASKS);
    const dates = files.flatMap((f) => [...callsOf(f, "ago"), ...callsOf(f, "relTime")]).filter((c) => c.arguments.some((a) => mentions(a, "updatedAt")));
    expect(dates.length).toBeGreaterThan(0);
    const exact = files.flatMap((f) => all(f, (n) => ts.isJsxAttribute(n) && ["title", "dateTime"].includes(n.name.getText()) && !!n.initializer && mentions(n.initializer, "updatedAt")));
    expect(exact.length).toBeGreaterThan(0);
  });

  it("the selection keys of a task are `task:<id>`", () => {
    expect(screenTexts(screen(TASKS)).some((t) => t.startsWith("task:"))).toBe(true);
  });

  // Under `cond && <X/>`, `cond ? <X/> : ...` or `if (cond)`, with the condition on the owner; or canEdit={owner}.
  const OWNER = ["owner", "canEdit", "mayWrite"];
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

  it("renders the selection of @/components/plan-many, every element of it only for the owner", () => {
    const page = parse(TASKS);
    expect(callsOf(page, "mayWrite").length).toBeGreaterThan(0);
    const names = new Set(imports(page).filter((s) => spec(s) === "@/components/plan-many").flatMap(named));
    expect(names.size, "an import from @/components/plan-many").toBeGreaterThan(0);
    const elements = all(page, (n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && names.has(n.tagName.getText())) as (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[];
    expect(elements.length, "a JSX element of it").toBeGreaterThan(0);
    expect(elements.filter((e) => !gated(e) && !canEditProp(e)).map((e) => e.tagName.getText())).toEqual([]);
  });
});

describe("AC11: components/plan-many.tsx plans tasks", () => {
  const files = () => screen(PLAN_MANY);
  const objectArgs = (c: ts.CallExpression) => c.arguments.filter(ts.isObjectLiteralExpression);
  const hasProp = (o: ts.ObjectLiteralExpression, name: string) => o.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === name);

  it("calls planTaskAction, imported from app/actions, with { id } and, for a repo choice, { id, repo }", () => {
    const fs = files();
    const calls = fs.flatMap((f) => callsOf(f, "planTaskAction"));
    expect(calls.length).toBeGreaterThan(0);
    const from = fs.flatMap((f) => imports(f).filter((s) => /(^@\/|\.\.?\/)(.*\/)?app\/actions$/.test(spec(s))));
    expect(from.some((s) => named(s).includes("planTaskAction"))).toBe(true);
    expect(calls.some((c) => objectArgs(c).some((o) => hasProp(o, "id") && !hasProp(o, "repo")))).toBe(true);
    expect(calls.some((c) => objectArgs(c).some((o) => hasProp(o, "id") && hasProp(o, "repo")))).toBe(true);
  });

  it("planNotification gets the board of a board group's row", () => {
    const calls = files().flatMap((f) => callsOf(f, "planNotification"));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => objectArgs(c).some((o) => hasProp(o, "board")))).toBe(true);
  });

  it("never calls planAssigned; reads the run's `asked`", () => {
    const fs = files();
    expect(fs.some((f) => callsOf(f, "planAssigned").length > 0)).toBe(false);
    expect(fs.some((f) => mentions(f, "asked"))).toBe(true);
  });

  it("a done row links to its task page (taskHref)", () => {
    expect(files().some((f) => callsOf(f, "taskHref").length > 0)).toBe(true);
  });
});

describe("RF4: the sidebar lists boards", () => {
  const navOf = (name: string) => {
    const file = parse(SIDEBAR);
    const decl = all(file, (n) => ts.isVariableDeclaration(n) && n.name.getText() === name)[0] as ts.VariableDeclaration | undefined;
    return decl ? texts(decl) : [];
  };

  // Board lifecycle: the nav starts with the Overview page; Tasks follows. The tab bar still starts with Tasks.
  it("Overview then Tasks in the nav, Tasks first in the tab bar; no /work-orders", () => {
    expect(navOf("NAV").slice(0, 4)).toEqual(["/", "nav.overview", "/tasks", "nav.tasks"]);
    for (const list of ["NAV", "TABS"]) {
      const t = navOf(list);
      if (list === "TABS") expect(t.slice(0, 2), list).toEqual(["/tasks", "nav.tasks"]);
      expect(t.includes("/work-orders"), list).toBe(false);
    }
  });

  it("the boards block: boards.title and boards.all, each link through boardHref; no clients (clientHref, nav.clients)", () => {
    const files = screen(SIDEBAR);
    expect(screenCalls(files, "boardHref")).toBe(true);
    expect(screenCalls(files, "clientHref")).toBe(false);
    const t = screenTexts(files);
    expect(t).toEqual(expect.arrayContaining(["boards.title", "boards.all"]));
    expect(t.includes("nav.clients")).toBe(false);
  });

  it("the layout gives the sidebar boardCounts of listBoards and the tasks, not clientList or listWorkOrders", () => {
    const files = [parse(LAYOUT), ...screen(SIDEBAR)];
    expect(screenCalls(files, "boardCounts")).toBe(true);
    const layout = parse(LAYOUT);
    expect(callsOf(layout, "listBoards").length).toBeGreaterThan(0);
    for (const name of ["clientList", "listWorkOrders"]) expect(mentions(layout, name), name).toBe(false);
  });
});

// ---------- B6: the task page ----------

describe("RF11: the task page (/tasks/[id])", () => {
  // Board lifecycle: the timeline is the five jidoka stages (STAGES), next to the board column and JidokaChips.
  it("reads the task with getTask (notFound for an unknown id), its stages and its tab", () => {
    const page = parse(TASK);
    for (const name of ["getTask", "notFound", "readTab"]) expect(callsOf(page, name).length, name).toBeGreaterThan(0);
    expect(page.getText()).toContain("STAGES.map");
    expect(page.getText()).toContain("<JidokaChips");
  });

  it("reuses the work order page's pieces: ChatThread, the chat client, MarkdownDoc, AsksBlock and PlanButtons", () => {
    const page = parse(TASK);
    const from = (m: string) => imports(page).filter((s) => spec(s) === m).flatMap(named);
    expect(from("@/components/chat-thread")).toContain("ChatThread");
    expect(from("@/components/chat-client").length).toBeGreaterThan(0);
    expect(from("@/components/markdown-doc")).toContain("MarkdownDoc");
    expect(from("@/components/work-order-actions")).toEqual(expect.arrayContaining(["AsksBlock", "PlanButtons"]));
  });

  it("no parent/child tree as its content: no WorkOrderRow, no `.children.map(...)`", () => {
    const page = parse(TASK);
    expect(mentions(page, "WorkOrderRow")).toBe(false);
    const childMaps = all(page, (n) => ts.isPropertyAccessExpression(n) && n.name.text === "map" && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "children");
    expect(childMaps).toEqual([]);
  });

  it("P3: shows the task's plan line (its planLabel) and its tracker link", () => {
    const page = parse(TASK);
    expect(mentions(page, "planLabel")).toBe(true);
    expect(all(page, (n) => ts.isPropertyAccessExpression(n) && n.name.text === "url").length).toBeGreaterThan(0);
  });

  it("an unplanned task offers Planejar: the screen calls planTaskAction and asks canPlan", () => {
    const files = screen(TASK);
    expect(screenCalls(files, "planTaskAction")).toBe(true);
    expect(screenCalls(files, "canPlan")).toBe(true);
  });

  it("a write control only for the owner: the page calls mayWrite", () => {
    expect(callsOf(parse(TASK), "mayWrite").length).toBeGreaterThan(0);
  });
});

// ---------- B6: Notificações ----------

describe("AC14 (RF10): Notificações, the tracker's notifications only", () => {
  it("calls getNotifications and notificationHint", () => {
    const files = screen(NOTIFICATIONS);
    expect(screenCalls(files, "getNotifications")).toBe(true);
    expect(screenCalls(files, "notificationHint")).toBe(true);
  });

  it("AC14: no assigned block: no listAssigned, no import of lib/assigned, and lib/assigned.ts is gone", () => {
    const page = parse(NOTIFICATIONS);
    expect(mentions(page, "listAssigned")).toBe(false);
    expect(imports(page).map(spec)).not.toContain("@/lib/assigned");
    expect(exists("lib/assigned.ts")).toBe(false);
  });

  it("AC14: the line that says assigned tasks are on Tasks now (notifications.onlyTracker)", () => {
    expect(screenTexts(screen(NOTIFICATIONS))).toContain("notifications.onlyTracker");
  });
});

// ---------- B5: Settings ----------

describe("RF7: Settings per board", () => {
  it("reads getBoardSettings, not getClientSettings; no ClientSettingsForm", () => {
    const page = parse(SETTINGS);
    expect(callsOf(page, "getBoardSettings").length).toBeGreaterThan(0);
    for (const name of ["getClientSettings", "ClientSettingsForm"]) expect(mentions(page, name), name).toBe(false);
  });

  it.each(["components/client-settings-form.tsx", "lib/auto-intake.ts"])("%s is gone (only the per-account form used it)", (rel) => {
    expect(exists(rel)).toBe(false);
  });

  it.each(["createBoardAction", "saveBoardAction", "deleteBoardAction", "saveBoardSourceAction", "removeBoardSourceAction", "migrateBoardsAction"])("the screen calls %s", (name) => {
    expect(screenCalls(screen(SETTINGS), name)).toBe(true);
  });

  it("the board tab comes from ?board=", () => {
    expect(callsOf(parse(SETTINGS), "get").some((c) => c.arguments.some((a) => ts.isStringLiteralLike(a) && a.text === "board"))).toBe(true);
  });

  it("the texts of the tabs and of the migration: settings.board.new, settings.board.migrate.action", () => {
    expect(screenTexts(screen(SETTINGS))).toEqual(expect.arrayContaining(["settings.board.new", "settings.board.migrate.action"]));
  });

  it("RF6: no repositories field: no settings.repos / settings.board.repos text, no saveClientSettings", () => {
    const files = screen(SETTINGS);
    expect(screenTexts(files).filter((t) => t.includes("settings.repos") || t.includes("settings.board.repos"))).toEqual([]);
    expect(screenCalls(files, "saveClientSettings")).toBe(false);
  });

  it("a write control only for the owner: the page calls mayWrite and passes canEdit", () => {
    const page = parse(SETTINGS);
    expect(callsOf(page, "mayWrite").length).toBeGreaterThan(0);
    expect(all(page, (n) => ts.isJsxAttribute(n) && n.name.getText() === "canEdit").length).toBeGreaterThan(0);
  });
});
