# Installation prompt

Install this repository as the user's cross-platform Claude Code workflow.
Complete the installation on Windows, macOS, or Linux without replacing
unrelated Claude Code state.

Repository:

```text
https://github.com/silveiralsv/jidoka.git
```

## Safety requirements

- Detect the operating system, shell, home directory, and `CLAUDE_CONFIG_DIR`
  before changing anything. Use `~/.claude` only when `CLAUDE_CONFIG_DIR` is
  unset.
- Never link, replace, delete, or move the entire Claude Code home directory.
- Do not modify authentication, history, logs, `settings.json`, memory, MCP
  settings, or unrelated agents and skills.
- Inspect every destination before creating a link.
- Leave a destination unchanged when it already resolves to the correct source.
- If a destination is a link into a `claude-dotfiles` checkout (the former
  name of this workflow), replace it with the new link without a backup, and
  report it as migrated.
- If `<CLAUDE_HOME>/skills/cto` is a link into this checkout or a
  `claude-dotfiles` checkout, remove it: that skill is now `jidoka`.
- If a destination exists and is any other file, directory, or link, explain
  the conflict and ask before moving it to a timestamped backup.
- Never discard local repository changes. If an existing checkout is dirty,
  use it without pulling and report that it was not updated.
- Use non-destructive Git operations only. Update a clean existing checkout
  with a fast-forward-only pull.

The user invoked this prompt to install this workflow. Do not request
confirmation for ordinary clone or link creation. Ask only when resolving an
existing conflicting destination or when elevated permissions are required.

## Locate the checkout

1. If the current working directory is this repository, use it.
2. Otherwise, look in common user development locations for an existing
   checkout whose `origin` identifies `silveiralsv/jidoka`, whether the remote
   uses HTTPS or SSH. Do not scan the entire home directory.
3. If none exists, clone it to `~/jidoka` on macOS/Linux or `$HOME\jidoka` on
   Windows.
4. Resolve and retain the checkout's absolute path for all link targets.

## Create only these links

Create parent directories when missing. Link individual files and skill
directories so existing user content remains available.

```text
<CLAUDE_HOME>/skills/orchestrated-development
  -> <checkout>/skills/orchestrated-development

<CLAUDE_HOME>/skills/jidoka
  -> <checkout>/skills/jidoka

<CLAUDE_HOME>/skills/auto-intake
  -> <checkout>/skills/auto-intake

<CLAUDE_HOME>/skills/ste-explain
  -> <checkout>/skills/ste-explain

<CLAUDE_HOME>/agents/opus-medium-paper-designer.md
  -> <checkout>/agents/opus-medium-paper-designer.md

<CLAUDE_HOME>/agents/opus-xhigh-tdd-expert.md
  -> <checkout>/agents/opus-xhigh-tdd-expert.md

<CLAUDE_HOME>/agents/opus-xhigh-implementer.md
  -> <checkout>/agents/opus-xhigh-implementer.md

<CLAUDE_HOME>/agents/opus-xhigh-evidence-verifier.md
  -> <checkout>/agents/opus-xhigh-evidence-verifier.md

<CLAUDE_HOME>/agents/sonnet-pr-writer.md
  -> <checkout>/agents/sonnet-pr-writer.md
```

`<CLAUDE_HOME>` is `CLAUDE_CONFIG_DIR` when set, otherwise `~/.claude`.

Optional: the `cto-board` Herdr mod, a live board pane for `/jidoka`. Create
this link only when `<HERDR_HOME>` exists. Apply the same conflict rules.

```text
<HERDR_HOME>/mods/cto-board
  -> <checkout>/herdr/mods/cto-board
```

`<HERDR_HOME>` is `HERDR_APP_HOME` when set, otherwise `~/.config/herdr-app`.

On macOS and Linux, use symbolic links.

On Windows, use PowerShell symbolic links. If Windows refuses link creation,
explain that Developer Mode or an elevated shell is required and request the
smallest necessary action. Do not silently copy files as a fallback because
copies would not stay synchronized with the repository.

## Check requirements

Do not install any of these. Report each one that is missing, with the
smallest platform-appropriate installation step.

- GitHub CLI (`gh`): pull requests, `pr-watch.sh`, and `worktree-sweep.sh`
  need it.
- The Paper MCP server: only the design step of front-end tickets needs it.
  If it is missing, report that the Lead will skip the design step.
- `JIDOKA_VAULT` (optional): the root of an Obsidian vault. When it is set,
  Leads write `goal.md` and `plan.md` there. Report whether it is set and
  whether the folder exists. `JIDOKA_LANGUAGE` (optional): `en` (default) or
  `pt-BR`, the language of their headings. Set both in the shell profile
  that the Leads' terminals load, for example `~/.zshenv`.
- herdr-core (`hc`): only the `jidoka` skill needs it. If it is missing, report
  that `/jidoka` will not work until herdr-core is installed.

## Validate

After installation:

1. Verify every link exists and resolves to the intended checkout source.
2. Parse all five subagent Markdown frontmatter blocks or otherwise confirm
   they are readable and declare a model: `opus` for the paper designer, the
   TDD expert, the implementer, and the verifier, `sonnet` for the
   pull-request writer.
3. Confirm the `orchestrated-development`, `jidoka`, `auto-intake`, and
   `ste-explain` skills each contain a readable `SKILL.md`.
4. When the `cto-board` link exists and `herdr-app` is on `PATH` or at
   `~/.local/bin/herdr-app`, run `herdr-app check <HERDR_HOME>/mods/cto-board`
   and confirm it passes.
5. Report created links, migrated links, unchanged correct links, backups,
   whether `gh` and `hc` are available, and blockers.
6. Tell the user to start a new Claude Code session so skills and subagents
   are reloaded.

Do not create a commit, push, or pull request in this repository unless the
user separately asks for publication.

## Dashboard (optional)

The dashboard in `dashboard/` is not linked into the Claude Code home. Run it
from the checkout only when the user asks for it. It needs Node.js 20 or later
and pnpm.

```sh
cd <checkout>/dashboard
pnpm install
pnpm build
pnpm start   # http://127.0.0.1:4400, loopback only
```

`pnpm dev` runs the same app in development mode. `pnpm test` runs its unit
tests.

Environment variables, all optional, read when a page loads:

- `JIDOKA_WORKFLOWS`: the folder of the state files (default
  `~/claude-workflows`).
- `JIDOKA_VAULT`: the Obsidian vault of goals and plans. Without it, the Plans
  tab shows a notice.
- `JIDOKA_CLAUDE_HOMES`: comma-separated Claude Code config folders to read
  transcripts from (default: every `~/.claude*` folder with a `projects/`
  folder).
- `JIDOKA_LANGUAGE`: `en` (default) or `pt-BR`, the language before the user
  picks one in the header.
- `JIDOKA_DASHBOARD_OWNER`: the Tailscale login (for example
  `user@example.com`) that may reply to a CTO from the dashboard, when it is
  served with `tailscale serve`. Other logins see the ask panel read only.
  Local access (`127.0.0.1` or `localhost`, no Tailscale headers) may always
  reply.
- `JIDOKA_HC`: the `hc` binary to run (default `hc` on the `PATH`).

The dashboard uses `hc` and `gh` when they exist. Without `hc`, it names each
CTO after its repository. Without `gh` or its login, the PRs tab shows a notice.
Its only write is `hc send` to a CTO terminal, when the owner replies to an ask.

