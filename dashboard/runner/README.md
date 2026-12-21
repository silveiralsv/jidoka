# Scheduler

A Node process with no model (it never calls one) that runs the line. A pass reads the state files under the workflows
root (`~/claude-workflows`, or `JIDOKA_WORKFLOWS`), the live sessions of this Mac (`hc ls`, `hc get`) and the pull
request of each finished Lead (`gh pr view`). Then it:

- first, does the board step (`runner/board.ts`). The board always wins: a ticket in a done column ends its work order
  as `done`; a canceled or archived ticket, or one that was the user's (`board_mine: yes`) and is now assigned to
  another person, ends it as `cancelled`; a ticket that jidoka moved forward and a person moved back to a backlog or
  todo column pauses its work order. For a board with `boards.<id>.moveBoard`, it also moves the ticket: to the
  in-progress column when a Lead starts, to the review column when the pull request opens, and to the column after
  review when the work order is `done` with a pull request. Forward only, each step once per work order
  (`board_moved:` in the state file). It reads each ticket from the tracker right before it acts, and a tracker that
  does not answer changes nothing. A write that fails is tried again on the next pass and becomes the alarm
  `repeated_error`;
- starts a Lead for each `ready` work order whose dependencies are done, within its client's limit and its account's
  week limit;
- sets a parent `running` when its first child starts, and `done` when every child is done or cancelled;
- closes a Planner whose plan is finished, and a Lead whose work order is cancelled, or done with a merged pull request
  (or none);
- removes the worktrees of merged pull requests (`runner/worktree-sweep.sh`), never one with changes or a process
  inside;
- at most every 15 minutes (never in a dry run), for each client with auto intake on, opens a Planner for up to 3 of the
  Todo tickets assigned to its Linear token's user that have no work order yet, on the client's first repo
  (`runner/intake.ts`); a ticket whose parent already has a plan opens no Planner and joins that parent as a `ready`
  child, held until the parent's plan is approved. A board with GitHub organizations and a folder of their checkouts
  (`boards.<id>.orgs`, `.home`) asks for no repo: its Planner opens in that folder, picks the repo from the list in
  its brief, and writes it to the state file; until then the work order waits with `no_repo`;
- records its alarms in `<root>/.runner/alarms.json` (`runner/alarms.ts`): a Lead or Planner stopped while its work
  order runs or plans, a session in an error that is not the limit, a running work order with no session, a work
  order with no repo, the same error line twice in a row. Each becomes an alarm after 30 minutes (a repeated error at
  once), with one log line `alarm <kind> <ticket>`, and goes away by itself. The dashboard shows them in Notificações.

- moves a session that stopped on its account's monthly spend limit to the next account of its board
  (`runner/failover.ts`; board setting `accountFailover`, on unless `false`): it copies the transcript to the other
  account's folder, ends the old terminal and starts `claude --resume` in the same space. A session moves once. The
  first time, Claude Code asks in the tab whether a session of another account may continue; the person answers, and
  then the scheduler tells the session to continue.

A Lead starts with `hc run` in a new tab of its space, on its client's account (`CLAUDE_CONFIG_DIR`, except for the
default account `~/.claude`, which runs without it). Then the scheduler finds that tab in `herdr-app ls` and renames it
`<TICKET> <short title>`.

It fails closed: when `hc ls` or the `hc get` of any live local terminal fails, the pass does nothing. Terminals of
other machines (`<machine>/<address>` in `hc ls`) are never read, counted or closed.

It runs a pass at start, every 60 s, and about 2 s after a change to a `<ticket>/state.md` or to the root's
`settings.json`: the only files that change a decision. Other files (evidence, logs) never wake it; the 60 s pass
covers what changes no file, such as a merged pull request or a session that died. One scheduler runs per
workflows root: `<root>/.runner/lock` holds its pid. `<root>/.runner/spaces.json` maps each root work order to its
Herdr space. A restart reads everything again, and a ticket with a live Lead is never started twice.

