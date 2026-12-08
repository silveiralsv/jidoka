#!/usr/bin/env node
// Prints a client's tracker token for its session: `jidoka-secret.mjs linear <account>` (the Linear token) or
// `jidoka-secret.mjs shortcut <account>` (the Shortcut token) writes the token to stdout with no newline. A session runs it at start (dashboard/lib/herdr.ts openSession envFrom), so the token is never in a
// command line, which herdr-core keeps and `ps` shows. In every other case (no token, a broken file, a file group or
// others can read, bad arguments) it prints nothing and exits 0: the session starts without the variable. It never
// writes to stderr. Same file rules as dashboard/lib/secrets.ts; it imports only Node built-ins, so this one file is
// all a machine needs.
//
// - file: JIDOKA_SECRETS (~ expanded), else ~/.config/jidoka/secrets.json; shape { "linear": { "<account>": "<token>" },
//   "shortcut": { "<account>": "<token>" } }.
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const expandHome = (p) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

try {
  const [what, account = "", ...rest] = process.argv.slice(2);
  if ((what === "linear" || what === "shortcut") && /^[a-z0-9][a-z0-9_-]*$/.test(account) && rest.length === 0) {
    const fd = openSync(expandHome(process.env.JIDOKA_SECRETS || join(homedir(), ".config", "jidoka", "secrets.json")), "r");
    try {
      // The mode of the open file, so it is the file that is read: group or others can read it = refused.
      if ((fstatSync(fd).mode & 0o077) === 0) {
        const tokens = JSON.parse(readFileSync(fd, "utf8"))?.[what];
        const token = tokens && typeof tokens === "object" && Object.hasOwn(tokens, account) ? tokens[account] : null;
        if (typeof token === "string") process.stdout.write(token);
      }
    } finally {
      closeSync(fd);
    }
  }
} catch {
  // Nothing: an error message could quote the file, which holds tokens.
}
