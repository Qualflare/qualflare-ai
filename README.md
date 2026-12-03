# qualflare

[![Phare badge](https://img.shields.io/endpoint?url=https%3A%2F%2Fstatus.qualflare.com%2Fshield-badges%2Fstatus.json&style=flat)](https://status.qualflare.com)
[![Phare badge](https://img.shields.io/endpoint?url=https%3A%2F%2Fstatus.qualflare.com%2Fshield-badges%2Favailability.json&style=flat)](https://status.qualflare.com)

> AI-powered test coverage, inside Claude Code, Codex, OpenCode and omp.

When Claude writes code in your project, it should also write the tests. Qualflare makes that the default: generate coverage for what you changed, run your test suite, fix what breaks, and report it all to your Qualflare dashboard — without switching context.

One-time setup, then just code.

## Quick start

Before you begin, install the [Qualflare CLI](#installing-the-qualflare-cli) — you'll authenticate per project from your shell with `qf login` once setup tells you which identifiers to use.

Using Codex, OpenCode or omp instead? See [Using it in Codex](#using-it-in-codex), [Using it in OpenCode](#using-it-in-opencode) and [Using it in omp](#using-it-in-omp).

Add the plugin to Claude Code:

```
/plugin marketplace add Qualflare/qualflare-ai
```

Install it in your current project:

```
/plugin install qualflare@qualflare
```

Run setup once in your project root:

```
/qf-init
```

That's it. `/qf-init` detects your tech stack, reads your package layout, derives a CLI identifier per package, and writes a state file so every future session starts with full context about your tests. At the end, it tells you exactly which `qf login <identifier>` commands to run in your terminal before your first `/qf-run`. It never asks for your token in the chat.

## What you can do

Every skill runs from your agent's chat — no config files. The table uses Claude Code's `/qf-...` spelling; see the host sections below for how each host invokes them (`$qualflare:qf-cover` in Codex, `@qf-cover` in OpenCode, `/skill:qf-cover` in omp).

| Command | When to use it |
|---------|----------------|
| `/qf-init` | Once, to set up a new project — detects frameworks, counts test files, and optionally enables the coverage nudge |
| `/qf-cover [path or glob]` | After writing code — generates tests for the source files you just changed |
| `/qf-run [slug, path, or report-path slug]` | When you're ready to verify — runs your test suite and uploads results to Qualflare. Pass a report file you produced yourself (e.g. `/qf-run zap-report.json zap`) to upload it directly |
| `/qf-fix [slug or path]` | When tests are red — analyzes the last run and patches your code until they pass |
| `/qf-doctor` | When something feels wrong — health check covering CLI, auth, config, slug drift, and file-count drift |
| `/qf-update [slug or path]` | When you've added test files — refreshes counts without re-running full setup |
| `/qf-state` | When you want to see what Qualflare knows — shows frameworks, file counts, and hook status |
| `/qf-hook on\|off` | Any time (still `/qf-hook` in Claude Code, now a skill) — toggle the end-of-session coverage nudge on or off |

## Using it in Codex

Codex CLI has no plugin install command, so a small installer registers the skills in `~/.agents/skills` and the hooks in `${CODEX_HOME:-~/.codex}/hooks.json`. It needs Node 20 or newer and runs on macOS and Linux.

```sh
npx --yes github:Qualflare/qualflare-ai#v0.23.0 install --host codex
```

The installer lists each hook it added. Codex does not run a hook until you trust it, so open Codex and review them in `/hooks` instead of accepting the one-keypress startup prompt blindly. Every upgrade changes the hook command, so Codex asks you to review again.

Trust the hooks **before** you run `$qualflare:qf-init`. Until they are trusted there is no Qualflare context in the session, and `$qualflare:qf-init` falls back to writing `CLAUDE.md`, which Codex does not read. (`$qualflare:qf-doctor` reports a "Session integration" warning when the context is missing.)

Invoke skills with a `$` mention: `$qualflare:qf-init`, `$qualflare:qf-cover`, `$qualflare:qf-run`, `$qualflare:qf-fix`, `$qualflare:qf-doctor`, `$qualflare:qf-update`, `$qualflare:qf-state`, `$qualflare:qf-hook on|off`. Codex lists them under the plugin namespace `qualflare:` — type `$qf` and pick from the popup. `$qualflare:qf-init` writes its project instructions to `AGENTS.md`.

Codex's default sandbox blocks network access, so the first upload in `$qualflare:qf-run` (`qf <identifier> collect`) needs you to approve running it outside the sandbox (or allow `qf` commands).

| Action | Command |
|--------|---------|
| Update | Run the install command with the new version tag, then re-trust the changed hooks in `/hooks` |
| Uninstall | `npx --yes github:Qualflare/qualflare-ai#v0.23.0 uninstall --host codex` |
| Check what is installed | `npx --yes github:Qualflare/qualflare-ai#v0.23.0 status` |

The installer only removes what it recorded as its own and never touches your Codex `config.toml` or trust settings. It stops before writing anything if a `qf-*` skill name is taken by something it did not install, if `hooks.json` is not valid JSON in the Codex shape, or if you edited one of its installed files (it names the file: restore or remove it, then run the installer again). If you change `CODEX_HOME` between installs, it removes its hooks from the old `hooks.json`.

## Using it in OpenCode

Qualflare supports OpenCode **2.4.3 or newer (v2 only)**. `opencode-ai@latest` on npm is still v1 and is not supported: if the `opencode` on your `PATH` reports version 1.x, the installer stops with "OpenCode 2.x required".

```sh
npx --yes github:Qualflare/qualflare-ai#v0.23.0 install --host opencode
```

This links the plugin into `${XDG_CONFIG_HOME:-~/.config}/opencode/plugins/qualflare-ai`. Then restart OpenCode's service (`opencode serve --service`): quit OpenCode and stop the background service first, because it keeps running after the TUI exits. Do this after every install or upgrade.

To invoke a skill, type `@` and pick `qf-cover` (or another `qf-*` skill) from the list. Typing `@qf-cover` on its own does not load the skill. Project instructions go to `AGENTS.md`.

| Action | Command |
|--------|---------|
| Update | Run the install command with the new version tag, then restart the service |
| Uninstall | `npx --yes github:Qualflare/qualflare-ai#v0.23.0 uninstall --host opencode` |
| Check what is installed | `npx --yes github:Qualflare/qualflare-ai#v0.23.0 status` |

Known limitation: the coverage reminder keeps its list of edited files in memory. If OpenCode unloads an idle plugin (after about 1 hour) or its service restarts, the reminder forgets the edits made before that point.

## Using it in omp

The same plugin works in [omp](https://omp.sh), which reads this repository's marketplace file:

```sh
omp plugin marketplace add Qualflare/qualflare-ai
omp plugin install qualflare@qualflare
```

Skills run as `/skill:qf-init`, `/skill:qf-run`, `/skill:qf-fix` and so on (omp also picks them when your request matches), and the hook toggle is `/skill:qf-hook on|off`. A small omp extension (`omp/qualflare.mjs`) tells the skills where the project and plugin live, and shows the coverage nudge as a notice when a turn ends, on the same rules as in Claude Code.

To give omp the Qualflare MCP tools as well, add the server with `/mcp add` (URL `https://api.qualflare.com/mcp`, type `http`), then sign in with `/mcp reauth <name>`.

## Tested hosts

This table lists what was checked on the real hosts for this release. Anything in the last column has not been verified and is not advertised.

| Host | Version | OS | Verified live | Not verified |
|------|---------|----|---------------|--------------|
| Claude Code | 2.1.284 | macOS | 2026-12-02, plugin loaded with `--plugin-dir` in headless sessions: `SessionStart` context on startup, resume, compaction and a new session; `/qf-init`, `/qf-state`, `/qf-cover`, `/qf-run` with upload, `/qf-fix` and rerun, `/qf-doctor`; the Stop reminder and `/qf-hook off`. `plugin validate` also runs in CI | The marketplace install itself was not re-run. The reminder repeats at every turn end until tests are written, as in 0.22.0 |
| Codex CLI | 0.172.0 (TUI and app-server) | macOS | 2026-12-03, in a temporary profile with the data directory behind a symlink: install and uninstall, hook trust in `/hooks`, context on startup, after compaction and in a new session, skills as `$qualflare:qf-*`, setup, coverage, run with upload, fix and rerun, doctor, the reminder once per edit set, `$qualflare:qf-hook off` | 0.173.x and later. Uploads need your approval to run outside Codex's sandbox |
| OpenCode | 2.4.3 (v2 only) | macOS | 2026-12-03, in a temporary profile without the Codex install: install and uninstall, the eight `@` skills listed once each, context including after compaction, setup, coverage, run with upload, fix and rerun, doctor, the reminder toast seen on screen after `write` edits, `qf-hook off` | The reminder after GPT models' `patch` edits (covered by the 2026-12-02 probe and unit tests). Running alongside the Codex install |
| omp | 19.4.1 | macOS | 2026-12-03, in an isolated profile: marketplace install from a local copy and uninstall, context line, the eight `/skill:qf-*` skills, setup, coverage, run with upload, fix and rerun, doctor, the end-of-turn nudge once per edit set, `/skill:qf-hook off` | Install from the GitHub marketplace |

Windows is not supported by the Codex and OpenCode installer. Hosted, IDE and desktop surfaces have not been tested.

## The coverage nudge

When enabled during `/qf-init`, a quiet nudge appears at the end of any session where you edited source files without touching the tests:

```
🔍 Qualflare: 3 source file(s) changed without test updates. Run /qf-cover to add coverage.
```

It only fires when something worth covering was changed — trivial edits, config files, and type definitions don't count. Toggle it any time with `/qf-hook off` (`$qualflare:qf-hook off` in Codex; in OpenCode pick `@qf-hook` from the `@` list and type `off`; `/skill:qf-hook off` in omp).

The reminder is passive and off by default. It never blocks the session, sends a prompt, runs tests or uploads anything, and it only appears at the end of a turn or session in which you edited source files without touching tests. Codex and OpenCode track edits made through their own edit tools (Codex `apply_patch`; OpenCode `write`, `edit` and `patch`); the wording points at that host's own invocation.

## Supported frameworks

If your tests run with any of these, Qualflare has you covered.

**Unit** — `jest` · `vitest` · `mocha` · `golang` · `python` (pytest) · `rspec` · `phpunit` · `testng`

**BDD** — `cucumber` · `karate`

**End-to-end** — `playwright` · `cypress` · `selenium` · `testcafe` · `maestro` · `xctest` · `espresso` · `detox` · `webdriverio` · `appium` · `flutter`

**API** — `newman` · `k6`

**Security** — `zap` · `trivy` · `snyk` · `sonarqube`

**Generic** — `junit` (any JUnit XML) · `ctrf` ([Common Test Report Format](https://ctrf.io) JSON) · `qualflare-json` (output of Qualflare's own reporters)

`/qf-run` runs `jest`, `mocha`, `python`, `golang`, `playwright`, `cypress`, `rspec`, `phpunit`, `junit` (Maven/Gradle) and `cucumber` for you, writing each in the report format the Qualflare CLI parses. Cypress reports are Mochawesome JSON, so add `mochawesome` as a dev dependency. For every other framework, produce the tool's report yourself and upload it with `/qf-run <report-path> <slug>`.

`/qf-init` records Vitest packages under the `jest` slug, which reads the same report. Multi-framework monorepos work too — `/qf-init` detects each workspace and tracks them separately.

## Requirements

Before running `/qf-init`, make sure you have:

- A supported host: [Claude Code](https://claude.ai/code), Codex CLI, OpenCode 2.4.3+ or [omp](https://omp.sh)
- **Qualflare CLI (`qf`)** — installed and on your PATH (see below)
- A Qualflare sign-in per identifier — `/qf-init` tells you which identifiers your project needs and prints the exact `qf login` commands to run.

### Authentication

Qualflare saves a sign-in per project locally. After `/qf-init` prints your identifiers, register each one **in your own terminal**:

```bash
qf login <identifier>
```

`qf login` opens your browser: sign in to Qualflare, pick the project and approve. On an SSH or remote machine, add `--no-browser`, open the link it prints on any device and paste the code at the hidden prompt. Don't paste tokens or codes into the agent chat (the chat is sent to the model and saved in the session transcript), and don't pass a token as a command-line argument (shell history and the process list keep it).

In a monorepo, each package gets its own identifier — run `qf login` once per package. Sign-ins live in `~/.config/qualflare/config.toml` after login and renew themselves; revoke one under Project Settings › Access Tokens › Connected apps. In CI, use a project access token in `QF_TOKEN` instead.

`QF_API_KEY` is no longer read by the CLI — remove it from your environment if you have it set.

### Installing the Qualflare CLI

**macOS / Linux — Homebrew:**

```bash
brew install qualflare/tap/qf
```

**All platforms — binary download:**

Download the pre-built binary for your OS from [github.com/Qualflare/qualflare-cli/releases](https://github.com/Qualflare/qualflare-cli/releases), extract it, and place `qf` somewhere on your PATH.

**Docker:**

```bash
docker pull ghcr.io/qualflare/qf:latest
```

Verify the install with `qf version`. `/qf-run` will not continue until `qf` is on your PATH.

### Environments

`/qf-run` uploads to the environment named by `QF_ENVIRONMENT` if you set it, and otherwise to `development`, which every Qualflare project starts with. Qualflare rejects an environment name your project doesn't have.

## When something's off

Run `/qf-doctor` first. It checks the things that break most often:

- Is `qf` installed and available on your PATH?
- Is each package's identifier configured locally (`qf projects` lists them)?
- Is your `test-state.md` still current, or has the project drifted since setup?
- Do the framework slugs in the plugin match the installed CLI?

Most issues are a missing CLI or a missing `qf login`. Fix what the doctor flags and re-run.

## How it stores state

`/qf-init` creates a `.qualflare/` directory in your project root:

```
.qualflare/
├── test-state.md    # framework + file-count context — commit this
├── config.json      # hook preference — commit this
└── results/         # raw test-runner output uploaded by qf collect — gitignore this
```

Add `.qualflare/results/` to your `.gitignore`. The other two files are meant to be committed — they give every session the context it needs without running setup again.

## Updating

Claude Code — pull the latest version at any time:

```
/plugin update qualflare
```

Codex and OpenCode: re-run the installer with the new version tag (see their sections above). omp: see `omp plugin --help` (the `upgrade` action).

To remove it, run `/plugin uninstall qualflare@qualflare` in Claude Code or the `uninstall` action of `omp plugin` in omp (`omp plugin --help`; `omp plugin list` shows the installed name).

## Contributing

Bug reports and pull requests are welcome — open an issue at [github.com/Qualflare/qualflare-ai/issues](https://github.com/Qualflare/qualflare-ai/issues).

For development notes — how to test the hook, how to add a new framework, how to cut a release — see [`CLAUDE.md`](./CLAUDE.md).

## License

Licensed under the [Apache License 2.0](LICENSE).

---

[Qualflare](https://qualflare.com) · [Docs](https://qualflare.com/docs) · [CLI releases](https://github.com/Qualflare/qualflare-cli/releases) · [Issues](https://github.com/Qualflare/qualflare-ai/issues) · [Changelog](https://github.com/Qualflare/qualflare-ai/releases)
