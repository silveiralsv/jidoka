#!/usr/bin/env node
// Status line tap for the jidoka dashboard. Claude Code pipes its status line JSON to this script; it writes the
// session's context and the account's 5h and week limits to <workflows root>/.usage/<account>/<session_id>.json.
// Claude Code runs it several times a second, so it is fast, prints nothing and always exits 0: a failure here must
// never break the user's status line. It imports only Node built-ins, so this one file is all a machine needs.
//
// - root: JIDOKA_WORKFLOWS (~ expanded), else ~/claude-workflows.
// - account: the basename of CLAUDE_CONFIG_DIR (else ~/.claude) without its leading dot: claude, claude-acme.
// - write: atomic (temp file + rename), and skipped when only `at` would change and the file's `at` is < 60 s old.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const THROTTLE_MS = 60_000;

const expandHome = (p) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === "string" ? v : null);

// resets_at in epoch seconds, epoch ms (> 1e12) or an ISO string -> epoch ms; null when unusable.
function epochMs(v) {
  if (typeof v === "string") return num(Date.parse(v));
  const n = num(v);
  return n === null ? null : n > 1e12 ? n : n * 1000;
}

// A rate limit window needs a numeric used_percentage; its reset time may be missing.
function windowOf(w) {
  const used = num(w?.used_percentage);
  return used === null ? null : { used, resetsAt: epochMs(w.resets_at) };
}

// The same data (every key but `at`) written less than 60 s ago: nothing to do.
function fresh(file, data) {
  try {
    const old = JSON.parse(readFileSync(file, "utf8"));
    return (
      typeof old?.at === "number" &&
      data.at - old.at < THROTTLE_MS &&
      JSON.stringify({ ...old, at: 0 }) === JSON.stringify({ ...data, at: 0 })
    );
  } catch {
    return false; // missing or broken: write it
  }
}

try {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  const input = JSON.parse(text);
  const sid = input?.session_id;
  if (input && typeof input === "object" && !Array.isArray(input) && typeof sid === "string" && SAFE_ID.test(sid)) {
    const configDir = expandHome(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));
    const root = expandHome(process.env.JIDOKA_WORKFLOWS || join(homedir(), "claude-workflows"));
    const dir = join(root, ".usage", basename(configDir).replace(/^\./, ""));
    const file = join(dir, `${sid}.json`);
    const data = {
      at: Date.now(),
      session: sid,
      transcript: str(input.transcript_path),
      cwd: str(input.cwd),
      model: str(input.model?.id),
      terminal: process.env.HC_TERMINAL_ID || null,
      configDir,
      context: num(input.context_window?.used_percentage),
      fiveHour: windowOf(input.rate_limits?.five_hour),
      week: windowOf(input.rate_limits?.seven_day),
    };
    if (!fresh(file, data)) {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify(data));
        renameSync(tmp, file);
      } catch {
        rmSync(tmp, { force: true });
      }
    }
  }
} catch {
  // Bad input or an unwritable root: stay silent, the status line goes on.
}
