// Runs a command (hc, gh) and resolves with its stdout. Rejects with code "ENOENT" when the tool is missing.
// Every call only reads, except `hc send` (lib/sources/herdr.ts).
import { execFile } from "node:child_process";

export type Run = (cmd: string, args: string[]) => Promise<string>;

export const execRun: Run = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 20_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
  );

// A value computed by `load` and kept for `ttl` ms.
export function memo<T>(ttl: number, load: () => Promise<T>) {
  let hit: { at: number; value: Promise<T> } | null = null;
  return {
    get: () => {
      if (!hit || Date.now() - hit.at > ttl) hit = { at: Date.now(), value: load() };
      return hit.value;
    },
    clear: () => {
      hit = null;
    },
  };
}
