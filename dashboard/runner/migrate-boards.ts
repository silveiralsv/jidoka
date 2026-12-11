// One-time command: turns today's per-account configuration into boards (lib/board-migrate.ts) and prints the report.
// Run by hand in dashboard/: `node --import tsx runner/migrate-boards.ts`. Safe to run again: it creates nothing twice.
// The report holds ids, names, accounts and workspace names, never a token.
import { migrateBoards } from "../lib/board-migrate";

console.log(JSON.stringify(await migrateBoards({ now: new Date() }), null, 2));
