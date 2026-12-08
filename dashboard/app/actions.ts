"use server";
import { cookies, headers } from "next/headers";
import { toLocale } from "@/lib/i18n";
import { canSend } from "@/lib/auth";
import { sendReply } from "@/lib/reply";
import { saveRepoSetting } from "@/lib/settings";
import { clearLinearToken, saveClient, saveLinearToken, saveRepoSkill } from "@/lib/client-settings";
import { intakeDeps, planFromLink } from "@/lib/intake";
import { resolveLink } from "@/lib/plan-link";

// Saves the language the user picked in the sidebar.
export async function setLanguage(value: string) {
  const locale = toLocale(value);
  if (locale) (await cookies()).set("lang", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}

// Sends the user's answer to the CTO of an ask (`hc send`). The CTO and its address come from `ref` on the
// server; `at` and `ask` (what the panel showed) refuse a positional ref whose ask changed. One server log line per call,
// with the length of the text, never the text.
export async function sendToCto(input: { ref: string; at: string | null; ask: string; text: string }) {
  const h = Object.fromEntries(await headers());
  const ref = String(input?.ref ?? "");
  const text = String(input?.text ?? "");
  const result = await sendReply({ ref, text, headers: h, at: typeof input?.at === "string" ? input.at : null, ask: String(input?.ask ?? "") });
  logSend(h, { cto: ref.replace(/:a?\d+$/, ""), ref, chars: text.trim().length }, result);
  return result;
}

// One server log line per send, never the text.
function logSend(h: Record<string, string>, fields: Record<string, string | number | boolean>, result: { ok: true } | { error: string }) {
  const login = h["tailscale-user-login"] ?? (canSend(h) ? "local" : "none"); // no login: a local request, or none
  const line = { at: new Date().toISOString(), login, ...fields, result: "ok" in result ? "ok" : result.error };
  console.log(`[jidoka] send ${JSON.stringify(line)}`);
}

// Saves what a Lead of `repo` runs when it opens a PR (`skill`, or null for the default pr-watch) and tells that
// repo's CTO. The owner check, the CTO and its address are on the server (lib/settings.ts).
export async function saveSetting(input: { repo: string; skill: string | null }) {
  const h = Object.fromEntries(await headers());
  const repo = String(input?.repo ?? "");
  const skill = input?.skill == null ? null : String(input.skill);
  const result = await saveRepoSetting({ repo, skill, headers: h });
  logSend(h, { setting: repo, skill: skill ?? "default", ...("ok" in result ? { notified: result.notified } : {}) }, result);
  return result;
}

// ---------- Planejar, Configurações (JIDOKA-ENXUTO P8, P11, P12) ----------
// Each takes one object; the owner check is the first step of each. One log line per call: the result and the account
// or the link's host and ticket, never a title, a URL's query string or any part of a token.

const str = (v: unknown) => (typeof v === "string" ? v : "");
const opt = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "");
const asResult = (r: object) => ("error" in r ? (r as { error: string }) : { ok: true as const });

// What a pasted link is: ticket, title, kind, the account it suggests. Nothing is written.
export async function resolvePlanLink(input: { url: string }) {
  const h = Object.fromEntries(await headers());
  const url = str(input?.url);
  const result = canSend(h) ? await resolveLink(url, intakeDeps()) : { error: "forbidden" as const };
  logSend(h, { action: "resolvePlanLink", host: hostOf(url), ...("ticket" in result ? { ticket: result.ticket } : {}) }, asResult(result));
  return result;
}

// Creates the work order of a link and opens its Planner on the chosen account (lib/intake.ts).
export async function planLink(input: { url: string; account: string; repo: string; model?: string; effort?: string }) {
  const h = Object.fromEntries(await headers());
  const url = str(input?.url);
  const account = str(input?.account);
  const result = await planFromLink({ url, account, repo: str(input?.repo), model: opt(input?.model), effort: opt(input?.effort), headers: h });
  logSend(h, { action: "planLink", host: hostOf(url), account, ...("id" in result ? { ticket: result.id } : {}) }, asResult(result));
  return result;
}

export async function saveClientSettings(input: { account: string; maxParallel?: number; autoIntake?: boolean; repos?: string[] }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await saveClient({ account, maxParallel: input?.maxParallel, autoIntake: input?.autoIntake, repos: input?.repos, headers: h });
  logSend(h, { setting: "client", account, fields: Object.keys(input ?? {}).filter((k) => k !== "account").join(",") }, result);
  return result;
}

export async function saveRepoSkillSetting(input: { repo: string; skill: string | null }) {
  const h = Object.fromEntries(await headers());
  const repo = str(input?.repo);
  const skill = input?.skill == null ? null : String(input.skill);
  const result = await saveRepoSkill({ repo, skill, headers: h });
  logSend(h, { setting: "onPrOpen", repo: repo.split("/").at(-1) ?? "", skill: skill ?? "none" }, result);
  return result;
}

// The token goes to Linear (viewer) and to the secrets file; it never comes back and is never logged.
export async function saveLinearTokenSetting(input: { account: string; token: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await saveLinearToken({ account, token: str(input?.token), headers: h });
  logSend(h, { setting: "linearToken", account }, asResult(result));
  return result;
}

export async function clearLinearTokenSetting(input: { account: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await clearLinearToken({ account, headers: h });
  logSend(h, { setting: "linearToken", account, cleared: true }, result);
  return result;
}
