# Install

These are the steps to install jidoka on a Mac. Do them in order. You can also
give this file to Claude Code: it follows the same steps and the rules in
"Rules for an agent".

Repository:

```text
https://github.com/silveiralsv/jidoka.git
```

In the examples, the checkout is `/Users/dev/jidoka` and the accounts are
`~/.claude` and `~/.claude-acme`.

## 1. Requirements

Install what is missing. jidoka installs none of these.

- macOS. The scheduler runs as a LaunchAgent.
- Node.js 22 and pnpm.
- herdr-core, the `hc` command. Each session runs in a Herdr terminal.
- The Herdr app, with its `herdr-app` command on the `PATH`. jidoka opens and
  closes spaces and tabs with it.
- GitHub CLI (`gh`), logged in. The Leads open pull requests with it, and the
  scheduler reads their state.
- `git` and `lsof` (both come with macOS).
- Claude Code, with one config folder per account: `~/.claude`, and one
  `~/.claude-<name>` for each other account.
- Optional: Tailscale, to use the dashboard from your phone.
- Optional: the Paper MCP server, for the design step of front-end work.
- Optional: an Obsidian vault for the goals and the plans.

## 2. Get the checkout

```sh
git clone https://github.com/silveiralsv/jidoka.git ~/jidoka
```

With a checkout that you already have, update it with
`git pull --ff-only`. Do not pull when it has local changes.

## 3. Link the skills and the agents

Do this for each account folder, `<CLAUDE_HOME>` (`~/.claude`,
`~/.claude-acme`, and so on). Link each skill folder and each agent file.
Never link or replace the whole account folder.

```text
<CLAUDE_HOME>/skills/orchestrated-development  -> <checkout>/skills/orchestrated-development
<CLAUDE_HOME>/skills/auto-intake               -> <checkout>/skills/auto-intake
<CLAUDE_HOME>/skills/register-plan             -> <checkout>/skills/register-plan
<CLAUDE_HOME>/skills/jidoka                    -> <checkout>/skills/jidoka
<CLAUDE_HOME>/skills/ste-explain               -> <checkout>/skills/ste-explain
<CLAUDE_HOME>/agents/opus-high-planner.md            -> <checkout>/agents/opus-high-planner.md
<CLAUDE_HOME>/agents/opus-medium-paper-designer.md   -> <checkout>/agents/opus-medium-paper-designer.md
<CLAUDE_HOME>/agents/opus-xhigh-tdd-expert.md        -> <checkout>/agents/opus-xhigh-tdd-expert.md
<CLAUDE_HOME>/agents/opus-xhigh-implementer.md       -> <checkout>/agents/opus-xhigh-implementer.md
<CLAUDE_HOME>/agents/opus-xhigh-evidence-verifier.md -> <checkout>/agents/opus-xhigh-evidence-verifier.md
<CLAUDE_HOME>/agents/sonnet-pr-writer.md             -> <checkout>/agents/sonnet-pr-writer.md
```

For example:

```sh
mkdir -p ~/.claude-acme/skills ~/.claude-acme/agents
ln -s /Users/dev/jidoka/skills/orchestrated-development ~/.claude-acme/skills/orchestrated-development
ln -s /Users/dev/jidoka/skills/jidoka ~/.claude-acme/skills/jidoka
ln -s /Users/dev/jidoka/agents/opus-high-planner.md ~/.claude-acme/agents/opus-high-planner.md
```

Then start new Claude Code sessions, so that they load the skills and the
agents.

A model outside Claude Code needs no link: to register a project's plan,
it reads `skills/register-plan/SKILL.md` from the checkout.

The `jidoka` skill finds the checkout from its own link: the `pnpm jidoka`
CLI runs in `<checkout>/dashboard`. Link `skills/jidoka` at least in
`~/.claude`:

```sh
cd "$(dirname "$(readlink ~/.claude/skills/jidoka)")/../dashboard"
pnpm --silent jidoka status
```

