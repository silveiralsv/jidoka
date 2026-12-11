// Runs a command (hc, gh, herdr-app) and resolves with its stdout. Rejects with code "ENOENT" when the tool is missing,
// and on a non-zero exit with the command's stdout as `stdout` (herdr-app prints {"error":…} there).
// Every call only reads, except `hc send` (lib/chats.ts), the commands of lib/herdr.ts and the scheduler's
// (runner/apply.ts).
import { execFile } from "node:child_process";

export type Run = (cmd: string, args: string[]) => Promise<string>;

// A runner whose commands are killed after `timeout` ms.
export const runFor =
  (timeout: number): Run =>
  (cmd, args) =>
    new Promise((resolve, reject) =>
      execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout }, (err, stdout) => (err ? reject(Object.assign(err, { stdout })) : resolve(stdout))),
    );

export const execRun: Run = runFor(20_000);
