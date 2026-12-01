import { beforeEach, expect, it } from "vitest";
import { listPrs, setRunner } from "../lib/sources/github";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { getPrs } from "../lib/data";
import { failing, ghRecorded, missing } from "./helpers";

beforeEach(() => setHerdrRunner(missing));

const byNumber = (prs: { number: number }[], n: number) => prs.find((p) => p.number === n);

it("AC5: github parser maps search + view, missing gh returns empty with flag", async () => {
  const calls: string[][] = [];
  setRunner(ghRecorded(calls));
  const r = await listPrs();

  expect(r.available).toBe(true);
  const search = calls.find((c) => c[1] === "search")!.join(" ");
  expect(search).toMatch(/--author[= ]@me/);
  expect(search).toMatch(/--state[= ]open/);

  expect(r.prs).toHaveLength(3);
  // CI: any failed check = failure; else any check not finished = pending; else success.
  expect(byNumber(r.prs, 7001)).toMatchObject({
    repo: "example-org/olympus",
    title: "Cache the agency profile read",
    url: "https://github.com/example-org/olympus/pull/7001",
    isDraft: false,
    ci: "failure",
    review: "CHANGES_REQUESTED",
  });
  expect(byNumber(r.prs, 3501)).toMatchObject({ repo: "example-org/affinity-platform", ci: "success", review: "APPROVED" });
  // An empty reviewDecision is no decision.
  expect(byNumber(r.prs, 12)).toMatchObject({ repo: "example-user/dotfiles", isDraft: true, ci: "pending", review: null });

  // setRunner drops the 60 s cache, so the next call runs the new runner.
  setRunner(missing);
  await expect(listPrs()).resolves.toMatchObject({ available: false, reason: "missing", prs: [] });

  setRunner(failing);
  await expect(listPrs()).resolves.toMatchObject({ available: false, prs: [] });
});

it("AC5: each PR shows the ticket and CTO whose state.md cites it", async () => {
  setRunner(ghRecorded());
  const r = await getPrs({ cto: "all" });

  expect(r.available).toBe(true);
  expect(byNumber(r.prs, 7001)).toMatchObject({ ticket: "APO-9002", cto: "olympus" });
  expect(byNumber(r.prs, 3501)).toMatchObject({ ticket: "sc-20002", cto: "affinity-platform" });
  expect(byNumber(r.prs, 12)).toMatchObject({ ticket: null, cto: null });

  setRunner(missing);
  await expect(getPrs({ cto: "all" })).resolves.toMatchObject({ available: false, prs: [] });
});