The board is the status. The status of a ticket is its column on the
tracker board, and jidoka shows the stage of its work order beside it. The
board always wins: a ticket that the board finished, canceled, or gave to
another person ends its work order.

## 4. Environment variables

All are optional. The defaults suit one Mac with one workflows folder.

| Variable | What it sets | Default |
| --- | --- | --- |
| `JIDOKA_WORKFLOWS` | The folder of the state files. | `~/claude-workflows` |
| `JIDOKA_VAULT` | The Obsidian vault for `goal.md` and `plan.md`. | none: plain files in the work order's folder |
| `JIDOKA_LANGUAGE` | The language of the goal and plan headings, and of the dashboard before you pick one: `en` or `pt-BR`. | `en` |
| `JIDOKA_DASHBOARD_OWNER` | The Tailscale login that may write from another device, for example `dev@example.com`. | none: only this Mac may write |
| `JIDOKA_SECRETS` | The file of the Linear tokens. | `~/.config/jidoka/secrets.json` |
| `JIDOKA_BIN` | The checkout's `bin/` folder, where a session finds `jidoka-secret.mjs`. | `<dashboard>/../bin` |

Where to set them:

- `JIDOKA_WORKFLOWS`, `JIDOKA_VAULT` and `JIDOKA_LANGUAGE`: in the shell
  profile that every terminal loads, for example `~/.zshenv`. The sessions
  and the status line tap read them.
- All of them: in the environment of the dashboard (`pnpm start`) and of the
  scheduler (the LaunchAgent, step 7).

## 5. The status line tap

The dashboard shows the week limit of each account and the context of each
chat. Claude Code gives these numbers only to the status line command. The
tap `bin/jidoka-statusline.mjs` saves them to a file.

1. Copy the tap out of the checkout:

   ```sh
   mkdir -p ~/.config/jidoka
   cp /Users/dev/jidoka/bin/jidoka-statusline.mjs ~/.config/jidoka/
   ```

2. Open the status line script of each account: the command of
   `statusLine` in `<CLAUDE_HOME>/settings.json`, for example
   `~/.claude/scripts/statusline.sh`. Find the line that reads the JSON from
   standard input, for example `input=$(cat)`. Add ONE line after it:

   ```sh
   printf '%s' "$input" | node ~/.config/jidoka/jidoka-statusline.mjs &
   ```

   Use the name of your script's variable instead of `input`.

What it writes: one file per session,
`<workflows>/.usage/<account>/<session id>.json`, with the session's context
use, the account's 5-hour and week limits, the model and the folder. It
writes at most once a minute when nothing changes. It prints nothing and
always exits 0, so it cannot break your status line.

To undo: remove the line, then `rm ~/.config/jidoka/jidoka-statusline.mjs`.
You can delete `<workflows>/.usage` too.

Without the tap, the dashboard shows no limits and no context, and the
scheduler does not know when an account reaches its week limit.

## 6. The dashboard

```sh
cd /Users/dev/jidoka/dashboard
pnpm install
pnpm build
JIDOKA_DASHBOARD_OWNER=dev@example.com pnpm start   # http://127.0.0.1:4400
```

It listens only on `127.0.0.1`. Keep it running in a terminal or a Herdr tab.

To open it from your phone, publish it on your tailnet:

```sh
tailscale serve --bg 4400
```

`tailscale status` shows the address. Tailscale tells the dashboard who
sends each request. Only `JIDOKA_DASHBOARD_OWNER` and this Mac may write;
other devices of the tailnet see the pages read only. To stop it:
`tailscale serve reset`.

## 7. The scheduler

First, see what it would do. This run applies nothing and writes nothing:

```sh
cd /Users/dev/jidoka/dashboard
pnpm runner --once --dry-run
```

It prints one JSON line per action (`start_lead`, `close_session`,
`set_status`, `sweep_worktrees`) and per work order that waits. Read every
`start_lead` and `close_session` line before you go on.

Then install the LaunchAgent from the template
`dashboard/runner/dev.jidoka.runner.plist`:

