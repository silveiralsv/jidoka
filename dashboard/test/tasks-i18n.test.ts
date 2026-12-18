// JIDOKA-TASKS B4-B6 · the texts of the new screens, in both dictionaries (lib/i18n/en.json and pt-BR.json). The keys
// below are the contract the screens call (tasks-screens.test.ts checks some of them in the sources); i18n.test.ts
// already checks that both files have the same key set. Each key: a non-empty string in both files with exactly the
// placeholders listed. The six status labels are exactly Backlog, Todo, Planning, In progress, In review, Done in both
// languages (RF2). pt-BR texts that the approved design shows (design/depois*.png) are pinned word for word.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const load = (lang: string) => JSON.parse(readFileSync(new URL(`../lib/i18n/${lang}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const at = (dict: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

// key -> its placeholders.
const KEYS: Record<string, string[]> = {
  // the nav and the sidebar's boards
  "nav.tasks": [],
  "boards.title": [],
  "boards.all": [],
  "boards.new": [],
  "boards.needsYou": [],
  // the Tasks screen
  "tasks.title": [],
  "tasks.synced": ["ago", "board"],
  "tasks.statusHint.in_review": [],
  "tasks.statusHint.done": [],
  "tasks.filters.status": [],
  "tasks.filters.all": [],
  "tasks.filters.show": [],
  "tasks.filters.source": [],
  "tasks.filters.needsYou": [],
  "tasks.filters.clear": [],
  "tasks.filters.shown": ["n", "total"],
  "tasks.filters.grouped": [],
  "tasks.columns.id": [],
  "tasks.columns.task": [],
  "tasks.columns.source": [],
  "tasks.columns.board": [],
  "tasks.columns.account": [],
  "tasks.columns.updated": [],
  "tasks.needs.one": [],
  "tasks.needs.other": ["n"],
  "tasks.empty": [],
  "tasks.plan": [],
  // the parts of a row's second line (lib/task-view.ts secondLine)
  "tasks.line.state": ["state", "tracker"],
  "tasks.line.parent": ["parent"],
  "tasks.line.noParent": [],
  "tasks.line.pr": ["number"],
  "tasks.line.running": ["ago"],
  "tasks.line.score": ["score"],
  "tasks.need.approve": [],
  "tasks.need.answer.one": [],
  "tasks.need.answer.other": ["n"],
  "tasks.need.blocked": [],
  "tasks.needAction.approve": [],
  "tasks.needAction.answer": [],
  "tasks.needAction.blocked": [],
  "tasks.waits.dependency.one": ["ids"],
  "tasks.waits.dependency.other": ["ids"],
  "tasks.waits.parent_on_hold": [],
  "tasks.waits.parent_not_approved": [],
  // the repo question and the selection bar
  "tasks.repo.title": [],
  "tasks.repo.other": [],
  "tasks.repo.plan": [],
  "tasks.many.asked.one": [],
  "tasks.many.asked.other": ["n"],
  "tasks.many.account": ["account", "board"],
  "tasks.many.row.asked": [],
  // the task page
  "tasks.detail.open": ["id", "tracker"],
  "tasks.detail.parent": ["parent"],
  "tasks.detail.board": [],
  "tasks.detail.account": [],
  "tasks.detail.notFound": [],
  "tasks.timeline.waits": [],
  // Settings per board
  "settings.board.hint": [],
  "settings.board.new": [],
  "settings.board.general": [],
  "settings.board.name.label": [],
  "settings.board.name.hint": [],
  "settings.board.sources.label": [],
  "settings.board.sources.hint": [],
  "settings.board.sources.workspace": ["tracker", "workspace"],
  "settings.board.sources.tasks": ["n"],
  "settings.board.sources.add": ["tracker"],
  "settings.board.sources.paste": [],
  "settings.board.sources.change": [],
  "settings.board.sources.remove": [],
  "settings.board.accounts.label": [],
  "settings.board.accounts.hint": [],
  "settings.board.accounts.free": ["n"],
  "settings.board.accounts.add": [],
  "settings.board.accounts.rule": [],
  "settings.board.autoIntake.label": [],
  "settings.board.autoIntake.hint": [],
  "settings.board.maxParallel.label": [],
  "settings.board.maxParallel.hint": [],
  "settings.board.onPrOpen.label": [],
  "settings.board.onPrOpen.hint": [],
  "settings.board.noRepos": [],
  "settings.board.save": [],
  "settings.board.saved": [],
  "settings.board.delete": [],
  "settings.board.deleteConfirm": ["name"],
  "settings.board.create.title": [],
  "settings.board.create.hint": [],
  "settings.board.create.name": [],
  "settings.board.create.source": [],
  "settings.board.create.accounts": [],
  "settings.board.create.found": ["tracker", "workspace"],
  "settings.board.create.tasks": ["n"],
  "settings.board.create.defaults": [],
  "settings.board.create.submit": [],
  "settings.board.create.submitTasks": ["n"],
  "settings.board.create.cancel": [],
  "settings.board.migrate.title": [],
  "settings.board.migrate.hint": [],
  "settings.board.migrate.action": [],
  "settings.board.migrate.done": ["n"],
  // every error code of the board writers (lib/boards.ts, lib/board-settings.ts)
  ...Object.fromEntries(
    [
      "forbidden",
      "bad_input",
      "unknown_account",
      "unknown_skill",
      "unknown_board",
      "account_taken",
      "invalid_settings",
      "workspace_taken",
      "linear_auth",
      "linear_unavailable",
      "shortcut_auth",
      "shortcut_v4_token",
      "shortcut_unavailable",
      "secrets_file",
    ].map((code) => [`settings.board.error.${code}`, []]),
  ),
  // Notificações
  "notifications.onlyTracker": ["tasks"],
  "notifications.hint.shortcut_only": ["board"],
  "notifications.hint.no_source": ["board"],
  "notifications.task": ["status"],
  "notifications.noTask": [],
};

