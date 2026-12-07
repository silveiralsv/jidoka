// lib/sources/run.ts: execRun runs a real, harmless process (node itself) to check what a failing command gives back.
import { expect, it } from "vitest";
import { execRun } from "../lib/sources/run";

it("AC5 base: execRun resolves with the stdout of a command that succeeds", async () => {
  await expect(execRun(process.execPath, ["-e", "process.stdout.write('{\"ok\":true}')"])).resolves.toBe('{"ok":true}');
});

it("AC5 base: when a command exits 1, execRun rejects with its stdout attached (herdr-app prints {\"error\":…} there)", async () => {
  const err = (await execRun(process.execPath, ["-e", "process.stdout.write('{\"error\":\"no such space\"}'); process.exit(1)"]).catch(
    (e: unknown) => e,
  )) as Error & { stdout?: string; code?: number };
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe(1);
  expect(err.stdout).toBe('{"error":"no such space"}');
});
