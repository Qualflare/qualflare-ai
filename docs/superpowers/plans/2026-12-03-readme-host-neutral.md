# Host-neutral README Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite `README.md` so Claude Code, Codex CLI, OpenCode and omp are equal first-class hosts, keeping every current fact exactly once.

**Architecture:** One README with a neutral pitch, then prerequisites, then four install blocks of the same shape, then a neutral skills table with a per-host syntax table, then shared reference sections and a compact tested-hosts table. `scripts/docs.test.mjs` pins the new table shape.

**Tech Stack:** Markdown and the Node test runner (`node --test`).

**Spec:** `docs/superpowers/specs/2026-12-03-readme-host-neutral-design.md`

## Global Constraints

- Hosts are always listed in this order: Claude Code, Codex CLI, OpenCode, omp.
- Install commands keep the `#v0.23.0` pin, exactly as today.
- Per-host skill syntax, verbatim:
  - Claude Code `/qf-cover`
  - Codex `$qualflare:qf-cover` (type `$qf` and pick from the popup)
  - OpenCode `@qf-cover`, which must be picked from the `@` list
  - omp `/skill:qf-cover`
- Instructions file: `CLAUDE.md` for Claude Code and omp, `AGENTS.md` for Codex and OpenCode.
- Make no claim beyond what was verified live. These stay "not verified yet":
  - the Claude Code marketplace install
  - the OpenCode reminder after GPT `patch` edits
  - OpenCode running alongside the Codex install
  - omp installed from the GitHub marketplace
  - Windows, and hosted/IDE/desktop surfaces
- The Codex tested version reads: TUI 0.172.0, with the managed app-server going 0.172.0 → 0.173.0 during the run (2026-12-03).
- Tested-hosts table header, verbatim: `| Host | Version tested | Date | Not verified yet |`.
- Never tell users to paste tokens or codes into the chat. Keep the `qf login` safety guidance word for word in substance.
- Commits are authored and committed as Qualflare Root <336645545+qfroot@users.noreply.github.com>, with no AI trailers.

## Review Focus

- **A fact silently dropped.** Every bullet of the Task 1 fact checklist must appear in the new README. The reviewer checks the list against it.
- **Host syntax drift.** Any `$qf-` without `qualflare:` for Codex, or a typed `@qf-…` presented as enough for OpenCode, is a bug.
- **Over-claiming.** A sentence elsewhere in the README that advertises an item from the "not verified yet" column.
- **Broken in-page anchors.** Every `](#…)` link must match a heading in the new README.
- **The `qf-doctor` fix text** ("Codex/OpenCode: see README") must still find install instructions under a heading that names those hosts.

---

### Task 1: Rewrite README.md and its docs test

**Files:**
- Modify: `README.md` (full rewrite)
- Modify: `scripts/docs.test.mjs:21-32` (the tested-hosts test)

**Interfaces:**
- Consumes: the current `README.md` at `cc1b4eb`, the source of every fact.
- Produces: README headings, in this order:
  - `## How it works`
  - `## Before you start`
  - `## Install`, with `### Claude Code`, `### Codex CLI`, `### OpenCode`, `### omp`
  - `## Skills`
  - `## Coverage reminder`
  - `## Supported frameworks`
  - `## Project state`
  - `## Troubleshooting`
  - `## Tested hosts`
  - `## Contributing`
  - `## License`

- [ ] **Step 1: Write the failing test.** Replace the tested-hosts test in `scripts/docs.test.mjs` with `test('README tested-hosts table: dated rows, hosts in order, something not verified', …)`. Keep its section-slicing helper. Assert:
  - `header` deepEquals `['Host', 'Version tested', 'Date', 'Not verified yet']`
  - `body.map(r => r[0])` deepEquals `['Claude Code', 'Codex CLI', 'OpenCode', 'omp']`
  - each row: `row[2]` matches `/^\d{4}-\d{2}-\d{2}/` and `row[3]` is non-empty

  Add `test('README install sections exist for every host in order', …)`. It asserts that the indices of `'### Claude Code'`, `'### Codex CLI'`, `'### OpenCode'` and `'### omp'` all fall after `'## Install'`, appear in that order, and come before `'## Skills'`.

  Add `test('README in-page anchors resolve', …)`. It collects every `](#x)` link, and every heading slug (lowercase, strip characters other than `[a-z0-9 -]`, spaces become `-`), and asserts each link is in the slug set.

- [ ] **Step 2: Run** `node --test scripts/docs.test.mjs`. Expected: FAIL on the header assertion and the install-sections test.

