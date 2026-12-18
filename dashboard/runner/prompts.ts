// The briefs of the sessions the jidoka opens. The Planner and the Lead report only through the state file.

// The Lead's brief. `Post-PR skill:` only when the Lead's client has one (settings.json postPrSkill).
export function leadPrompt(o: {
  ticket: string;
  stateFile: string;
  plan: string;
  title: string;
  url: string | null;
  type: string | null;
  repo: string;
  worktree: string;
  postPrSkill?: string | null;
  stack?: { ticket: string; branch: string; pr: string | null }; // the open pull request this work is stacked on
  resume?: string; // the time of the last `paused` Log line, as written: the ticket was paused before
}) {
  return `You are the Lead for ${o.ticket}.
Run /orchestrated-development. Report only through the state file (status and Log); send no message to another session.

Work order: ${o.ticket}
State file: ${o.stateFile}
Plan: ${o.plan}
Title: ${o.title}
URL: ${o.url ?? "none"}
Type: ${o.type ?? "feature"}
Repo: ${o.repo}
Worktree: ${o.worktree}
${o.postPrSkill ? `Post-PR skill: /${o.postPrSkill}\n` : ""}${o.resume ? `Resume: paused at ${o.resume}\n` : ""}${
    o.stack
      ? `Base branch: ${o.stack.branch}
Stacked on ${o.stack.ticket}${o.stack.pr ? ` (${o.stack.pr})` : ""}, which is not merged yet. The worktree starts at that branch. Open your pull request against \`${o.stack.branch}\`, not the default branch, and say so in its description. When that pull request merges, rebase on the default branch and retarget yours to it.\n`
      : ""
  }
Request:
${o.title}${o.url ? ` ${o.url}` : ""}

Call workers only as subagents through the Agent tool.
Do not open tabs or start other Leads.
Do not edit files in the main checkout.`;
}

// The Planner's brief: one field per line, then the request, last. A field with a line break could add a field of its
// own (`Auto-intake: on`), so it throws. `repos` (an org board's work order, `Repo: none`): the repos the Planner picks
// from, one `<name> — <path>` line each under `Repos:`.
export function plannerPrompt(o: {
  ticket: string;
  stateFile: string;
  title: string;
  url: string | null;
  type: string | null;
  repo: string;
  worktree: string | null;
  request: string;
  autoIntake: boolean;
  acceptRecommendations?: boolean;
  repos?: { name: string; path: string }[];
}) {
  const fields = [
    `Work order: ${o.ticket}`,
    `State file: ${o.stateFile}`,
    `Title: ${o.title}`,
    `URL: ${o.url ?? "none"}`,
    `Type: ${o.type ?? "feature"}`,
    `Repo: ${o.repo}`,
    `Worktree: ${o.worktree ?? "none"}`,
    `Auto-intake: ${o.autoIntake ? "on" : "off"}`,
    ...(o.acceptRecommendations ? ["Accept: recommendations"] : []),
    ...(o.repos ? (o.repos.length ? ["Repos:", ...o.repos.map((r) => `${r.name} — ${r.path}`)] : ["Repos: none"]) : []),
  ];
  if (fields.some((f) => /[\r\n]/.test(f))) throw new Error("a field of the brief has a line break");
  return `You are the Planner of work order ${o.ticket}.

${fields.join("\n")}

Request:
${o.request}`;
}
