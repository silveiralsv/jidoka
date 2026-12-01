import { readdirSync, existsSync } from "node:fs";
import { afterEach, beforeAll, expect, it } from "vitest";
import { getPlans } from "../lib/data";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { VAULT, missing } from "./helpers";

beforeAll(() => setHerdrRunner(missing));

const vaultEnv = process.env.JIDOKA_VAULT;
afterEach(() => {
  process.env.JIDOKA_VAULT = vaultEnv;
});

// <vault>/<repo>/{Tickets,Projetos,Projects}/<folder>/plan.md, counted by hand from the disk.
const planFiles = () =>
  readdirSync(VAULT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .flatMap((repo) =>
      ["Tickets", "Projetos", "Projects"].flatMap((kind) => {
        const dir = `${VAULT}${repo.name}/${kind}`;
        return existsSync(dir) ? readdirSync(dir).map((f) => `${dir}/${f}/plan.md`).filter(existsSync) : [];
      }),
    );

const obsidian = (path: string) => `obsidian://open?path=${encodeURIComponent(path)}`;

it("AC4: one plan per plan.md, obsidian url", async () => {
  const r = await getPlans({ cto: "all" });
  expect(r.available).toBe(true);

  // 4: the plan.md in olympus/Docs is not a ticket or project plan.
  expect(planFiles()).toHaveLength(4);
  expect(r.plans).toHaveLength(planFiles().length);
  expect(r.plans.map((p: { path: string }) => p.path).sort()).toEqual(planFiles().sort());

  const dir = `${VAULT}olympus/Tickets/APO-9001-catalog-route-status`;
  expect(r.plans.find((p: { ticket?: string }) => p.ticket === "APO-9001")).toMatchObject({
    title: "Catalog: show the status of each route",
    kind: "ticket",
    status: "approved",
    repo: "olympus",
    cto: "olympus",
    acs: ["AC1", "AC2", "AC3"],
    children: [],
    path: `${dir}/plan.md`,
    url: obsidian(`${dir}/plan.md`),
    goalUrl: obsidian(`${dir}/goal.md`),
  });

  // Children: the state.md files whose `parent:` is this ticket. ACs: unique, in number order.
  expect(r.plans.find((p: { ticket?: string }) => p.ticket === "sc-20001")).toMatchObject({
    kind: "parent-ticket",
    repo: "affinity-platform",
    cto: "affinity-platform",
    acs: ["AC1", "AC2", "AC10"],
    children: ["sc-20002"],
  });

  expect(r.plans.find((p: { title: string }) => p.title === "Quote flow revamp")).toMatchObject({
    kind: "project",
    status: "draft",
    repo: "affinity-platform",
    acs: ["AC1"],
  });
});

it("AC4: missing vault returns empty with flag", async () => {
  process.env.JIDOKA_VAULT = `${VAULT}does-not-exist`;
  await expect(getPlans({ cto: "all" })).resolves.toMatchObject({ available: false, plans: [] });
  delete process.env.JIDOKA_VAULT;
  await expect(getPlans({ cto: "all" })).resolves.toMatchObject({ available: false, plans: [] });
});
