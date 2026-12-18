// PLANO-SEM-PAI P1 · runner/alarms.ts with plan records: a ticket waiting `project_without_plan` is a wait for the
// person (they register the plan), never a "stopped with no known reason" alarm (AC7). Without `shape`, a running
// work order with no live session still raises no_session; a plan record never raises one.
import { describe, expect, it } from "vitest";
import { alarmsOf } from "../runner/alarms";
import { planRecord, ticketWo } from "./runner-fixtures";

type In = Parameters<typeof alarmsOf>[0];
const T0 = new Date("2026-12-10T12:00:00Z");
const base = (o: Partial<In> = {}): In => ({ states: [], terminals: [], limits: [], waiting: [], errors: [], candidates: {}, ...o });
// The alarms `minutes` after the conditions were first seen.
const after = (input: In, minutes: number) => {
  const { candidates } = alarmsOf(input, T0);
  return alarmsOf({ ...input, candidates }, new Date(T0.getTime() + minutes * 60_000)).alarms.map((a) => [a.kind, a.ticket]);
};

describe("alarms with plan records", () => {
  it("AC7: a ready ticket waiting project_without_plan for 2 hours raises no alarm", () => {
    const input = base({ states: [ticketWo("ACM-9801", { plan: "P-QUOTES-REDESIGN" })], waiting: [{ ticket: "ACM-9801", reason: "project_without_plan" } as never] });
    expect(after(input, 120)).toEqual([]);
  });

  it("a running work order without `shape` and with no live session: no_session after 30 minutes", () => {
    const input = base({ states: [ticketWo("ACM-9802", { status: "running", plan: "P-QUOTES-REDESIGN" }), ticketWo("ACM-9803", { status: "implementing" })] });
    expect(after(input, 31)).toEqual([
      ["no_session", "ACM-9802"],
      ["no_session", "ACM-9803"],
    ]);
  });

  it("AC1: a plan record, even with a stray `status: running`, raises no alarm", () => {
    expect(after(base({ states: [planRecord("P-QUOTES-REDESIGN"), planRecord("P-OLD", { status: "running" })] }), 120)).toEqual([]);
  });
});
