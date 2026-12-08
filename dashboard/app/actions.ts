"use server";
import { cookies, headers } from "next/headers";
import { toLocale } from "@/lib/i18n";
import { canSend } from "@/lib/auth";
import { sendReply } from "@/lib/reply";
import { saveRepoSetting } from "@/lib/settings";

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
