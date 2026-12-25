# qualflare-ai — Developer Guide (Claude Code, Codex, OpenCode, omp)

## What is this?

`qualflare-ai` is a Claude Code plugin for [Qualflare](https://qualflare.com), a test management and reporting platform. Users install it via the Claude Code plugin marketplace (or, for Codex and OpenCode, `npx github:Qualflare/qualflare-ai#v<version> install --host codex|opencode`; omp reads the marketplace file) and run `/qf-init` (`$qualflare:qf-init` in Codex, `@qf-init` in OpenCode) to set up their project.

## Plugin structure

```
qualflare-ai/
├── .claude-plugin/
│   ├── plugin.json          # Plugin manifest (name, version, description)
│   └── marketplace.json     # Marketplace listing
├── skills/
│   ├── qf-init/      # First-time setup (detection, test-state.md, hook opt-in)
│   │   ├── SKILL.md
│   │   └── references/
│   │       ├── framework-slugs.md   # 31 canonical slugs — keep in sync with Go source
│   │       └── arguments.md         # The one argument rule /qf-run, /qf-fix and /qf-update apply (slug first, then package path)
│   ├── qf-cover/  # Generate tests for changed source files
│   ├── qf-run/  # Run tests + qf <identifier> collect
│   ├── qf-fix/  # Fix failing tests from the last run, or from a launch (references/launch.md)
│   ├── qf-doctor/  # Health check: CLI, auth, config, drift
│   ├── qf-update/  # Refresh file counts in test-state.md
│   ├── qf-state/ # Inspect current state
│   └── qf-hook/  # Toggle the Stop-hook nudge (on|off)
├── hooks/
│   ├── hooks.json           # Registers the SessionStart context hook and the Stop hook
│   ├── session-start.mjs    # SessionStart: prints the `Qualflare context: {json}` line
│   ├── stop-hook.mjs        # Node script: reads transcript, suggests /qf-cover once per change set
│   ├── classify.mjs         # Nudge rules, shared with the omp extension
│   └── stop-hook.test.mjs, hooks-json.test.mjs   # Tests (node --test)
├── omp/                     # omp support (package.json "omp.extensions")
│   ├── qualflare.mjs        # Injects the Qualflare context line, end-of-session nudge
│   ├── lib.mjs              # Pure helpers (withContext context injection, omp edit parsing)
│   └── lib.test.mjs, qualflare.test.mjs
├── lib/                     # Host-neutral helpers shared by every adapter
│   ├── context.mjs          # Builds the `Qualflare context: {json}` line per host
│   ├── edits.mjs            # apply_patch / edit parsing; config.mjs reads .qualflare/config.json
│   ├── trivial.mjs          # isTrivialChange: the one trivial-edit rule every adapter uses
│   ├── state.mjs            # Per-session reminder state (Claude: <CLAUDE_CONFIG_DIR|~/.claude>/qualflare/sessions/)
│   ├── frontmatter.mjs      # SKILL.md frontmatter parsing incl. `>`/`|` block scalars (OpenCode skill registration)
│   ├── main.mjs             # isMain(): realpath-safe CLI entry guard for every script
│   ├── install/             # Installer logic: Codex skills+hooks, OpenCode plugin link, ownership record (+ file sha256s)
│   │   └── lock.mjs         # withLock: one installer at a time (<data>/.install.lock); record written before links and hooks
│   └── *.test.mjs, install/install.test.mjs
├── bin/qualflare-ai.mjs     # `install|uninstall --host codex|opencode`, `status`; `--host claude|omp` prints marketplace commands (package.json "bin")
├── codex/                   # Codex hook adapter (SessionStart context, PostToolUse edits, Stop reminder)
│   ├── hooks.mjs, state.mjs # state.mjs re-exports lib/state.mjs; state lives in $CODEX_HOME/qualflare/sessions/
│   └── *.test.mjs
├── opencode/                # OpenCode v2 plugin (package.json "exports": ".", "./tui", "./rpc")
│   ├── index.mjs, tui.mjs, rpc.mjs, lib.mjs
│   └── lib.test.mjs, index.test.mjs (setup() with a fake host ctx), tui.test.mjs (fake TUI context)
├── docs/host-contracts.md   # Evidence for every Codex/OpenCode/omp/Claude host contract
├── scripts/
│   ├── check-slugs.sh            # Verify framework-slugs.md matches the CLI's Go source
│   ├── slugs.mjs                 # Slug parity logic (Go source or `qf list-formats` output)
│   ├── validate-manifests.mjs    # plugin.json / marketplace.json checks (name, version sync, semver)
│   ├── check-skills.mjs          # Static checks on skill markdown
│   ├── check-qf-commands.mjs     # Probes every qf command/flag in skills against a built qf (--bin, --cli-dir) and checks markers and reserved names in the CLI source
│   ├── check-report-fixtures.sh  # qf validate every report fixture (needs qf)
│   ├── release.sh                # Release: guards, version + README pin bump, qfroot commit and annotated tag
│   ├── release-guards.mjs        # checkRelease (main, clean, up to date, tag absent, version greater) and bumpReadmePins
│   ├── run-tests.mjs             # `npm test`: finds every *.test.mjs itself and runs node --test on them
│   └── *.test.mjs                # node --test
└── tests/fixtures/reports/       # Real output of each /qf-run runner command
```

## How to update skills

1. Edit the relevant `SKILL.md`.
2. Run `node scripts/check-skills.mjs` and `npm test`.
3. Release with `bash scripts/release.sh <version>`. It first fetches `origin/main` and stops (`scripts/release-guards.mjs`) unless you are on `main`, the tree is clean (no untracked files either), `HEAD` is `origin/main`, the tag `v<version>` does not exist and `<version>` is greater than `package.json`'s. Then it runs the checks and `npm test`, bumps `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` and `package.json` together, rewrites every `github:Qualflare/qualflare-ai#v<semver>` install pin in `README.md` (and in `marketplace.json`, should it ever carry one), re-runs `validate-manifests.mjs`, and commits and tags (`git tag -a`) as qfroot through `-c` flags, whatever your git config says.
4. Push the commit and tag. Claude Code users who run `/plugin update qualflare` get the new version; Codex and OpenCode users re-run the installer with the new `#v<version>` tag.

### Skills, not commands

Every `/qf-*` entry point, including `qf-hook`, is a skill in `skills/<name>/SKILL.md`; put its `argument-hint` in the SKILL.md frontmatter. This repo has no `commands/` directory. **Never add a `commands/<name>.md` with the same name as a skill**: the command body loads in place of the skill, so a one-line "use the X skill" wrapper hides every instruction in the SKILL.md (this shipped in every release up to 0.18.0). `check-skills.mjs` fails on the collision. The plugin docs say to prefer `skills/` for new plugins.

### Rules `check-skills.mjs` enforces

- **Project paths:** skills are host-neutral. No host rewrites `${CLAUDE_PROJECT_DIR}`/`${CLAUDE_PLUGIN_ROOT}` any more, so never write them (or "Claude Code session") in skill text; `host-placeholder` fails on them. Every `SKILL.md` starts, right after its frontmatter, with the exact `PATHS_PREAMBLE` (exported from `scripts/check-skills.mjs`; `paths-preamble` fails otherwise). It tells the model to resolve `<project-root>` and `<qualflare-root>` from the `Qualflare context:` line each host injects (with a filesystem fallback) and to render skill invocations from the context's `invoke` pattern. Write paths as `<project-root>/...` and `<qualflare-root>/...`, and quote them in shell commands.
- **Tokens:** never ask for a token or API key in the chat (ask/provide/send/reply/enter/paste — only negated phrasing such as "never ask for the token" passes), and never hand one to `qf login` except at its hidden prompt: no second or quoted positional, no `QF_TOKEN=`, no pipe or `<` redirect into it. Tell the user to run `qf login <identifier>` in their own terminal.
- **Report formats:** each `/qf-run` runner must write the format its CLI parser reads (`PARSER_FORMAT` in the script, taken from `qualflare-cli/internal/adapters/parsers`), and must have a real fixture under `tests/fixtures/reports/` (see `tests/fixtures/README.md`). Each runner row, or the note it points at, must first `rm -f` its result file or `rm -rf` its result directory, so a runner that writes nothing cannot upload the previous run. Cypress's mochawesome `reportFilename=[name]` needs `overwrite=false`; JUnit reports are collected from every module (`find . -path '*/target/surefire-reports/...'`), never `cp target/surefire-reports/` alone. `unquoted-result-path`: a `<R>` or `<result-path>` result path in a fence or table row is quoted (`json:"<R>/x.json"`, `collect "<result-path>"`); one inside a quoted argument (`"reportDir=<R>/cypress,..."`) passes. CI runs `scripts/check-report-fixtures.sh`, which feeds each fixture to `qf validate --format <slug>`.
- **Uploads:** no hardcoded environment — `--environment`, `-e`, or `QF_ENVIRONMENT=` (the server 404s names the project lacks); classify `qf` failures by exit code (3 auth, 4 forbidden, 5 not found, 7 transient), never by stderr keywords; use the login-free `qf validate`, not `qf <identifier> validate` (in prose too). `stale-cli-claims` fails on the phrases `not user-configurable`, `hardcoded in the CLI`, ``read only by `qf login` `` and ``contains only `{schema_version` ``; skills quote the CLI's own stderr hints instead of describing its internals.
- **Argument modes:** a `/qf-x <placeholder>` in any skill must be declared in `qf-x`'s `argument-hint`.
- **Framework bullets:** `framework-bullets` fails when a ``- **`<slug>`**`` bullet under `**Framework selection:**` (qf-cover) names a slug that is not in `skills/qf-init/references/framework-slugs.md` (write `python`, not `pytest`).
- **Permissions:** `allowed-tools` pre-approves only exact command shapes the skill body runs. Claude Code limits a `Bash(...)` rule only by the words before its first `*`, and a `*` matches any text, spaces included, so a wildcard pattern names the command and ends in one ` *` or `:*`. `permission-wildcard` fails on a bare `Bash`, an unclosed `Bash(` and any `rm` pattern (deletes always prompt; the skill text validates the path); on a `*` anywhere else (`Bash(* --version)`, `Bash(FOO=* node *)`, `Bash(ls*)`); on a pattern that starts with a variable assignment (start with the program; a command that needs `NAME=value` in front prompts); on a prefix (the text before `:*` or ` *`) that, trailing options aside, is one program not in `SINGLE_WORD_PREFIXES` (`qf`, `pytest`, `./vendor/bin/phpunit`, `mkdir`), so `Bash(make:*)` and `Bash(node -e *)` fail; and on a prefix that ends at an environment runner from `ENV_RUNNERS` (`npx --no-install`, `bundle exec`, `sudo`, ...) or at a `FORBIDDEN_WILDCARD` program (`node`, `python`, `git`, `npm`, `npx`, `cd`, `cp`, `find`, ...). It reads every `allowed-tools` form (space- or comma-separated, a `[...]` flow list or a block list of `- Tool` lines) and fails on a key it reads no tool from; `permission-unused` fails when the pattern's literal prefix (the text before the first `*`) never appears in the body. `npx-install`: every `npx` in a code span or fence is `npx --no-install`, so a missing tool fails instead of being downloaded and run. **Accepted risk (owner decision):** `/qf-run` and `/qf-fix` pre-approve test runners by program (`go test`, `pytest`, `jest`, `vitest`, `mocha`, `cypress`, `playwright`, `wdio`, `bundle exec ...`) and `qf-cover` pre-approves `git diff` and `git status`; options after the program are not pinned (`go test -exec`, `pytest --basetemp`, `--outputFile`, `git diff --output`), so the lint cannot and does not try to catch them. Anyone who can plant an instruction in the repo, its test output or its reports can already put code in the tests these commands run, so pinning options buys nothing. README's Security section tells users to "review an unfamiliar repository before you run `/qf-run`".
- **Package paths:** `Path` values in `test-state.md` land inside double quotes of every `mkdir`, `rm` and runner command, so `/qf-run` Step 2 checks them first: safe characters only (letters, digits, `.` `_` `-` `/` `@` `+`, space), `realpath --` inside `<project-root>`, and `find -P "<project-root>/.qualflare" -type l` printing nothing. `realpath` and `find` are read-only and deliberately not pre-approved. `package-path-check` fails on a skill that removes `<R>` paths without those markers, or that reruns `/qf-run` Step 2 without naming its package-path check (`qf-fix` Step 5).
- **Repository content is data:** every skill but `qf-hook` carries, as its own paragraph right after the preamble, `DATA_RULE_OWNER` (qf-init, qf-update, qf-run, qf-cover: they write `.qualflare/`) or `DATA_RULE_FOREIGN` (every other skill: never edits `.qualflare/`), verbatim from `scripts/check-skills.mjs`; `data-rule` fails on a missing variant or on the other one.

## Keeping framework slugs in sync

`skills/qf-init/references/framework-slugs.md` mirrors the Go constants in:
```
qualflare-cli/internal/core/domain/models.go
```

**Run before every release:**
```bash
bash scripts/check-slugs.sh
```

It reads the CLI checkout named by `QF_CLI_DIR`, or the Astrais monorepo sibling
`qualflare-cli/`, and exits 1 if the first column of the Slug Reference Table (or the
globs table) differs from the CLI's `AllFrameworks()` in either direction. CI also
builds the CLI and compares against the real `qf list-formats` output
(`node scripts/slugs.mjs --list-formats <file>`), and runs weekly so new CLI slugs
turn it red without a plugin change.

**On every version bump:** the plugin version in `test-state.md` is written dynamically at `/qf-init` time by reading `<qualflare-root>/.claude-plugin/plugin.json` — no manual update required.

## Hosts and tested versions

Claude Code (2.1.284 in CI), Codex CLI (tested with 0.172.0–0.173.0; its managed app-server self-updates, so never claim one exact version), OpenCode 2.4.3 (v2 only; `opencode-ai@latest` is v1), omp as installed. macOS and Linux are tested; nothing has been run on Windows. The Codex/OpenCode installer exits 1 on Windows. Claude Code and omp install from their marketplaces: `install --host claude|omp` prints `MARKETPLACE_HELP` (`bin/qualflare-ai.mjs`, evidence C10/M7) and exits 1, and `scripts/docs.test.mjs` keeps README's commands equal to it. README's `## Platforms` section states this for users. Each host gets the same `Qualflare context:` line from `lib/context.mjs`, and skills read it instead of host placeholders. Agents never install or run Codex or OpenCode here; contracts come from `docs/host-contracts.md`.

## Testing locally

```bash
npm test   # scripts/run-tests.mjs: every *.test.mjs in the repo
node scripts/validate-manifests.mjs
node scripts/check-skills.mjs
claude plugin validate .
```

All tests must pass. `npm test` runs `scripts/run-tests.mjs`, which finds every `*.test.mjs` itself (no shell globs, so a new test directory is picked up without editing `package.json`) and skips `node_modules`, `.git`, `.worktrees`, `.superpowers` and `tests/fixtures`. Run one file with `node --test <file>`. `validate-manifests.mjs` fails when `plugin.json`, the
`marketplace.json` entry or `package.json` disagree on version (or a `package.json` `exports`/`bin` target is missing), so bump all three (`scripts/release.sh` does). `check-skills.mjs` fails on the skill-markdown defect classes it lists.

## How to test the plugin locally

From a scratch project directory:
```
/plugin marketplace add /absolute/path/to/qualflare-ai
/plugin install qualflare@qualflare
/qf-init
```

## Marker-block convention

Skills that write to user files use this marker format:
```
<!-- BEGIN qualflare-ai -->
...qualflare-managed content...
<!-- END qualflare-ai -->
```

Files whose comments start with `#` (`.gitignore`) use `# BEGIN qualflare-ai` / `# END qualflare-ai` lines with the same rules.

Never modify content outside these markers. The `qf-init` skill enforces this for the instructions-file (`CLAUDE.md` in Claude Code) updates and for the `.qualflare/results/` block in `<project-root>/.gitignore`.
