// Warms the transcript cache of lib/sources/usage.ts when the server starts: the first listWorkOrders() reads every
// transcript (about 6 s), and without this the first page after a start pays it. In the background (startup does not
// wait); a failure only leaves the cache cold. Node only: the reader uses node:fs.
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  import("./lib/accounts").then((m) => m.repoAccounts()).catch(() => {});
}
