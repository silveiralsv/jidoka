// Display names for the locale-free keys the data layer returns.
type T = (key: string, vars?: Record<string, string | number>) => string;

// The session roles of lib/sources/usage.ts have a name; "opus-xhigh-tdd-expert" -> "tdd-expert".
export const agentLabel = (key: string, t: T) =>
  key === "lead" || key === "cto" || key === "other" ? t(`agents.${key}`) : key.replace(/^opus-[a-z]+-/, "");

// "" = a session outside every Herdr space.
export const spaceLabel = (key: string, t: T) => key || t("costs.noSpace");

export const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
export const REST_COLOR = "var(--chart-6)";
