#!/usr/bin/env node
// Prints a client's tracker token for its session: `jidoka-secret.mjs linear <account>` (the Linear token) or
// `jidoka-secret.mjs shortcut <account>` (the Shortcut token) writes the token to stdout with no newline. A session runs it at start (dashboard/lib/herdr.ts openSession envFrom), so the token is never in a
// command line, which herdr-core keeps and `ps` shows. The token of the account's board goes first; an account in no
// board, or whose board has no token of that tracker, gets its own. In every other case (no token, a broken file, a
// file group or others can read, bad arguments) it prints nothing and exits 0: the session starts without the
// variable. It never writes to stderr. Same file rules as dashboard/lib/secrets.ts and dashboard/lib/boards.ts; it
// imports only Node built-ins, so this one file is all a machine needs.
//
// - settings: JIDOKA_WORKFLOWS (~ expanded), else ~/claude-workflows; settings.json `boards.<id>.accounts` names the
//   account's board. A missing or broken settings.json: no board.
// - file: JIDOKA_SECRETS (~ expanded), else ~/.config/jidoka/secrets.json; shape { "linear": { "<account>": "<token>" },
//   "shortcut": { "<account>": "<token>" }, "boards": { "<id>": { "linear": { "token" }, "shortcut": { "token" } } } }.
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const expandHome = (p) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
// An own key of an object only: `__proto__` or `constructor` is never an account or a board.
const own = (o, key) => (isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined);

// The id of the account's board, as dashboard/lib/boards.ts reads it: an own key of `boards` that is an id, whose entry
// has a name and an `accounts` list that names the account. Null when there is none or settings.json cannot be read.
function boardOf(account) {
  try {
    const root = JSON.parse(readFileSync(join(expandHome(process.env.JIDOKA_WORKFLOWS || join(homedir(), "claude-workflows")), "settings.json"), "utf8"));
    const boards = own(root, "boards");
    const lists = (b) => isObj(b) && typeof b.name === "string" && b.name !== "" && Array.isArray(b.accounts) && b.accounts.includes(account);
    return isObj(boards) ? (Object.keys(boards).find((id) => /^[a-z0-9][a-z0-9-]*$/.test(id) && lists(boards[id])) ?? null) : null;
  } catch {
    return null;
  }
}

try {
  const [what, account = "", ...rest] = process.argv.slice(2);
  if ((what === "linear" || what === "shortcut") && /^[a-z0-9][a-z0-9_-]*$/.test(account) && rest.length === 0) {
    const board = boardOf(account);
    const fd = openSync(expandHome(process.env.JIDOKA_SECRETS || join(homedir(), ".config", "jidoka", "secrets.json")), "r");
    try {
      // The mode of the open file, so it is the file that is read: group or others can read it = refused.
      if ((fstatSync(fd).mode & 0o077) === 0) {
        const root = JSON.parse(readFileSync(fd, "utf8"));
        const fromBoard = board ? own(own(own(own(root, "boards"), board), what), "token") : undefined;
        const token = typeof fromBoard === "string" && fromBoard !== "" ? fromBoard : own(own(root, what), account);
        if (typeof token === "string") process.stdout.write(token);
      }
    } finally {
      closeSync(fd);
    }
  }
} catch {
  // Nothing: an error message could quote the file, which holds tokens.
}
