// List prices in US$ per million tokens. Cache writes: 5 min = 1.25 × input, 1 h = 2 × input.
// A model without a price counts tokens only (cost 0).
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
};

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };

export const priceOf = (model: string) => {
  const key = Object.keys(PRICES).find((k) => model.includes(k));
  return key ? PRICES[key] : null;
};

export function costOf(model: string, t: Tokens): number {
  const p = priceOf(model);
  if (!p) return 0;
  return (
    (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite5m * p.input * 1.25 + t.cacheWrite1h * p.input * 2) /
    1e6
  );
}

// "claude-opus-5-5" -> "Opus 5.5"; anything else as is.
export function modelName(model: string): string {
  const m = /(opus|sonnet|haiku|fable)-(\d+)-(\d+)/.exec(model);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : model;
}
