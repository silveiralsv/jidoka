// The scheduler's alarms on the dashboard (AC10, AC11): <workflows>/.runner/alarms.json as runner/alarms.ts writes it
// each pass. Read only, never throws: a missing or broken file has no alarm. A file the scheduler has not written for
// more than 5 minutes adds the alarm `scheduler_silent`, since its last pass.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Alarm as SchedulerAlarm } from "../runner/alarms";
import { isObj } from "./client-settings";
import { workflowsRoot } from "./paths";

export type Alarm = Omit<SchedulerAlarm, "kind"> & { kind: SchedulerAlarm["kind"] | "scheduler_silent" };

const SILENT_MS = 5 * 60_000;

export async function readAlarms(now = new Date()): Promise<Alarm[]> {
  let file: unknown;
  try {
    file = JSON.parse(await readFile(join(workflowsRoot(), ".runner", "alarms.json"), "utf8"));
  } catch {
    return [];
  }
  if (!isObj(file)) return [];
  const alarms = (Array.isArray(file.alarms) ? file.alarms : []).flatMap((a): Alarm[] =>
    isObj(a) && typeof a.id === "string" && typeof a.kind === "string" && typeof a.since === "string"
      ? [{ id: a.id, kind: a.kind as Alarm["kind"], ticket: typeof a.ticket === "string" ? a.ticket : null, since: new Date(a.since), seen: typeof a.seen === "string" ? a.seen : "" }]
      : [],
  );
  const at = typeof file.at === "string" ? new Date(file.at) : null;
  if (at && now.getTime() - at.getTime() > SILENT_MS) alarms.push({ id: "scheduler_silent", kind: "scheduler_silent", ticket: null, since: at, seen: "" });
  return alarms;
}
