// Display names for the locale-free keys the data layer returns.
type T = (key: string, vars?: Record<string, string | number>) => string;

// "lead" | "cto" | "other" are session roles; "opus-xhigh-tdd-expert" -> "tdd-expert".
export const agentLabel = (key: string, t: T) =>
  key === "lead" || key === "cto" || key === "other" ? t(`agents.${key}`) : key.replace(/^opus-[a-z]+-/, "");

// "" = a session without a CTO.
export const ctoLabel = (key: string, t: T) => key || t("costs.noCto");

export const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
export const REST_COLOR = "var(--chart-6)";
