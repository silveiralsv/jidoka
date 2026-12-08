// Manual, read-only check of the task sync (lib/tasks.ts): asks each board's trackers once and prints, per status, how
// many tasks there are, how many need the user and how many come from each source ("none": a work order the trackers
// did not return), then each source with its count and the sources that failed (their kind only). `--rows` adds each
// task's id, status, source and title. Never a token. Run by hand in dashboard/: `node --import tsx runner/list-tasks.ts`.
import { groupTasks, listTasks } from "../lib/tasks";

const { tasks, sources, errors, syncedAt } = await listTasks();
const report = {
  syncedAt,
  statuses: groupTasks(tasks).map((g) => ({
    status: g.status,
    count: g.tasks.length,
    needs: g.needs,
    sources: Object.fromEntries([...Map.groupBy(g.tasks, (t) => t.source ?? "none")].map(([s, list]) => [s, list.length])),
  })),
  sources: sources.map(({ id, board, count }) => ({ id, board, count })),
  errors,
  ...(process.argv.includes("--rows") ? { rows: tasks.map(({ id, status, source, title }) => ({ id, status, source, title })) } : {}),
};
console.log(JSON.stringify(report, null, 2));
