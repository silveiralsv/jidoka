import { expect, it } from "vitest";
import { listCtos, setRunner } from "../lib/sources/herdr";
import { SP_AFFINITY, SP_OLYMPUS, failing, hcRecorded, missing } from "./helpers";

it("AC3: herdr maps role=cto terminals to their space, missing hc returns empty with flag", async () => {
  setRunner(hcRecorded);
  const r = await listCtos();

  expect(r.available).toBe(true);
  // Name = the `where` label before " / "; space = the herdr.space label. t170 is a 2nd CTO in the
  // olympus space: the first one wins. t164 (a Lead) and t21 (a shell) have no role=cto.
  const ctos = r.ctos
    .map(({ name, space, address }: { name: string; space: string; address: string }) => ({ name, space, address }))
    .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
  expect(ctos).toEqual([
    { name: "affinity-platform", space: SP_AFFINITY, address: "t148" },
    { name: "olympus", space: SP_OLYMPUS, address: "t13t" },
  ]);

  setRunner(missing);
  await expect(listCtos()).resolves.toMatchObject({ available: false, ctos: [] });

  setRunner(failing);
  await expect(listCtos()).resolves.toMatchObject({ available: false, ctos: [] });
});
