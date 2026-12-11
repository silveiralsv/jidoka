// herdr-core (`hc`): the binary, the shared command runner, and which terminals belong to this machine.
import { execRun, type Run } from "./run";

// JIDOKA_HC names the binary (a fake hc for checks), else `hc` on the PATH. Read at call time.
export const hc = () => process.env.JIDOKA_HC || "hc";

// `hc ls` also lists the terminals of other machines reached over SSH, as `<machine>/<address>`. Those machines run their
// own sessions: never read, count or close them from here; an offline one would also fail `hc get`.
export const isLocal = (address: string) => !address.includes("/");

let run: Run = execRun;

// The current runner (execRun, or the fake of setRunner), so lib/herdr.ts, lib/chats.ts and lib/tailnet.ts run their
// commands through it too.
export const runCommand: Run = (cmd, args) => run(cmd, args);

export function setRunner(r: Run) {
  run = r;
}
