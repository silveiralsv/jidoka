// JIDOKA-ENXUTO P5 review round, defect 3 · components/auto-refresh.tsx fires router.refresh() every 10 s even while
// the last refresh is still running, and they pile up. The timing rule moves to a pure helper, lib/refresh.ts:
// `nextRefresh({ pending, hidden }): boolean` = refresh only when the previous refresh is not pending and the tab is
// visible. The component wiring is for review (no DOM test setup here).
import { describe, expect, it } from "vitest";

const nextRefresh = async (s: { pending: boolean; hidden: boolean }) =>
  ((await import("../lib/refresh" as string)) as { nextRefresh: (s: { pending: boolean; hidden: boolean }) => boolean }).nextRefresh(s);

describe("nextRefresh", () => {
  it("refreshes when the previous refresh finished and the tab is visible", async () => {
    expect(await nextRefresh({ pending: false, hidden: false })).toBe(true);
  });

  it("skips while the previous refresh is still pending", async () => {
    expect(await nextRefresh({ pending: true, hidden: false })).toBe(false);
  });

  it("skips while the tab is hidden", async () => {
    expect(await nextRefresh({ pending: false, hidden: true })).toBe(false);
    expect(await nextRefresh({ pending: true, hidden: true })).toBe(false);
  });
});