Do not run it while a coordinator session of jidoka v2 runs on this Mac: both would start Leads.

The rules in full are in [docs/architecture.md](../../docs/architecture.md#4-the-scheduler).

## Run by hand

From `dashboard/`:

```sh
pnpm runner --once --dry-run   # what it would do now, as JSON lines; applies nothing, writes nothing, takes no lock
pnpm runner --dry-run          # the same, on every pass
pnpm runner --once             # one pass that applies its actions
pnpm runner                    # the loop; Ctrl-C stops it after the pass in progress
node --import tsx runner/list-tasks.ts [--rows]   # the task sync, read-only: counts per status and source
pnpm --silent jidoka status [--board <id>] [--needs] [--all] [--json]   # the line: board column, stage, marks and age per ticket
pnpm --silent jidoka show <ticket>                      # one ticket: column, stage, marks, asks, pull request, last Log lines
pnpm --silent jidoka pause <ticket>...                  # the dashboard's Pause; `resume <ticket>...` is its Resume
pnpm --silent jidoka plan <ticket>                      # a Planner for a ticket with no work order
pnpm --silent jidoka close <ticket>...                  # ends a work order as cancelled; the ticket stays on its column
pnpm --silent jidoka requeue <ticket>...                # an ended work order back to the queue, when the board has its ticket open
```

`pnpm jidoka` reads the same data as the dashboard, asks each tracker at most once a minute, and calls no model. It never
approves a plan and never answers an ask. The [`jidoka` skill](../../skills/jidoka/SKILL.md) says how a model uses it.

## Settings

`<root>/settings.json`, `boards.<id>.moveBoard`: the time the Settings switch "Jidoka moves the board" was turned on;
with no time, the scheduler never writes to that board's tracker. `boards.<id>.columns.<TEAM>.{start,review,merged}`: the
names of a team's columns, when the default choice is not the board's.

`clients.<account>.maxParallel`: how many Leads one client runs at once. The default is 3. A Lead
whose work order is `pr_open` takes a place. A Lead stopped on its account's limit takes none while the board has another
account with room; those free at most `maxParallel` places. `clients.<account>.autoIntake` and `clients.<account>.repos`: the auto
intake watch and the repos of the client; the Configurações page writes them.

`clients.<account>.onPrOpen.skill`: the skill a Lead of any repo of the client runs when it opens a pull request, given
as the `Post-PR skill:` line of its brief (`null`: none). A client with no `onPrOpen` key at all still gives its Leads the
older per-repo `repos.<repo basename>.onPrOpen.skill`, read only. It is read when the Lead starts: a skill saved later
does not reach a Lead that already runs.

## LaunchAgent

`dev.jidoka.runner.plist` is a template. From `dashboard/`, fill it and start it:

```sh
mkdir -p ~/claude-workflows/.runner
sed -e "s|__NODE__|$(command -v node)|" -e "s|__DASHBOARD__|$PWD|" -e "s|__PATH__|$PATH|" \
  -e "s|__WORKFLOWS__|$HOME/claude-workflows|g" runner/dev.jidoka.runner.plist \
  > ~/Library/LaunchAgents/dev.jidoka.runner.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.jidoka.runner.plist   # start; it starts again at login
```

The `PATH` must have `node`, `hc`, `herdr-app` and `gh`. Other variables (`JIDOKA_SECRETS`, `JIDOKA_BIN`) go under
`EnvironmentVariables` in the copied plist.

```sh
tail -f ~/claude-workflows/.runner/runner.log                                     # one line per action and per error
launchctl kickstart -k gui/$(id -u)/dev.jidoka.runner                             # restart
launchctl bootout gui/$(id -u)/dev.jidoka.runner                                  # stop
rm ~/Library/LaunchAgents/dev.jidoka.runner.plist                                 # uninstall, after the stop
```
