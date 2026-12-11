// JIDOKA-FLUXO F1 and F3 · the texts of the new list features, in both dictionaries (lib/i18n/en.json, pt-BR.json).
// The keys are the contract the screens call (see fluxo-list-pages.test.ts); i18n.test.ts already checks both files
// have the same keys. pt-BR texts come from the approved design (design/depois*.png).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const load = (lang: string) => JSON.parse(readFileSync(new URL(`../lib/i18n/${lang}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const at = (dict: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);

// [key, pt-BR, en]
const TEXTS: [string, string, string][] = [
  // AC6: the status and its tab
  ["status.planning", "Planejando", "Planning"],
  // AC7: the tab, the reasons, the actions, the column headers
  ["status.needs_you", "Precisa de você", "Needs you"],
  ["workOrders.need.approve", "Aprovar o plano", "Approve the plan"],
  ["workOrders.need.answer.one", "1 pergunta para você", "1 question for you"],
  ["workOrders.need.answer.other", "{n} perguntas para você", "{n} questions for you"],
  ["workOrders.need.blocked", "Bloqueado, espera você", "Blocked, waits for you"],
  ["workOrders.needAction.approve", "Revisar plano", "Review plan"],
  ["workOrders.needAction.answer", "Responder", "Answer"],
  ["workOrders.needAction.blocked", "Ver bloqueio", "See the blocker"],
  ["workOrders.columns.needsYou", "Precisa de você", "Needs you"],
  ["workOrders.columns.updated", "Atualizado", "Updated"],
  // why a ready row waits (WorkOrder.waits), in its second line
  ["workOrders.waits.dependency.one", "espera {ids} terminar", "waits for {ids} to finish"],
  ["workOrders.waits.dependency.other", "espera {ids} terminar", "waits for {ids} to finish"],
  ["workOrders.waits.parent_on_hold", "espera: o pai está pausado", "waits: the parent is paused"],
  ["workOrders.waits.parent_not_approved", "espera a aprovação do plano do pai", "waits for the parent's plan approval"],
  // AC5: the Chats date column
  ["chats.columns.updated", "Atualizado", "Updated"],
  // AC8: the assigned tickets on Notificações (Planejar is the existing notifications.plan)
  ["notifications.assigned.title", "Atribuídos a você, sem work order", "Assigned to you, no work order"],
  ["notifications.assigned.joins", "Entra em {parent}", "Joins {parent}"],
  ["notifications.plan", "Planejar", "Plan"],
];

describe("F1, F3: the new texts", () => {
  it.each(TEXTS)("%s is %j in pt-BR", (key, pt) => {
    expect(at(load("pt-BR"), key)).toBe(pt);
  });

  it.each(TEXTS)("%s is %j in en", (key, _, en) => {
    expect(at(load("en"), key)).toBe(en);
  });

  it("AC6: the seven statuses and needs_you each have a label in both files", () => {
    for (const lang of ["pt-BR", "en"])
      for (const s of ["all", "todo", "planning", "planned", "running", "pr_open", "blocked", "done", "needs_you"])
        expect(typeof at(load(lang), `status.${s}`), `${lang} status.${s}`).toBe("string");
  });
});
