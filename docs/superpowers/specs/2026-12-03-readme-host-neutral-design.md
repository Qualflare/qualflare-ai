# README rewrite: host-neutral, all harnesses first-class

## Intent

The README was written for a Claude Code plugin. v0.23.0 supports Claude Code, Codex CLI, OpenCode v2 and omp. The README should read as one product that runs in four agents, not as a Claude Code plugin with three add-ons.

## Goals

- A neutral pitch and flow. No host is "the default".
- One install block per host, all the same shape: install, how to invoke a skill, update, uninstall, host-specific notes.
- One skill table with neutral names, plus a per-host syntax table: `/qf-cover`, `$qualflare:qf-cover`, `@qf-cover` (picked from the list), `/skill:qf-cover`.
- Prerequisites (the `qf` CLI and `qf login`) come before install.
- Every fact in the current README survives once, in one place. That includes the auth safety guidance, the Codex sandbox and hook trust, the OpenCode service restart and v1 abort, the omp MCP tip, environments, `.qualflare/` layout and Windows not supported.

## Non-goals and anti-goals

- No new claims. Anything not verified live stays out, or sits in "not verified". That covers the Claude Code marketplace install and OpenCode `patch` edits.
- No splitting into several files (approach B was rejected).
- Not a comparison-table-first page (approach C was rejected).

## Approaches

- **A (chosen):** a single host-neutral README with parallel per-host install sections and a neutral skills table. This shows parity most directly, keeps one source of truth, and needs the smallest change to the docs test.
- B: a short landing README plus `docs/hosts/*.md`. Rejected: more files to keep in sync, and readers on npm and the release page get a thinner page.
- C: a comparison matrix first. Rejected: it walks a new user through setup poorly.

## Structure (my calls)

1. Title, badges, a one-line pitch naming all four hosts, and a short paragraph.
2. **How it works:** the loop init → cover → run (upload) → fix, one line each.
3. **Before you start:** install `qf` (Homebrew, binaries, Docker) and `qf login <identifier>` in your own terminal, with the safety guidance, monorepo sign-ins, CI `QF_TOKEN` and `QF_API_KEY` removed.
4. **Install:** four blocks in the order Claude Code, Codex, OpenCode, omp. Each has the same four subsections and its notes:
   - Codex: hook trust before `qf-init`, the `qualflare:` namespace, sandbox approval for uploads, installer safety.
   - OpenCode: v2 only, restarting the service, picking from `@`, the reminder memory limit.
   - omp: marketplace commands and the MCP tip.
5. **Skills:** the neutral table (what, when, arguments) and the per-host syntax table. Also note which instructions file each host gets: `CLAUDE.md` for Claude Code and omp, `AGENTS.md` for Codex and OpenCode.
6. **Coverage reminder:** off by default and opt-in, how it looks on each host (Stop message, hook message, toast, notice), what counts, the toggle per host, and what it never does.
7. **Supported frameworks:** unchanged content.
8. **Project state:** the `.qualflare/` tree, what to commit, and `QF_ENVIRONMENT`.
9. **Troubleshooting:** `qf-doctor` first.
10. **Tested hosts:** a compact table with the columns Host | Version tested | Date | Not verified yet, linking to the v0.23.0 release notes for the full acceptance detail. Codex is corrected to "0.172.0 (app-server updated itself to 0.173.0 during the run)", and 0.173.0 moves out of "not verified". Windows and hosted/IDE surfaces are listed as untested.
11. Contributing, License, footer links.

## Constraints

- `scripts/docs.test.mjs` pins the tested-hosts header and rows. Update the test in the same change for the new header (`Host`, `Version tested`, `Date`, `Not verified yet`), the same host order, a date in every row and a non-empty last column.
- Install commands pin `#v0.23.0`. The release script doesn't bump README pins, so keep them as they are.
- Ship as a PR to `main` as qfroot, after `npm test` passes.

## Left to the builder

The wording, the table formatting, and anchor links between sections.