```sh
mkdir -p ~/claude-workflows/.runner
sed -e "s|__NODE__|$(command -v node)|" -e "s|__DASHBOARD__|$PWD|" -e "s|__PATH__|$PATH|" \
  -e "s|__WORKFLOWS__|$HOME/claude-workflows|g" runner/dev.jidoka.runner.plist \
  > ~/Library/LaunchAgents/dev.jidoka.runner.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.jidoka.runner.plist
```

Run the `sed` line from `dashboard/`, in a shell whose `PATH` has `node`,
`hc`, `herdr-app` and `gh`. To give the scheduler another variable of
step 4, add it under `EnvironmentVariables` in the copied plist.

- Log: `~/claude-workflows/.runner/runner.log`, one line per action and per
  error.
- Stop: `launchctl bootout gui/$(id -u)/dev.jidoka.runner`.
- Restart: `launchctl kickstart -k gui/$(id -u)/dev.jidoka.runner`.

More in [dashboard/runner/README.md](./dashboard/runner/README.md).

## 8. The Linear token

In the dashboard, open Configurações, pick the client, and paste a Linear
personal API key in "Token de API do Linear". jidoka checks the key with
Linear, then saves it in `~/.config/jidoka/secrets.json` (or
`JIDOKA_SECRETS`). The folder has mode 700 and the file mode 600. The token is
never in `settings.json`, in the repository, or in a log. The screen shows
only its last 4 characters.

A read-only key is enough while "Jidoka moves the board" is off: jidoka
only reads the notifications, the tickets of the board with their columns,
and the ticket or project behind a pasted link. With the switch on for a
board, its key must also have write access: the scheduler moves each ticket
to the column of its stage.

Each session of that client gets the token as `LINEAR_API_KEY` when it
starts. The session reads it with `bin/jidoka-secret.mjs`, so the token is
never on a command line.

## Upgrading from v2

1. Stop every CTO session on this Mac first: close each tab of the old
   `/jidoka` coordinator (`hc ls` shows them with the label `role=cto`). Never run the scheduler
   next to a CTO session: both would start Leads.
2. Remove the old link `~/.config/herdr-app/mods/cto-board`: its target is
   gone. The old link `<CLAUDE_HOME>/skills/jidoka` now points to a new
   skill with the same name, which reads and operates the line and starts
   no Lead. Keep it, or make it again in step 3.
3. Update the checkout, link `opus-high-planner.md` (step 3), and do steps 5
   to 8.
4. The state files need no migration. The format did not change. Old files
   show on the dashboard as they are. An old CTO asks file
   (`CTO-<repo>/state.md`) stays where it is; it is not a work order.
5. Leads that run already keep working. A message they send to their CTO
   fails, but they still write their state files, and the scheduler reads
   only those.
6. A second machine can stay on v2. It reads the same state file format, and
   the scheduler never touches another machine's terminals.

## Upgrading from parents and children

A version whose state files have `shape:` and `parent:` needs a migration
once. Projects become plan records (`kind: plan`), and their tickets get
`plan:`. Follow "Migrating from parents and children" in
[docs/architecture.md](./docs/architecture.md). Link the new skill
`register-plan` (step 3).

## Rules for an agent

When Claude Code follows this file:

- Find `CLAUDE_CONFIG_DIR` and every `~/.claude*` account folder before you
  change anything.
- Never link, replace, delete or move a whole account folder. Do not change
  its authentication, history, `settings.json`, memory or MCP settings, or
  other agents and skills.
- Leave a link that already points to the right source as it is. When a
  destination is any other file, folder or link, explain the conflict and
  ask before you move it to a timestamped backup.
- Never discard local changes of the checkout. Use non-destructive Git
  operations only.
- Do not install requirements. Report each missing one with the smallest
  install step.
- Step 5 changes the user's status line script: show the line and ask
  before you add it.
- Steps 6 to 8 start processes and change the user's machine: do them only
  when the user asks.
- Do not commit, push or open a pull request in this repository.
