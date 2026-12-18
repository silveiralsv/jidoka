// One-time command: the plans migration (lib/plan-migrate.ts) over every `<root>/*/state.md`, then the report.
// Run in dashboard/: `pnpm migrate-plans [--dry-run]`. --dry-run prints the report and writes nothing; it takes no lock,
// so it may run while the scheduler runs. A real run refuses while the scheduler holds its lock, holds the lock itself
// for the run, and copies each file to `state.md.bak-<YYYY-MM-DD>-pre-plans` beside it before the first change (an
// existing copy is never overwritten). A write error stops the run; the files already written stay, and a second run
// completes the rest: it changes nothing twice.
import { constants, realpathSync } from "node:fs";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { workflowsRoot } from "../lib/paths";
import { migratePlans, type PlanFile, type PlanMigrationReport } from "../lib/plan-migrate";
import { stamp } from "../lib/state-write";
import { acquireLock } from "./main";

async function readFiles(root: string): Promise<PlanFile[]> {
  const files: PlanFile[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const text = await readFile(join(root, entry.name, "state.md"), "utf8").catch(() => null);
    if (text !== null) files.push({ folder: entry.name, text });
  }
  return files;
}

function printReport(r: PlanMigrationReport, log: (line: string) => void) {
  log(`plans: ${r.plans} (closed: ${r.closed}), tickets with a plan: ${r.withPlan}, paused: ${r.paused}, cleaned: ${r.cleaned}, unchanged: ${r.unchanged}`);
  for (const n of r.notes) log(`note: ${n}`);
}

export async function migratePlansCommand(opts: { root: string; args: string[]; now: Date; log: (line: string) => void }): Promise<number> {
  const { root, now, log } = opts;
  if (opts.args.includes("--dry-run")) {
    log("dry run: nothing written");
    printReport(migratePlans(await readFiles(root), now).report, log);
    return 0;
  }

  const release = await acquireLock(root);
  if (!release) {
    log(`the scheduler holds ${join(root, ".runner", "lock")}: stop it first`);
    return 1;
  }
  try {
    const { changes, report } = migratePlans(await readFiles(root), now);
    const backup = `state.md.bak-${stamp(now).slice(0, 10)}-pre-plans`;
    for (const c of changes) {
      const file = join(root, c.folder, "state.md");
      try {
        await copyFile(file, join(root, c.folder, backup), constants.COPYFILE_EXCL).catch((e: NodeJS.ErrnoException) => {
          if (e.code !== "EEXIST") throw e;
        });
        await writeFile(file, c.text);
      } catch (e) {
        log(`error ${file}: ${(e as Error).message}`);
        return 1;
      }
    }
    printReport(report, log);
    return 0;
  } finally {
    await release();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await migratePlansCommand({ root: workflowsRoot(), args: process.argv.slice(2), now: new Date(), log: console.log });
