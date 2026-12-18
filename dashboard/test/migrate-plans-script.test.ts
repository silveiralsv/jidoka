// PLANO-SEM-PAI P5 · runner/migrate-plans.ts: the one-time command around lib/plan-migrate.ts (AC17, RNF2). New module.
// - `migratePlansCommand({ root, args, now, log }): Promise<number>`: the exit code. Importing the module runs nothing;
//   `pnpm migrate-plans [--dry-run]` calls it with workflowsRoot(), the argv, new Date() and console.log.
// - Reads every `<root>/*/state.md` and calls migratePlans. `--dry-run`: logs the report, writes nothing, 0.
// - A real run takes the scheduler's lock (runner/main.ts acquireLock: `<root>/.runner/lock` with a live pid): held by a
//   live process → exit non-zero, nothing written, the lock left as it is. Else, for each change, first a copy
//   `state.md.bak-<YYYY-MM-DD>-pre-plans` beside the file (the local date of `now`; an existing copy is never
//   overwritten), then the new text; logs the report, releases the lock, 0.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { front, mixedSet } from "./plan-migrate-fixtures";
import { realTmp } from "./runner-fixtures";

const mod = () => import("../runner/migrate-plans");
const NOW = new Date("2026-12-18T15:00:00Z"); // 2026-12-18 at -0300
const BAK = "state.md.bak-2026-12-18-pre-plans";

let root: string;
let out: string[];
const procs: ChildProcess[] = [];

beforeEach(() => {
  root = realTmp("jidoka-migrate-plans-");
  out = [];
  for (const f of mixedSet()) {
    mkdirSync(join(root, f.folder));
    writeFileSync(join(root, f.folder, "state.md"), f.text);
  }
  mkdirSync(join(root, "notes-only")); // a folder with no state.md
  writeFileSync(join(root, "notes-only", "goal.md"), "# goal\n");
});
afterEach(() => {
  for (const p of procs.splice(0)) p.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
});

const command = async (args: string[]) => (await mod()).migratePlansCommand({ root, args, now: NOW, log: (l: string) => out.push(l) });

// Every file under root (but the lock folder) and its bytes.
function snapshot(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (name === ".runner") continue;
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(root, p)] = readFileSync(p, "utf8");
    }
  };
  walk(root);
  return files;
}
const backups = () => Object.keys(snapshot()).filter((p) => p.endsWith(BAK));

describe("migrate-plans: dry run (AC17)", () => {
  it("--dry-run logs the report and writes nothing", async () => {
    const before = snapshot();

    expect(await command(["--dry-run"])).toBe(0);
    expect(snapshot()).toEqual(before);
    expect(out.join("\n")).toMatch(/plans/);
  });
});

describe("migrate-plans: real run (AC17, RNF2)", () => {
  it("copies each changed file beside it before writing, and the copies match the old text", async () => {
    const before = snapshot();

    expect(await command([])).toBe(0);
    const after = snapshot();
    const changedFiles = Object.keys(before).filter((p) => before[p] !== after[p]);
    expect(changedFiles.length).toBe(9); // the 9 work orders of the mixed set
    expect(backups().toSorted()).toEqual(changedFiles.map((p) => p.replace(/state\.md$/, BAK)).toSorted());
    for (const p of changedFiles) expect(after[p.replace(/state\.md$/, BAK)], p).toBe(before[p]);
    expect(after["LEGACY-1/state.md"]).toBe(before["LEGACY-1/state.md"]);
    expect(front(after["P-BILLING-EXPORT/state.md"]).get("kind")).toBe("plan");
    expect(front(after["ACM-101/state.md"]).get("plan")).toBe("P-BILLING-EXPORT");
    expect(out.join("\n")).toMatch(/plans/);
  });

  it("a second run changes nothing and makes no new copy", async () => {
    expect(await command([])).toBe(0);
    const first = snapshot();

    expect(await command([])).toBe(0);
    expect(snapshot()).toEqual(first);
  });

  it("never overwrites an existing copy", async () => {
    writeFileSync(join(root, "ACM-101", BAK), "an older copy\n");

    expect(await command([])).toBe(0);
    expect(readFileSync(join(root, "ACM-101", BAK), "utf8")).toBe("an older copy\n");
    expect(front(readFileSync(join(root, "ACM-101", "state.md"), "utf8")).get("plan")).toBe("P-BILLING-EXPORT");
  });

  it("releases the scheduler lock when it ends", async () => {
    expect(await command([])).toBe(0);

    expect(existsSync(join(root, ".runner", "lock"))).toBe(false);
  });
});

describe("migrate-plans: refuses while the scheduler runs", () => {
  it("a live process holds <root>/.runner/lock → exit non-zero, nothing written, the lock left as it is", async () => {
    const p = spawn("sleep", ["60"], { stdio: "ignore" });
    procs.push(p);
    await new Promise((ok) => p.once("spawn", ok));
    mkdirSync(join(root, ".runner"), { recursive: true });
    writeFileSync(join(root, ".runner", "lock"), `${p.pid}\n`);
    const before = snapshot();

    expect(await command([])).not.toBe(0);
    expect(snapshot()).toEqual(before);
    expect(readFileSync(join(root, ".runner", "lock"), "utf8")).toBe(`${p.pid}\n`);
  });
});

describe("package.json", () => {
  it("has a migrate-plans script that runs runner/migrate-plans.ts", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

    expect(pkg.scripts["migrate-plans"]).toMatch(/runner\/migrate-plans\.ts/);
  });
});
