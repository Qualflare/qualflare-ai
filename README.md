# qualflare

[![Phare badge](https://img.shields.io/endpoint?url=https%3A%2F%2Fstatus.qualflare.com%2Fshield-badges%2Fstatus.json&style=flat)](https://status.qualflare.com)
[![Phare badge](https://img.shields.io/endpoint?url=https%3A%2F%2Fstatus.qualflare.com%2Fshield-badges%2Favailability.json&style=flat)](https://status.qualflare.com)

> AI-powered test coverage in Claude Code, Codex CLI, OpenCode and omp.

When your coding agent writes code, it should also write the tests. Qualflare makes that the default. It generates coverage for what you changed, runs your test suite, fixes what breaks and reports the results to your Qualflare dashboard, all from your agent's chat. The same skills run in all four agents.

One-time setup, then just code.

## How it works

1. **`qf-init`**, once per project. It detects your tech stack, reads your package layout, derives one CLI identifier per package and writes a state file, so every later session starts with context about your tests. At the end it prints the `qf login <identifier>` commands to run in your terminal. It never asks for your token in the chat.
2. **`qf-cover`** after you write code. It adds tests for the source files you changed.
3. **`qf-run`** when you're ready to verify. It runs your tests and uploads the results to Qualflare.
4. **`qf-fix`** when tests are red. It patches your code until they pass.

Each host spells skill names its own way, for example `/qf-cover` or `$qualflare:qf-cover`. See [Skills](#skills).

## Before you start

You need a supported host ([Claude Code](https://claude.ai/code), Codex CLI, OpenCode 2.4.3+ or [omp](https://omp.sh)) and the Qualflare CLI, `qf`, on your PATH.

**Install `qf`.** Pick one:

```bash
# macOS / Linux: Homebrew
brew install qualflare/tap/qf

# Docker
docker pull ghcr.io/qualflare/qf:latest
```

Or download the pre-built binary for your OS from [github.com/Qualflare/qualflare-cli/releases](https://github.com/Qualflare/qualflare-cli/releases), extract it and put `qf` on your PATH. Check the install with `qf version`. `qf-run` will not continue until `qf` is on your PATH.

**Sign in, in your own terminal.** Qualflare saves a sign-in per project locally. After `qf-init` prints your identifiers, register each one:

```bash
qf login <identifier>
```

`qf login` opens your browser: sign in to Qualflare, pick the project and approve. On an SSH or remote machine, add `--no-browser`, open the link it prints on any device and paste the code at the hidden prompt.

- Don't paste tokens or codes into the agent chat. The chat is sent to the model and saved in the session transcript.
- Don't pass a token as a command-line argument. Shell history and the process list keep it.

In a monorepo, each package gets its own identifier, so run `qf login` once per package. Sign-ins live in `~/.config/qualflare/config.toml` and renew themselves. Revoke one under Project Settings > AI Harness & MCP > Connected Apps. In CI, put a project access token in `QF_TOKEN` instead.

`QF_API_KEY` is no longer read by the CLI. Remove it from your environment if you have it set.

## Install

Pick your host. Every block has the same parts: install, run a skill, update, uninstall, and notes for that host. After installing, run `qf-init` once in your project root (in Codex, after trusting its hooks in `/hooks`).

Codex CLI and OpenCode share a small installer, run with `npx`. It needs Node 20 or newer and runs on macOS and Linux.

### Claude Code

**Install**

```
/plugin marketplace add Qualflare/qualflare-ai
/plugin install qualflare@qualflare
```

**Run a skill:** `/qf-init`, `/qf-cover`, `/qf-run` and so on.

**Update:** `/plugin update qualflare`

**Uninstall:** `/plugin uninstall qualflare@qualflare`

**Good to know**

- The reminder toggle is a skill now, still invoked as `/qf-hook`.

### Codex CLI

**Install**

The supported Codex install is the installer below, which registers the skills in `~/.agents/skills` and the hooks in `${CODEX_HOME:-~/.codex}/hooks.json`. Codex also has plugin marketplaces; this repository's marketplace file is written for Claude Code and omp, and installing it as a Codex plugin is not supported or tested.

```sh
npx --yes github:Qualflare/qualflare-ai#v0.26.0 install --host codex
```

The installer lists each hook it added.

Then open Codex and trust the hooks in `/hooks`. Codex does not run a hook until you trust it, so review them there instead of accepting the one-keypress startup prompt blindly. Do this **before** you run `$qualflare:qf-init`. Until the hooks are trusted there is no Qualflare context in the session, and `$qualflare:qf-init` falls back to writing `CLAUDE.md`, which Codex does not read. (`$qualflare:qf-doctor` warns about this under "Session integration".)

**Run a skill:** `$qualflare:qf-init`, `$qualflare:qf-cover` and so on. Codex lists the skills under the plugin namespace `qualflare:`, so type `$qf` and pick from the popup.

**Update:** run the install command with the new version tag, then restart any open Codex session and re-trust the hooks in `/hooks`. Every upgrade changes the hook command, so Codex asks you to review them again. An open session keeps running the previous version's hook command until you restart it, so the installer keeps the previous version installed until your next install (or uninstall).

**Uninstall:** `npx --yes github:Qualflare/qualflare-ai#v0.26.0 uninstall --host codex`

To see what is installed: `npx --yes github:Qualflare/qualflare-ai#v0.26.0 status`

**Good to know**

- Codex's default sandbox blocks network access. The first upload in `$qualflare:qf-run` (`qf <identifier> collect`) needs you to approve running it outside the sandbox, or to allow `qf` commands.
- The installer only removes what it recorded as its own, and never touches your Codex `config.toml` or trust settings. It stops before writing anything if a `qf-*` skill name is taken by something it did not install, if `hooks.json` is not valid JSON in the Codex shape, or if you edited one of its installed files. It names the file: restore or remove it, then run the installer again.
- If you change `CODEX_HOME` between installs, the installer removes its hooks from the old `hooks.json`.
- The installer reads and writes only `hooks.json`; hooks you declare in an inline `[hooks]` table in `config.toml` are a separate layer it never sees, so do not copy the Qualflare hooks there as well, or they are declared twice.
- Before each change to `hooks.json` the installer saves a copy next to it (`hooks.json.qualflare-backup-<time>`). It keeps the newest two, and uninstall lists the ones it left so you can delete them.
- To give Codex the Qualflare MCP tools as well, run `codex mcp add qualflare --url https://api.qualflare.com/mcp`, then `codex mcp login qualflare` to sign in (on a machine without a browser add `--no-browser` and paste the redirect URL back). On the approval page, tick **Allow changes** only if the agent should change data.

### OpenCode

**Install**

Qualflare supports OpenCode **2.4.3 or newer (v2 only)**. `opencode-ai@latest` on npm is still v1 and is not supported: if the `opencode` on your PATH reports an older version (1.x, or 2.x before 2.4.3), the installer stops with "OpenCode 2.4.3 or newer is required".

```sh
npx --yes github:Qualflare/qualflare-ai#v0.26.0 install --host opencode
```

This links the plugin into `${XDG_CONFIG_HOME:-~/.config}/opencode/plugins/qualflare-ai`. Then restart OpenCode's service (`opencode serve --service`): quit OpenCode and stop the background service first, because it keeps running after the TUI exits. Do this after every install or upgrade.

**Run a skill:** type `@` and pick `qf-cover` (or another `qf-*` skill) from the list. Typing `@qf-cover` on its own does not load the skill.

**Update:** run the install command with the new version tag, then restart the service.

**Uninstall:** `npx --yes github:Qualflare/qualflare-ai#v0.26.0 uninstall --host opencode`

To see what is installed: `npx --yes github:Qualflare/qualflare-ai#v0.26.0 status`

**Good to know**

- The installer does not read `OPENCODE_CONFIG_DIR`: it always links the plugin into `${XDG_CONFIG_HOME:-~/.config}/opencode/plugins/`. OpenCode reads plugins only from `OPENCODE_CONFIG_DIR` when that is set, so the plugin does not load; unset it to use Qualflare.
- The coverage reminder keeps its list of edited files in memory. If OpenCode unloads an idle plugin (after about 1 hour) or its service restarts, the reminder forgets the edits made before that point.
- To give OpenCode the Qualflare MCP tools as well, run `opencode mcp add qualflare --global --url https://api.qualflare.com/mcp`, then `opencode mcp auth qualflare` to sign in; `opencode mcp list` shows the state. On the approval page, tick **Allow changes** only if the agent should change data.

### omp

**Install**

[omp](https://omp.sh) reads this repository's marketplace file:

```sh
omp plugin marketplace add Qualflare/qualflare-ai
omp plugin install qualflare@qualflare
```

**Run a skill:** `/skill:qf-init`, `/skill:qf-cover` and so on. omp also picks a skill when your request matches it.

**Update:** the `upgrade` action of `omp plugin` (see `omp plugin --help`).

**Uninstall:** the `uninstall` action of `omp plugin`. `omp plugin list` shows the installed name.

**Good to know**

- A small omp extension (`omp/qualflare.mjs`) tells the skills where the project and plugin live, and shows the coverage reminder when a turn ends.
- The reminder counts edits made through `write`, `edit` (every edit mode) and `ast_edit`. Edits a `task` subagent makes are not counted, because omp does not report them to the extension. If the extension cannot tell which files an edit changed, it says once per session that the reminder may be missing.
- To give omp the Qualflare MCP tools as well, run `/mcp add` and add `qualflare` as an `http` server at `https://api.qualflare.com/mcp`, then run `/mcp reauth qualflare` to sign in. Instead of the prompts you can put `{"mcpServers":{"qualflare":{"type":"http","url":"https://api.qualflare.com/mcp"}}}` in `~/.omp/agent/mcp.json` and run `/mcp reload`. On the approval page, tick **Allow changes** only if the agent should change data.

## Skills

Every skill runs from your agent's chat. There are no config files to edit.

| Skill | When to use it | Arguments |
|-------|----------------|-----------|
| `qf-init` | Once, to set up a project. Detects frameworks, counts test files and optionally turns on the coverage reminder | none |
| `qf-cover` | After writing code. Reads what your tests check and writes the missing ones for the source files you just changed. Or paste requirements, or name a text file that has them, to see which ones have a test | `[path, glob or requirements]` |
| `qf-run` | When you're ready to verify. Runs your test suite and uploads the results to Qualflare. To upload a report file you produced yourself, pass it with its slug, e.g. `qf-run zap-report.json zap`. An Xcode `.xcresult` bundle needs no slug | `[slug, path, or report-path slug]` |
| `qf-fix` | When tests are red. Analyzes the last run and patches your code until the tests pass. For tests that failed somewhere else, such as in CI, pass the launch number: `qf-fix 42` | `[launch number] [slug or path]` |
| `qf-doctor` | When something feels wrong. Checks the CLI, auth, config, slug drift and file-count drift | none |
| `qf-update` | When you've added test files. Refreshes the counts without re-running setup | `[slug or path]` |
| `qf-state` | When you want to see what Qualflare knows. Shows frameworks, file counts and hook status | none |
| `qf-hook` | Any time. Turns the [coverage reminder](#coverage-reminder) on or off | `on\|off` |

How each host invokes a skill, and where `qf-init` writes the project instructions:

| Host | Example | Instructions file |
|------|---------|-------------------|
| Claude Code | `/qf-cover` | `CLAUDE.md` |
| Codex CLI | `$qualflare:qf-cover` (type `$qf` and pick from the popup) | `AGENTS.md` |
| OpenCode | `@qf-cover`, picked from the `@` list | `AGENTS.md` |
| omp | `/skill:qf-cover` | `CLAUDE.md` |

## Coverage reminder

The reminder is off by default. `qf-init` offers to turn it on. Once on, it appears at the end of a turn or session in which you edited source files without touching the tests:

```
🔍 Qualflare: 3 source file(s) changed without test updates. Run /qf-cover to add coverage.
```

The wording uses your host's own skill syntax. Trivial edits, config files and type definitions don't count. Claude Code and omp read the edits from the session itself. Codex and OpenCode track edits made through their own edit tools: Codex `apply_patch`, and OpenCode `write`, `edit` and `patch` (the `patch` path, used by GPT models, is not verified live yet; see [Tested hosts](#tested-hosts)).

The reminder is passive. It never blocks the session, sends a prompt, runs tests or uploads anything.

| Host | How it shows | Turn it on or off |
|------|--------------|-------------------|
| Claude Code | A Stop hook message, once per change set | `/qf-hook on\|off` |
| Codex CLI | A hook message | `$qualflare:qf-hook on\|off` |
| OpenCode | A toast | Pick `@qf-hook` from the `@` list, then type `on` or `off` |
| omp | A notice when a turn ends | `/skill:qf-hook on\|off` |

## Supported frameworks

If your tests run with any of these, Qualflare has you covered.

**Unit:** `jest` · `vitest` · `mocha` · `golang` · `python` (pytest) · `rspec` · `phpunit` · `testng`

**BDD:** `cucumber` · `karate`

**End-to-end:** `playwright` · `cypress` · `selenium` · `testcafe` · `maestro` · `xctest` · `espresso` · `detox` · `webdriverio` · `appium` · `flutter`

**API:** `newman` · `k6`

**Security:** `zap` · `trivy` · `snyk` · `sonarqube`

**Generic:** `junit` (any JUnit XML) · `ctrf` ([Common Test Report Format](https://ctrf.io) JSON) · `qualflare-json` (output of Qualflare's own reporters)

`qf-run` runs `jest`, `mocha`, `python`, `golang`, `playwright`, `cypress`, `rspec`, `phpunit`, `junit` (Maven/Gradle) and `cucumber` for you, writing each in the report format the Qualflare CLI parses. Cypress reports are Mochawesome JSON, so add `mochawesome` as a dev dependency. For every other framework, produce the tool's report yourself and upload it with `qf-run <report-path> <slug>`. An Xcode result bundle needs no slug: `qf-run TestResults.xcresult`, with `qf` 0.9.4 or later on a Mac with Xcode 16 or later.

`qf-init` records Vitest packages under the `jest` slug, which reads the same report. Multi-framework monorepos work too: `qf-init` detects each workspace and tracks them separately.

## Project state

`qf-init` creates a `.qualflare/` directory in your project root:

```
.qualflare/
├── test-state.md    # framework and file-count context (commit)
├── config.json      # hook preference (commit)
└── results/         # raw test-runner output uploaded by qf collect (gitignored)
```

`qf-init` adds `.qualflare/results/` to your `.gitignore`, between `# BEGIN qualflare-ai` and `# END qualflare-ai` lines; it never changes the lines outside them. Commit the other two files: they give every session the context it needs without running setup again.

`qf-run` uploads to the environment named by `QF_ENVIRONMENT` if you set it, and otherwise to `development`, which every Qualflare project starts with. Qualflare rejects an environment name your project doesn't have.

## Security

`/qf-run` and `/qf-fix` pre-approve test runners by program (`go test`, `pytest`, `jest`, `vitest`, `mocha`, `cypress`, `playwright`, `wdio`, `bundle exec ...`), and `qf-cover` pre-approves `git diff` and `git status`. The skills' `allowed-tools` pin the program, not what follows it, so options after the program are not pinned: for example `go test -exec`, `pytest --basetemp`, `--outputFile` or `git diff --output` would run without a prompt. We accept this. Anyone who can plant an instruction in your repository, its test output or its reports can already put code in the tests these commands run, so pinning every option would add prompts without closing that door. Deletes (`rm`) are never pre-approved, and `/qf-run` checks package paths before it builds a command from them. `/qf-run`, `/qf-fix` and `/qf-doctor` also check each project identifier before using it in a command, and `/qf-run` passes the branch name only when it has nothing but letters, digits, `.`, `_`, `/` and `-`.

If you did not write the repository, review an unfamiliar repository before you run `/qf-run`: read its tests, its test configuration and its CI files first.

## Troubleshooting

Run `qf-doctor` first. It checks the things that break most often:

- Is `qf` installed and on your PATH?
- Is each package's identifier configured locally (`qf projects` lists them)?
- Is your `test-state.md` still current, or has the project drifted since setup?
- Do the framework slugs in the plugin match the installed CLI?

Most issues are a missing CLI or a missing `qf login`. Fix what the doctor flags and run it again.

## Platforms

macOS and Linux are tested. The Codex and OpenCode installer stops on Windows (`Windows is not supported yet`). Claude Code and omp install through their own marketplaces, so the installer is not involved; the hook commands quote their paths, but nothing here has been run on Windows.

If you run the installer with `--host claude` or `--host omp`, it prints that host's marketplace commands (shown under [Install](#install)) and exits without changing anything.

## Tested hosts

What was checked on the real hosts for this release. Anything in the last column has not been verified live on that host yet.

| Host | Version tested | Date | Not verified yet |
|------|----------------|------|------------------|
| Claude Code | 2.1.284 | 2026-12-02 | Marketplace install (the run loaded the plugin from a local directory); the once-per-change-set reminder, added after this run |
| Codex CLI | 0.172.0 (app-server updated itself to 0.173.0 during the run) | 2026-12-03 | Versions newer than 0.173.0; Codex plugin marketplace |
| OpenCode | 2.4.3 (v2 only) | 2026-12-03 | The reminder after GPT models' `patch` edits; running alongside the Codex install |
| omp | 19.4.1 | 2026-12-03 | Install from the GitHub marketplace (the run used a local copy) |

On all four hosts, on macOS, the run covered setup, coverage, run with upload, fix and rerun, doctor, and the reminder and its toggle. Codex CLI, OpenCode and omp also ran install and uninstall. Full detail is in the [v0.23.0 release notes](https://github.com/Qualflare/qualflare-ai/releases/tag/v0.23.0).

Hosted, IDE and desktop surfaces have not been tested.

## Contributing

Bug reports and pull requests are welcome. Open an issue at [github.com/Qualflare/qualflare-ai/issues](https://github.com/Qualflare/qualflare-ai/issues).

For development notes (how to test the hook, how to add a new framework, how to cut a release), see [`CLAUDE.md`](./CLAUDE.md).

## License

Licensed under the [Apache License 2.0](LICENSE).

---

[Qualflare](https://qualflare.com) · [Docs](https://qualflare.com/docs) · [CLI releases](https://github.com/Qualflare/qualflare-cli/releases) · [Issues](https://github.com/Qualflare/qualflare-ai/issues) · [Changelog](https://github.com/Qualflare/qualflare-ai/releases)