const STATUS: [string, string][] = [
  ["backlog", "Backlog"],
  ["todo", "Todo"],
  ["planning", "Planning"],
  ["in_progress", "In progress"],
  ["in_review", "In review"],
  ["done", "Done"],
];

// pt-BR texts of the approved design.
const PT: [string, string][] = [
  ["nav.tasks", "Tasks"],
  ["boards.title", "Boards"],
  ["boards.all", "Todos"],
  ["boards.new", "Novo board"],
  ["tasks.title", "Tasks"],
  ["tasks.statusHint.in_review", "PR aberta"],
  ["tasks.statusHint.done", "PR mergeada · últimos 14 dias"],
  ["tasks.filters.show", "Mostrar os status"],
  ["tasks.filters.source", "Fonte"],
  ["tasks.filters.needsYou", "Só o que precisa de você"],
  ["tasks.filters.clear", "Limpar filtros"],
  ["tasks.filters.shown", "{n} de {total} tasks"],
  ["tasks.filters.grouped", "Agrupado por status"],
  ["tasks.needs.one", "1 precisa de você"],
  ["tasks.needs.other", "{n} precisam de você"],
  ["tasks.plan", "Planejar"],
  ["tasks.line.noParent", "sem ticket pai"],
  ["tasks.need.approve", "Plano espera sua aprovação"],
  ["tasks.needAction.approve", "Aprovar plano"],
  ["tasks.needAction.answer", "Responder"],
  ["settings.board.hint", "Cada board tem as suas fontes, contas e regras"],
  ["settings.board.new", "Novo board"],
  ["settings.board.general", "Geral (tailnet, Herdr)"],
  ["settings.board.sources.paste", "Colar token"],
  ["settings.board.accounts.label", "Contas Claude"],
  ["settings.board.maxParallel.label", "Chats em paralelo"],
  ["settings.board.onPrOpen.label", "Quando uma PR abre"],
  ["settings.board.noRepos", "Sem repositórios: a task escolhe o repo quando é planejada"],
  ["settings.board.delete", "Excluir board"],
  ["settings.board.create.title", "Novo board"],
  ["settings.board.create.hint", "Um board junta suas tasks de uma ou mais fontes."],
  ["settings.board.create.submitTasks", "Criar board e trazer {n} tasks"],
  ["settings.board.migrate.action", "Criar os boards a partir da configuração atual"],
  ["notifications.noTask", "Sem task"],
];

describe("B4-B6: the texts of the new screens", () => {
  it.each(Object.entries(KEYS))("%s: a non-empty text with the placeholders %j in both files", (key, want) => {
    for (const lang of ["en", "pt-BR"]) {
      const text = at(load(lang), key);
      expect(typeof text, `${lang} ${key}`).toBe("string");
      expect((text as string).trim(), `${lang} ${key}`).not.toBe("");
      expect(holes(text as string), `${lang} ${key}`).toEqual([...want].sort());
    }
  });

  it.each(STATUS)("RF2: tasks.status.%s is exactly %j in both languages", (key, label) => {
    for (const lang of ["en", "pt-BR"]) expect(at(load(lang), `tasks.status.${key}`), lang).toBe(label);
  });

  it("RF2 / QUEUED: tasks.status has exactly the seven statuses (the six and queued)", () => {
    for (const lang of ["en", "pt-BR"]) expect(Object.keys(at(load(lang), "tasks.status") as object).sort(), lang).toEqual([...STATUS.map(([k]) => k), "queued"].sort());
  });

  it("QUEUED: tasks.status.queued is \"Queued\" in en and \"Na fila\" in pt-BR", () => {
    expect(at(load("en"), "tasks.status.queued")).toBe("Queued");
    expect(at(load("pt-BR"), "tasks.status.queued")).toBe("Na fila");
  });

  it.each(PT)("pt-BR %s is %j", (key, text) => {
    expect(at(load("pt-BR"), key)).toBe(text);
  });
});
