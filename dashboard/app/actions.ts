"use server";
import { cookies, headers } from "next/headers";
import { toLocale } from "@/lib/i18n";
import { canSend } from "@/lib/auth";
import { sendReply } from "@/lib/reply";

// Saves the language the user picked in the header.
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
  const line = {
    at: new Date().toISOString(),
    login: h["tailscale-user-login"] ?? (canSend(h) ? "local" : "none"), // no login: a local request, or none
    cto: ref.replace(/:a?\d+$/, ""),
    ref,
    chars: text.trim().length,
    result: "ok" in result ? "ok" : result.error,
  };
  console.log(`[jidoka] send ${JSON.stringify(line)}`);
  return result;
}
