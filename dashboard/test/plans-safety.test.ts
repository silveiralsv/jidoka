// JIDOKA-ENXUTO P5 safety net · lib/sources/plans.ts readPlans(), read directly: P5's getWorkOrder() finds the vault
// goal.md and plan.md of a ticket through it (the `ticket:` of plan.md, and goalPath next to it).
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPlans } from "../lib/sources/plans";
import { FIXTURES, VAULT } from "./helpers";

afterEach(() => vi.unstubAllEnvs());

describe("readPlans", () => {
  it("a plan.md is found by the `ticket:` of its frontmatter, with goal.md next to it", async () => {
    const { available, plans } = await readPlans();
    expect(available).toBe(true);
    const dir = `${VAULT}app-gama/Tickets/ACM-9001-catalog-route-status`;
    expect(plans.find((p) => p.ticket === "ACM-9001")).toMatchObject({
      path: `${dir}/plan.md`,
      goalPath: `${dir}/goal.md`,
      repo: "app-gama",
      kind: "ticket",
      acs: ["AC1", "AC2", "AC3"],
    });
  });

  it("a plan.md without `ticket:` has ticket null; a plan.md outside Tickets, Projetos, Projects is not read", async () => {
    const { plans } = await readPlans();
    expect(plans.find((p) => p.title === "Quote flow revamp")).toMatchObject({ ticket: null, kind: "project" });
    expect(plans.map((p) => p.path).filter((p) => p.includes("/Docs/"))).toEqual([]);
  });

  it("the P5 fixture vault: a project in Projetos and tickets in Tickets", async () => {
    vi.stubEnv("JIDOKA_VAULT", `${FIXTURES}enxuto-detail/vault`);
    const { plans } = await readPlans();
    expect(plans.map((p) => [p.ticket, p.path.replace(`${FIXTURES}enxuto-detail/vault/`, "")]).sort()).toEqual([
      ["ACM-9740", "app-alfa/Projetos/acm-9740-carrier-lines/plan.md"],
      ["ACM-9742", "app-alfa/Tickets/ACM-9742-carrier-pdf/plan.md"],
      ["ACM-9750", "app-beta/Tickets/ACM-9750-invoices-csv/plan.md"],
    ]);
  });

  it("a vault that is unset or missing is not available", async () => {
    vi.stubEnv("JIDOKA_VAULT", `${VAULT}does-not-exist`);
    expect(await readPlans()).toEqual({ available: false, plans: [] });
    vi.stubEnv("JIDOKA_VAULT", "");
    expect(await readPlans()).toEqual({ available: false, plans: [] });
  });
});