- [ ] **Step 3: Rewrite `README.md`** to the spec's structure (spec section "Structure"), using the headings above. Each host block under `## Install` has the same bold sub-labels: **Install**, **Run a skill**, **Update**, **Uninstall**, **Good to know**.

  The tested-hosts rows, verbatim cells:
  - **Claude Code** | `2.1.284` | `2026-12-02` | Marketplace install (the run loaded the plugin from a local directory); the reminder repeats at every turn end until tests are written, as in 0.22.0
  - **Codex CLI** | `0.172.0 (app-server updated itself to 0.173.0 during the run)` | `2026-12-03` | Versions newer than 0.173.0. The sandbox approval note belongs in the Codex install block, not here.
  - **OpenCode** | `2.4.3 (v2 only)` | `2026-12-03` | The reminder after GPT models' `patch` edits; running alongside the Codex install
  - **omp** | `19.4.1` | `2026-12-03` | Install from the GitHub marketplace (the run used a local copy)

  Under the table, add one line: all four hosts ran setup, coverage, run with upload, fix and rerun, doctor, the reminder and its toggle, and uninstall, on macOS. Link the full detail to `https://github.com/Qualflare/qualflare-ai/releases/tag/v0.23.0`. Then add the Windows and hosted/IDE/desktop line.

  **Fact checklist.** Each item must survive somewhere:
  - The status badges and the footer links (Qualflare, Docs, CLI releases, Issues, Changelog)
  - `qf-init` behaviour: detects the stack, the package layout, one identifier per package, the state file, and prints the `qf login` commands without asking for a token in chat
  - The full skill table rows and their arguments, including report-upload mode (`qf-run zap-report.json zap`)
  - Codex:
    - the installer locations (`~/.agents/skills`, `${CODEX_HOME:-~/.codex}/hooks.json`)
    - Node 20+, macOS and Linux
    - trust hooks in `/hooks` before `qf-init` (otherwise it writes `CLAUDE.md`, and the doctor warns)
    - re-trust after every upgrade
    - the `qualflare:` namespace
    - the sandbox approval for uploads
    - the update, uninstall and status commands
    - the installer's safety behaviour: it removes only its own files, never touches `config.toml`, stops on a name conflict, invalid `hooks.json` or edited files, and cleans up an old `CODEX_HOME`
  - OpenCode:
    - 2.4.3+ v2 only, and `opencode-ai@latest` is v1, which the installer refuses
    - the link location
    - the service restart after every install or upgrade
    - pick from `@`
    - `AGENTS.md`
    - the update, uninstall and status commands
    - the in-memory reminder limit (idle 1 h unload or service restart)
  - omp:
    - the marketplace commands
    - the `/skill:` syntax, and that omp also picks skills by request match
    - the extension's role
    - the MCP tip (`https://api.qualflare.com/mcp`, `http`, `/mcp reauth <name>`)
    - update and uninstall via the `upgrade`/`uninstall` actions of `omp plugin` (`omp plugin --help`, `omp plugin list`)
  - Claude Code: `/plugin update qualflare` and `/plugin uninstall qualflare@qualflare`
  - The reminder:
    - the example line
    - off by default, enabled in `qf-init`
    - what doesn't count (trivial edits, config, type definitions)
    - the toggle on each host
    - it never blocks, prompts, runs tests or uploads
    - edits are tracked through each host's own edit tools
    - how it shows on each host: Claude Code Stop message, Codex hook message, OpenCode toast, omp notice
  - Frameworks: all categories and slugs, which ones `qf-run` runs itself, Cypress needs `mochawesome`, Vitest is recorded as `jest`, monorepos
  - Requirements:
    - the `qf` install via Homebrew, binary releases or Docker, verified with `qf version`
    - sign-in via the browser, with `--no-browser` for SSH
    - never paste tokens or codes into chat or on the command line
    - one login per package
    - sign-ins live in `~/.config/qualflare/config.toml`
    - revoke under Project Settings › Access Tokens › Connected apps
    - `QF_TOKEN` in CI
    - `QF_API_KEY` is no longer read
  - `QF_ENVIRONMENT` and the `development` default
  - The `.qualflare/` tree, what to commit and what to gitignore
  - The doctor's four checks and "most issues are a missing CLI or `qf login`"
  - Contributing: issues link and `CLAUDE.md` for dev notes
  - License: Apache 2.0

- [ ] **Step 4: Run** `npm test`. Expected: all pass. That's 198 tests (197 pass and 1 skip without `QF_CLI_DIR`), plus the 2 new docs tests.

- [ ] **Step 5: Commit** `docs: rewrite the README for all four hosts`. The commit includes `README.md`, `scripts/docs.test.mjs`, the spec and this plan.

### Task 2: Ship it

- [ ] **Step 1:** Push branch `docs/readme-all-hosts` to origin as qfroot, using `gh auth git-credential` as the credential helper.
- [ ] **Step 2:** Open a PR to `main` titled `docs: host-neutral README for Claude Code, Codex, OpenCode and omp`. Merge it with a merge commit after CI passes.
- [ ] **Step 3:** Edit the v0.23.0 release notes' Codex row to the corrected version text (`gh release edit v0.23.0 --notes-file …`).
