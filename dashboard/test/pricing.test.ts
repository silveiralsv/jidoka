// The list prices by model id (lib/pricing.ts): a model the table does not have counts tokens only.
import { describe, expect, it } from "vitest";
import { costOf, modelName, priceOf } from "../lib/pricing";

const MILLION = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6 };

describe("list prices", () => {
  it("Opus 5.6 has the price of Opus 5.5: 4 in, 20 out, 0.20 cache read, 5 and 8 cache writes", () => {
    expect(priceOf("claude-opus-5-6")).toEqual(priceOf("claude-opus-5-5"));
    expect(costOf("claude-opus-5-6", MILLION)).toBeCloseTo(4 + 20 + 0.2 + 5 + 8, 9);
    expect(modelName("claude-opus-5-6")).toBe("Opus 5.6");
  });

  it("a model with no price costs 0", () => {
    expect(priceOf("claude-opus-9-9")).toBeNull();
    expect(costOf("claude-opus-9-9", MILLION)).toBe(0);
  });
});
