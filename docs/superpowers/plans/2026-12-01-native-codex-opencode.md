# Native Codex and OpenCode Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Qualflare's eight `qf-*` skills and the opt-in coverage reminder natively in Codex CLI and OpenCode, from one shared skill set, without regressing Claude Code or omp.

**Architecture:** Skills become host-neutral and read a single `Qualflare context: {json}` line that each host adapter injects (`lib/context.mjs`). Codex gets symlinked user skills plus user hooks written by a GitHub-run installer; OpenCode gets a server+TUI plugin package linked into its plugin directory. Reminder classification stays in `hooks/classify.mjs`.

**Tech Stack:** Node ≥20 ESM, `node:test`, no runtime dependencies except what Task 1 proves OpenCode needs; Codex CLI 0.172.0; OpenCode 2.4.3; Claude Code 2.1.284 (CI pin); omp current.

**Spec:** `docs/superpowers/specs/2026-12-01-native-codex-opencode-design.md` (read its "Planning refinements" section first).

**Base:** `origin/main` 0006110 of `Qualflare/qualflare-ai`, checkout `/Users/ibrahim/checkouts/qualflare-ai-native-hosts`. The user's local clone `/Users/ibrahim/Astrais/qualflare-ai` has diverged (13 ahead, 45 behind) — never touch it.

## Global Constraints

- Codex and OpenCode are never installed or executed in the development environment (user decision 2026-12-01); their contracts come from upstream source and the user-run probe kit.
- Hosts and versions under test: Codex CLI `0.172.0`, OpenCode `2.4.3` (never an unqualified `opencode-ai@latest`, which is v1.19.6), Claude Code `2.1.284`, omp as installed.
- Platforms: macOS and Linux. The installer exits 1 on `win32` with `Windows is not supported yet`.
- Node `>=20` (existing `engines`); no new runtime npm dependencies besides an exact `@opencode/plugin` pin if Task 1 proves imports need it.
- Config contract unchanged: `.qualflare/config.json` `{ "version": 1, "stopHookEnabled": boolean }`, default off; `.qualflare/test-state.md` format unchanged.
- Credentials: never ask for, read, or pass a token; users run `qf login <identifier>` in their own terminal (existing check-skills rules keep enforcing this).
- Reminders are passive: never `decision: "block"`, never exit 2 from Codex `Stop`, never send a prompt, run tests, or upload.
- Installer never sets `--dangerously-bypass-hook-trust`, never edits sandbox/approval settings, never adds MCP servers.
- Installer only removes paths it recorded as owned; a conflict aborts before any write.
- Data root: `${XDG_DATA_HOME:-$HOME/.local/share}/qualflare-ai`; versioned package at `<data>/<version>/`; ownership record `<data>/install.json`.
- Codex user skills dir: `$HOME/.agents/skills`; Codex hooks file: `${CODEX_HOME:-$HOME/.codex}/hooks.json`; Codex reminder state: `${CODEX_HOME:-$HOME/.codex}/qualflare/sessions/`.
- OpenCode plugin link: `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins/qualflare-ai`.
- Skill names stay `qf-cover qf-doctor qf-fix qf-hook qf-init qf-run qf-state qf-update`.
- Release version for this work: `0.23.0`, bumped by `scripts/release.sh` in `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` and `package.json` together.
- Every commit: conventional message, no AI attribution trailers, author `qfroot` identity only when the user asks to push as qfroot.

## Review Focus

1. **Foreign skill or plugin of the same name** (`~/.agents/skills/qf-run` is the user's own, or `~/.config/opencode/plugins/qualflare-ai` exists and isn't ours): install aborts listing every conflict, writes nothing. → test in Task 6.
2. **Codex and OpenCode both installed:** OpenCode also discovers `~/.agents/skills/qf-*`; the user must see one `qf-run`, the plugin's. → test in Task 7.
3. **Session started in a monorepo subdirectory, a non-Git directory, or a path containing spaces and `;`:** context resolves the initialized root, never a parent outside the worktree, and stays valid JSON. → tests in Task 2.
4. **Failed or rejected edit** (Codex `apply_patch` error, OpenCode `status: "error"`): no reminder for it. → tests in Tasks 5 and 7.
5. **Upgrade A→B with trusted hooks:** user's other `hooks.json` groups survive, Qualflare groups point at B (forcing `/hooks` re-review), A is deleted only when no host references it, and a failed upgrade leaves A working. → tests in Task 6.

---

## File map

| Path | Responsibility |
|---|---|
| `docs/host-contracts.md` (create) | Task 1 evidence: observed payloads/answers per host, versions, commands used |
| `tests/fixtures/hosts/{codex,opencode,omp,claude}/` (create) | Captured real payloads used by unit tests |
| `lib/context.mjs` (create) | Host table, project-root resolution, context line |
| `lib/edits.mjs` (create) | `apply_patch` text → `Edit[]` (Codex and OpenCode share the format) |
| `hooks/session-start.mjs` (create), `hooks/hooks.json` (modify) | Claude Code context injection |
| `omp/qualflare.mjs`, `omp/lib.mjs` (modify) | Context via `before_agent_start`; remove `${CLAUDE_*}` substitution |
| `skills/*/SKILL.md` (modify), `skills/qf-hook/SKILL.md` (create), `commands/qf-hook.md` (delete) | Host-neutral skills |
| `scripts/check-skills.mjs` (modify) | Forbid host placeholders; require the shared preamble |
| `codex/hooks.mjs`, `codex/state.mjs` (create) | Codex hook dispatcher and per-session state |
| `lib/install/*.mjs`, `bin/qualflare-ai.mjs` (create) | Install / uninstall / status for `codex` and `opencode` |
| `opencode/lib.mjs`, `opencode/index.mjs`, `opencode/rpc.mjs`, `opencode/tui.mjs` (create) | OpenCode v2 plugin |
| `package.json`, `scripts/validate-manifests.mjs`, `scripts/release.sh`, `.github/workflows/ci.yml`, `README.md`, `CLAUDE.md`, `.claude-plugin/*` (modify) | Versioning, test gate, docs |

Shared type used throughout: `type Edit = { path: string /* absolute */, trivial: boolean }` (the shape `hooks/classify.mjs` already consumes).

---

### Task 1: Derive host contracts from upstream source (gate)

**Amended 2026-12-01 (user decision):** Codex and OpenCode binaries are never installed or run from this development environment. Their contracts are read from upstream source at the pinned tags; live confirmation moves to a probe kit the user runs before release (Task 9). omp and Claude Code, already installed here, may be probed live.

No production code. Every later task cites `docs/host-contracts.md`; if any answer contradicts this plan, stop and amend the plan before Task 3.

**Files:**
- Create: `docs/host-contracts.md`, `tests/fixtures/hosts/codex/*.json`, `tests/fixtures/hosts/opencode/*.json`, `tests/fixtures/hosts/omp/*.json`, `scripts/host-probes/README.md`, `scripts/host-probes/run.sh`

- [ ] **Step 1: Sources.** Read `openai/codex` at tag `rust-v0.172.0` and `anomalyco/opencode` at tag `v2.4.3` via `gh api` (contents/trees at that ref) or a shallow `git clone --depth 1 --branch <tag>` into a temp dir. Never install or execute either host. Every answer cites `repo@tag:path:line`.
- [ ] **Step 2: Codex answers** (C1–C7 as originally listed: symlinked skill discovery and the path shown to the model; tolerated frontmatter keys `allowed-tools`/`argument-hint`; `PostToolUse` stdin for successful vs failed `apply_patch` and the distinguishing field; `Stop` output `{}` / `{"systemMessage":"x"}` validity and non-continuation; `SessionStart` `additionalContext` for `startup`/`resume`/`compact`; skill invocation syntax with arguments; untrusted-hook skipping and `/hooks` review). Write fixtures `codex/session-start.json`, `codex/post-tool-use-ok.json`, `codex/post-tool-use-failed.json`, `codex/stop.json`, `codex/session-end.json`, built field-for-field from the source structs (serde renames applied).
- [ ] **Step 3: OpenCode answers** (O1–O9 as originally listed: symlinked plugin directory discovery and its `.`/`./tui`/`./rpc` parts; whether `@opencode/plugin/*` imports resolve without `node_modules` and the exact version 2.4.3 expects; server `setup` sharing and how to get a session's directory; `tool.hook("execute.after")` event per built-in edit tool for success and failure; TUI `session.execution.succeeded` data; `skill.transform` entry fields, `add` on an existing ID, whether the `skill` tool output shows the directory; `context` hook `system.push` reaching the model incl. after compaction; skill invocation syntax; `ui.toast.show` from the TUI part). Fixtures `opencode/execute-after-<tool>-{ok,failed}.json`, `opencode/execution-succeeded.json` built from the source types.
- [ ] **Step 4: omp and Claude.** M1/M2 from omp's installed type definitions/docs, plus a live omp check if feasible; K1 from Claude Code docs plus a live `claude -p --plugin-dir` check if feasible. Fixture `omp/before-agent-start.json`.
- [ ] **Step 5: Write `docs/host-contracts.md`** — one row per question: answer, confidence (`source` = read in code at the pin, `doc` = documentation only, `unknown`), citation, and which probe verifies it live. Record `CODEX_INVOKE` (C6) and `OPENCODE_INVOKE` (O8), each a pattern containing `<name>`. An answer that is `unknown` and that a later task depends on is listed under "Open questions" with the assumption later tasks use.
- [ ] **Step 6: Probe kit** `scripts/host-probes/` for the user to run in their own terminal: `run.sh codex|opencode` creates an isolated profile under `mktemp -d` (`HOME`, `CODEX_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`), installs the pinned host there, installs a payload-capturing probe skill/hook/plugin, prints the exact manual steps (log in, run the listed prompts), then diffs captured payload keys against `tests/fixtures/hosts/<host>/`. README lists every C/O question the kit answers. The kit is not run in this task.
- [ ] **Step 7: Commit** — `git add docs/host-contracts.md tests/fixtures/hosts scripts/host-probes && git commit -m "docs: record Codex, OpenCode, omp and Claude host contracts"`

### Task 2: Shared context library and Claude Code injection

**Files:**
- Create: `lib/context.mjs`, `lib/context.test.mjs`, `hooks/session-start.mjs`, `hooks/session-start.test.mjs`
- Modify: `hooks/hooks.json`

**Interfaces:**
- Consumes: `CODEX_INVOKE`, `OPENCODE_INVOKE` from `docs/host-contracts.md`.
- Produces:
  - `HOSTS: Record<'claude'|'omp'|'codex'|'opencode', { invoke: string, instructions: 'CLAUDE.md'|'AGENTS.md' }>` = claude `/qf-<name>` + `CLAUDE.md`; omp `/skill:qf-<name>` + `CLAUDE.md`; codex `CODEX_INVOKE` + `AGENTS.md`; opencode `OPENCODE_INVOKE` + `AGENTS.md`.
  - `invocation(host, name: string): string`
  - `resolveProjectRoot(cwd: string): { projectRoot: string, initialized: boolean }` — walk from `cwd` upward to the first directory containing `.git` (file or dir); return the nearest directory on that walk containing `.qualflare/test-state.md`. Outside Git, check `cwd` only. Not found → `{ projectRoot: cwd, initialized: false }`.
  - `QUALFLARE_ROOT: string` = `realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'))` (the package root, symlinks resolved).
  - `contextLine({ host, cwd, qualflareRoot = QUALFLARE_ROOT }): string` → `` `Qualflare context: ${JSON.stringify({ host, project_root, qualflare_root, instructions_file, invoke, initialized })}` ``
  - `sessionStartOutput(host, cwd): { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: string } }`

- [ ] **Step 1: Write failing tests** in `lib/context.test.mjs` (temp dirs via `mkdtempSync`):

```js
test('nested package resolves to the initialized worktree root', () => {
  // tmp/repo/.git/, tmp/repo/.qualflare/test-state.md, cwd = tmp/repo/packages/web
  assert.deepEqual(resolveProjectRoot(join(repo, 'packages/web')), { projectRoot: repo, initialized: true });
});
test('a parent outside the worktree is never selected', () => {
  // tmp/.qualflare/test-state.md, tmp/repo/.git/, cwd = tmp/repo
  assert.deepEqual(resolveProjectRoot(repo), { projectRoot: repo, initialized: false });
});
test('outside Git only cwd is considered', () => {
  // tmp/.qualflare/test-state.md, cwd = tmp/plain (no .git anywhere)
  assert.deepEqual(resolveProjectRoot(plain), { projectRoot: plain, initialized: false });
});
test('a .git file (linked worktree) bounds the walk', () => { /* .git is a file */ });
test('context line is valid JSON for paths with spaces and semicolons', () => {
  const line = contextLine({ host: 'codex', cwd: '/tmp/a b;c', qualflareRoot: '/q' });
  assert.ok(line.startsWith('Qualflare context: '));
  const ctx = JSON.parse(line.slice('Qualflare context: '.length));
  assert.equal(ctx.project_root, '/tmp/a b;c');
  assert.equal(ctx.instructions_file, 'AGENTS.md');
  assert.equal(ctx.invoke, CODEX_INVOKE);
});
test('invocation fills the host pattern', () => {
  assert.equal(invocation('claude', 'qf-cover'), '/qf-cover');
  assert.equal(invocation('omp', 'qf-cover'), '/skill:qf-cover');
});
```

`hooks/session-start.test.mjs`: spawn `node hooks/session-start.mjs --host claude` with stdin `{"cwd": <tmp>}` → stdout parses to `sessionStartOutput('claude', tmp)`; malformed stdin → exit 0, empty stdout.

- [ ] **Step 2: Run** `node --test lib/context.test.mjs hooks/session-start.test.mjs` → FAIL (module not found).
- [ ] **Step 3: Implement** `lib/context.mjs` and `hooks/session-start.mjs` (reads stdin JSON, `--host` arg, prints `JSON.stringify(sessionStartOutput(host, input.cwd))`, any error → exit 0 silently).
- [ ] **Step 4: Register** in `hooks/hooks.json` a `SessionStart` group without matcher: `{"type":"command","command":"node \"${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs\" --host claude","timeout":10}`; keep the `Stop` group unchanged.
- [ ] **Step 5: Run** the two test files plus `node --test hooks/stop-hook.test.mjs` → PASS; `npx --yes @anthropic-ai/claude-code@2.1.284 plugin validate .` → no errors.
- [ ] **Step 6: Commit** `feat: add shared Qualflare session context`.

### Task 3: omp context injection

**Files:**
- Modify: `omp/qualflare.mjs`, `omp/lib.mjs`, `omp/lib.test.mjs`

**Interfaces:**
- Consumes: `contextLine` (Task 2); M1 field names (Task 1).
- Produces: `withContext(systemPrompt: string | string[], line: string): string | string[]` in `omp/lib.mjs` — appends `line` as a new block (array) or `\n\n` + line (string); returns input unchanged when it already contains a `Qualflare context:` line.

- [ ] **Step 1: Failing tests:** `withContext('base', L)` → `'base\n\n' + L`; `withContext(['a'], L)` → `['a', L]`; `withContext(['a', L], L)` → same array. Delete the `substitute` / `substituteMessages` tests and keep the `editsFrom*` and nudge tests.
- [ ] **Step 2: Run** `node --test omp/lib.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `withContext`; remove `PLACEHOLDERS`, `substitute`, `substituteContent`, `substituteMessages`. In `omp/qualflare.mjs` remove the `session_start` env mutation and the `context` handler; add `pi.on('before_agent_start', (event, ctx) => event.reason === 'revive' ? undefined : ({ systemPrompt: withContext(event.systemPrompt, contextLine({ host: 'omp', cwd: ctx.cwd })) }))` using the M1 field names; keep `session_stop` and pass `invocation('omp', 'qf-cover')` to `nudgeMessage`.
- [ ] **Step 4: Run** `node --test omp/lib.test.mjs` → PASS. Start omp in a temp project with this package as an extension and confirm the model sees the context line (record in `docs/host-contracts.md` M3).
- [ ] **Step 5: Commit** `refactor(omp): provide Qualflare context instead of placeholder rewriting`.

### Task 4: Host-neutral skills

**Files:**
- Modify: all seven `skills/*/SKILL.md`, `scripts/check-skills.mjs`, `scripts/check-skills.test.mjs`, `CLAUDE.md`, `README.md`
- Create: `skills/qf-hook/SKILL.md`
- Delete: `commands/qf-hook.md`

**Interfaces:**
- Consumes: context JSON keys (Task 2).
- Produces: `PATHS_PREAMBLE` exported from `scripts/check-skills.mjs` — the exact text below, which every `SKILL.md` contains immediately after its frontmatter.

```markdown
## Paths and arguments

Resolve these once, before Step 1, and use the absolute values everywhere below. Quote them in shell commands.

- **Qualflare context:** the line starting `Qualflare context:` that this session's Qualflare integration provides. Its JSON has `project_root`, `qualflare_root`, `instructions_file` and `invoke`.
- `<project-root>`: `project_root` from the context. Without a context line: the nearest directory, from the current working directory up to the top of its Git worktree, that contains `.qualflare/test-state.md`; otherwise the current working directory.
- `<qualflare-root>`: `qualflare_root` from the context. Without a context line: the directory two levels above this `SKILL.md` after resolving symlinks (`realpath`).
- Skill names below are written `/qf-<name>`. When telling the user how to run one, use the context's `invoke` pattern; without a context line, keep `/qf-<name>`.
- If this text still contains a literal dollar-sign `ARGUMENTS` placeholder, it means the text the user typed after the skill name (empty if none).
```

- [ ] **Step 1: Failing checks** in `scripts/check-skills.test.mjs`:
  - `test('host placeholders in skills are flagged')` — a skill containing `${CLAUDE_PROJECT_DIR}`, `$CLAUDE_PLUGIN_ROOT` or `Claude Code session` yields check `host-placeholder`.
  - `test('a skill without the shared preamble is flagged')` — check `paths-preamble`; one with it right after frontmatter passes; a modified copy fails.
  - `test('every skill name has a SKILL.md and no command exists')` — `commands/` absent or empty for this repo.
  - Delete `test('bare $CLAUDE_PROJECT_DIR is flagged, braced is not')`.
- [ ] **Step 2: Run** `node --test scripts/check-skills.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `checkHostPlaceholders` (regexes `/\$\{?CLAUDE_(PROJECT_DIR|PLUGIN_ROOT)\}?/`, `/Claude Code session/`) and `checkPathsPreamble`; replace `checkBareProjectDir` in `CHECKS`.
- [ ] **Step 4: Rewrite skills** (mechanical unless noted):
  - Insert `PATHS_PREAMBLE`; replace `${CLAUDE_PROJECT_DIR}` → `<project-root>` and `${CLAUDE_PLUGIN_ROOT}` → `<qualflare-root>` everywhere; delete qf-run line 12 (superseded by the preamble).
  - `qf-init` Step 3: "If your host offers a read-only exploration subagent, dispatch one per package with the brief below; otherwise run the same brief yourself for each package, one at a time." Step 7 prompt: replace "After each Claude Code session" with "After each session". Step 8: target file is `<project-root>/<instructions_file>` (default `CLAUDE.md` without context); marker block and cases A–C unchanged except the file name; its quick-reference lines use the `invoke` pattern.
  - `qf-doctor` hook-registration check: status `ok` when the session has a Qualflare context line; otherwise `warn`, label "Session integration", detail "no Qualflare context in this session", fix "reinstall for this host (Claude Code: `/plugin install`; Codex/OpenCode: see README) and, in Codex, trust its hooks in `/hooks`". Remove the read of `hooks/hooks.json`.
  - `skills/qf-hook/SKILL.md`: frontmatter `name: qf-hook`, the existing command's description and `argument-hint: "on|off"`, `allowed-tools: Read Write Edit`; preamble; body of `commands/qf-hook.md` with paths `<project-root>/.qualflare/config.json`. Delete `commands/qf-hook.md`.
- [ ] **Step 5: Run** `node scripts/check-skills.mjs && node --test scripts/*.test.mjs` → PASS; `grep -rn 'CLAUDE_\(PROJECT_DIR\|PLUGIN_ROOT\)' skills` → no output.
- [ ] **Step 6: Docs:** `CLAUDE.md` "Skills, not commands" and "Project paths" rules rewritten for the preamble/context; structure tree updated (`skills/qf-hook`, no `commands/`). README: `/qf-hook` still works in Claude Code (now a skill).
- [ ] **Step 7: Commit** `feat: make Qualflare skills host-neutral`.

### Task 5: Codex hook adapter

**Files:**
- Create: `lib/edits.mjs`, `lib/edits.test.mjs`, `codex/state.mjs`, `codex/state.test.mjs`, `codex/hooks.mjs`, `codex/hooks.test.mjs`

**Interfaces:**
- Consumes: `contextLine`, `invocation`, `sessionStartOutput` (Task 2); `nudgeMessage` (`hooks/classify.mjs`); fixtures C3 (Task 1).
- Produces:
  - `editsFromApplyPatch(patch: string, cwd: string): Edit[]` — `*** Add File:`/`*** Delete File:` → non-trivial; `*** Update File:` → trivial when its hunks add ≤1 `+` line and remove ≤1 `-` line and it has no `*** Move to:`; `*** Move to:` adds the destination as non-trivial. Paths resolved against `cwd`.
  - `defaultStateDir(env): string`
  - `openStore(dir: string, { now = Date.now, maxEdits = 500, maxAgeMs = 7 * 86_400_000 })` → `{ record(sessionId, edits): void, read(sessionId): { edits: Edit[], lastNudge: string|null }, setLastNudge(sessionId, message): void, remove(sessionId): void, prune(): void }` — one file per session named `sha256(sessionId).json`; writes via temp file + `rename`; mutations serialized with an exclusive `<file>.lock` (`open(..., 'wx')`, retry 20× every 50 ms, then skip silently); edits deduplicated by path (`trivial` = all occurrences trivial); `prune` deletes files with `mtime` older than `maxAgeMs`.
  - `handle(input: object, { env, now }): object | null` in `codex/hooks.mjs` (pure apart from the store), plus a stdin/stdout CLI entry.

| `hook_event_name` | Behavior | stdout |
|---|---|---|
| `SessionStart` | `prune()` | `sessionStartOutput('codex', input.cwd)` |
| `PostToolUse` (`tool_name` `apply_patch`, success per C3) | `record(session_id, editsFromApplyPatch(tool_input.command, cwd))` | none |
| `PostToolUse` failed | nothing | none |
| `Stop` | config off/missing/malformed → `{}`; else `nudgeMessage(edits, invocation('codex','qf-cover'))`; null or equal to `lastNudge` → `{}`; else `setLastNudge` and `{ systemMessage: message }` | JSON |
| `SessionEnd` | `remove(session_id)` | none |
| anything else / any exception | — | none, exit 0 |

- [ ] **Step 1: Failing tests:**
  - `lib/edits.test.mjs`: update with one added line is trivial; with two is not; Add, Delete and Move produce non-trivial edits with absolute paths; text without patch markers → `[]`.
  - `codex/state.test.mjs`: two session IDs never share edits; `record` beyond `maxEdits` keeps the first 500 distinct paths; a held lock makes `record` return without throwing; `prune` removes only stale files.
  - `codex/hooks.test.mjs` (fixtures from Task 1, temp `CODEX_HOME` and project with config on): `post-tool-use-ok` (one source file) then `Stop` → deep-equals `{ systemMessage: \`🔍 Qualflare: 1 source file(s) changed without test updates. Run ${invocation('codex', 'qf-cover')} to add coverage.\` }`; second `Stop` → `{}`; a new source path then `Stop` → message with `2 source file(s)`; `post-tool-use-failed` then `Stop` → `{}`; config off → `{}`; source + test edit → `{}`; output never contains `decision`; `SessionEnd` removes the state file; garbage stdin → exit 0, no stdout.
- [ ] **Step 2: Run** `node --test lib/edits.test.mjs codex/*.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(codex): add session context and coverage reminder hooks`.

### Task 6: Installer for Codex and OpenCode

**Files:**
- Create: `lib/install/paths.mjs`, `lib/install/package.mjs`, `lib/install/codex.mjs`, `lib/install/opencode.mjs`, `lib/install/index.mjs`, `lib/install/install.test.mjs`, `bin/qualflare-ai.mjs`
- Modify: `package.json` (`"bin": { "qualflare-ai": "bin/qualflare-ai.mjs" }`)

**Interfaces:**
- Consumes: `codex/hooks.mjs` path (Task 5); OpenCode plugin package layout (Task 7 adds the files; the installer copies whatever the whitelist names).
- Produces:
  - `installPaths(env): { data, codexSkills, codexHooks, opencodePlugin }` per Global Constraints.
  - `RUNTIME_FILES = ['package.json', 'LICENSE', '.claude-plugin/plugin.json', 'skills', 'hooks', 'lib', 'codex', 'opencode', 'bin']`; `copyPackage(sourceRoot, destDir)` copies them, excluding `*.test.mjs`, into a temp sibling then `rename`s.
  - `codexHookGroups(root): Record<string, Array<object>>` — one group per event (`SessionStart` no matcher, timeout 10; `PostToolUse` matcher `^apply_patch$`, timeout 10; `Stop` timeout 10; `SessionEnd` timeout 3), each command `node "<root>/codex/hooks.mjs"`.
  - `install({ host, sourceRoot, env, now }): Promise<{ version, changes: string[] }>`, `uninstall({ host, env }): Promise<{ changes: string[] }>`, `status({ env }): Promise<object>`; conflicts throw `InstallConflict` (`.paths: string[]`) before any write.
  - `install.json`: `{ version: 1, hosts: { codex?: { version, skills: string[], hooksFile }, opencode?: { version, link } } }`.
- Ownership rules: a path is ours iff its `realpath` lies inside `<data>/`. Qualflare hook groups in `hooks.json` are those whose every command contains `/qualflare-ai/` and ends with `codex/hooks.mjs"`.
- CLI: `qualflare-ai install|uninstall --host codex|opencode`, `qualflare-ai status`; usage is `npx --yes github:Qualflare/qualflare-ai#v0.23.0 install --host codex`. Codex install prints: "Open Codex and run /hooks to review and trust the Qualflare hooks." Exit 1 with the conflict list on `InstallConflict`; exit 1 on `win32`.

- [ ] **Step 1: Failing tests** in `lib/install/install.test.mjs` (all under temp `HOME`, `CODEX_HOME`, `XDG_*`):
  - `fresh codex install links eight skills and adds four hook groups` — each `~/.agents/skills/qf-*` is a symlink into `<data>/<version>/skills/`; `hooks.json` groups equal `codexHookGroups(<data>/<version>)`.
  - `existing user hooks survive install and uninstall` — a pre-existing `PreToolUse` group is deep-equal afterwards; a `hooks.json.qualflare-backup-<ISO>` exists after the first write.
  - `foreign skill aborts without writes` — pre-created `~/.agents/skills/qf-run` directory → `InstallConflict` listing it; `<data>` and `hooks.json` unchanged.
  - `invalid hooks.json aborts without writes`.
  - `reinstall is idempotent` — second install yields `changes: []`.
  - `upgrade swaps versions` — install 0.23.0 then 0.23.1: links and commands point to 0.23.1; `<data>/0.23.0` removed; a forced failure during the 0.23.1 copy leaves 0.23.0 links intact.
  - `opencode install links the package and keeps codex version alive` — codex at A, opencode at B: both directories kept; uninstall codex removes A only.
  - `uninstall removes only owned paths` — `.qualflare/` in a project and unrelated skills untouched.
- [ ] **Step 2: Run** `node --test lib/install/install.test.mjs` → FAIL.
- [ ] **Step 3: Implement** modules and CLI.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add installer for Codex and OpenCode`.

### Task 7: OpenCode plugin

**Files:**
- Create: `opencode/lib.mjs`, `opencode/lib.test.mjs`, `opencode/rpc.mjs`, `opencode/index.mjs`, `opencode/tui.mjs`, `lib/frontmatter.mjs`
- Modify: `package.json` (`"exports": { ".": "./opencode/index.mjs", "./tui": "./opencode/tui.mjs", "./rpc": "./opencode/rpc.mjs" }`; plus the `@opencode/plugin` pin only if O2 requires it); `scripts/check-skills.mjs` (import `frontmatter` from `lib/frontmatter.mjs` instead of defining it)

**Interfaces:**
- Consumes: `contextLine`, `invocation` (Task 2); `editsFromApplyPatch` (Task 5); `nudgeMessage`; O2–O9 (Task 1).
- Produces:
  - `editsFromToolEvent(event, cwd): Edit[]` — `[]` unless `status === 'completed'`; per O4: write/create tools → non-trivial; string-replace edit → trivial when old and new each ≤1 line (Claude rule); patch tool → `editsFromApplyPatch`.
  - `class SessionEdits({ maxSessions = 200, maxEdits = 500 })` — `record(sessionID, edits)`, `reminder(sessionID, invoke): string` (`''` when none or same as last), `forget(sessionID)`; least-recently-used session evicted beyond `maxSessions`.
  - `isQualflareSkill(path): boolean` — `realpath(path)` two levels up has `.claude-plugin/plugin.json` with `name === "qualflare"`.
  - `registerSkills(editor, skills: Array<{ id, name, description, path, content }>, isQualflare = isQualflareSkill): string[]` — per skill: absent → `add`; present and `isQualflare(existing.path)` → `update` to ours; present and foreign → leave, return its ID as a warning.
  - `QualflareRpc` (`id: 'qualflare'`, method `reminder` input `{ sessionID: string }` output `{ message: string }`, `events: {}`).
  - Server `export default { id: 'qualflare', async setup(ctx) }`: read the eight `SKILL.md` files under `QUALFLARE_ROOT/skills`, parse `name`/`description` with `frontmatter(text)` moved unchanged from `scripts/check-skills.mjs` to `lib/frontmatter.mjs` (the installer copies `lib/`, not `scripts/`); `ctx.skill.transform(editor => registerSkills(...))`, log foreign IDs; `ctx.session.hook('context', e => e.system.push({ type: 'text', text: contextLine({ host: 'opencode', cwd: <session dir per O3> }) }))`; `ctx.tool.hook('execute.after', e => edits.record(e.sessionID, editsFromToolEvent(e, dir)))`; `ctx.rpc.register(QualflareRpc, { reminder: ({ sessionID }) => ({ message: configOn(dir) ? edits.reminder(sessionID, invocation('opencode','qf-cover')) : '' }) })`; `ctx.event.subscribe` for session deletion → `forget`; return a cleanup that disposes every registration and aborts the subscription.
  - TUI `export default { id: 'qualflare.tui', setup(context) }`: `context.data.on('session.execution.succeeded', ...)` → `context.client.rpc(QualflareRpc).reminder({ sessionID })` → non-empty → `context.ui.toast.show({ message, variant: 'info' })`; errors swallowed; returns the unsubscribe.

- [ ] **Step 1: Failing tests** in `opencode/lib.test.mjs` using Task 1 fixtures: completed write → one non-trivial edit; failed edit → `[]`; one-line replace → trivial; two sessions isolated; repeated `reminder` → `''`; new path → new message; `maxSessions` eviction; `registerSkills` with an existing Qualflare-package skill (temp dir with `.claude-plugin/plugin.json` name `qualflare`, reached through a symlink) → updated; existing foreign `qf-run` → untouched and returned; absent → added once.
- [ ] **Step 2: Run** `node --test opencode/lib.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the four modules.
- [ ] **Step 4: Run** → PASS. Add the live OpenCode checks (eight skills listed once, also with the Codex install present; context line visible; toast after a qualifying edit; no toast after a failed edit or with config off) to `scripts/host-probes/README.md` for the user to run; do not run OpenCode here.
- [ ] **Step 5: Commit** `feat(opencode): add native plugin with skills, context and reminder`.

### Task 8: Release gate, metadata and docs

**Files:**
- Modify: `package.json`, `scripts/validate-manifests.mjs`, `scripts/validate-manifests.test.mjs`, `scripts/release.sh`, `.github/workflows/ci.yml`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces: `validateManifests(plugin, marketplace, pkg)` — adds errors when `pkg.version` is missing or differs from `plugin.version`, and when `pkg.exports`/`pkg.bin` targets don't exist (checked in `run(root)`).

- [ ] **Step 1: Failing tests** in `scripts/validate-manifests.test.mjs`: `package.json version differing from plugin.json is flagged`; `a missing exports target is flagged`.
- [ ] **Step 2: Run** `node --test scripts/validate-manifests.test.mjs` → FAIL.
- [ ] **Step 3: Implement**; set `package.json` `version` to `0.22.0` (current) and `scripts.test` to `node --test hooks/*.test.mjs scripts/*.test.mjs omp/*.test.mjs lib/*.test.mjs lib/install/*.test.mjs codex/*.test.mjs opencode/*.test.mjs`. `release.sh` also bumps `package.json` and runs `npm test` instead of its own glob. CI "Run tests" step runs `npm test` (adds the omp, lib, codex and opencode tests it skips today).
- [ ] **Step 4: Docs.** Plugin/marketplace descriptions: "Test management & reporting for Claude Code, Codex, OpenCode and omp via Qualflare CLI". README: per-host install/update/uninstall, Codex `/hooks` trust step, OpenCode `2.4.3+` (v2 only), tested matrix table (host, version, OS, verified features), reminder semantics. `CLAUDE.md`: new structure, adapters, test command.
- [ ] **Step 5: Run** `npm test && node scripts/validate-manifests.mjs && node scripts/check-skills.mjs && bash scripts/check-slugs.sh` (with `QF_CLI_DIR` set to a `qualflare-cli` checkout) → PASS.
- [ ] **Step 6: Commit** `chore: gate all adapters in tests and document host support`.

### Task 9: Real-host acceptance and release

Requires the user to name a disposable Qualflare project for upload proof and to approve pushing.

- [ ] **Step 1: Fixture project** — temp copy of a tiny Jest project with one source file and one passing test.
- [ ] **Step 2: Per host** (Claude Code 2.1.284 via `--plugin-dir` and omp run here; Codex 0.172.0 and OpenCode 2.4.3 run by the user with `scripts/host-probes/`), in isolated profiles: install → `qf-init` (writes the right instructions file, preserves existing content) → `qf-state` → edit source → reminder appears once (hook on) → `qf-cover` → `qf-run` uploads to the disposable project → break a test → `qf-fix` → rerun → `qf-doctor` all `ok` → `qf-hook off` silences reminders → new session and compaction keep context → uninstall leaves `.qualflare/` intact. Record pass/fail per row in the README matrix; anything unverified is not advertised.
- [ ] **Step 3: Release** — `bash scripts/release.sh 0.23.0`; push branch, open PR, merge after CI; push tag `v0.23.0`; GitHub release notes list install commands and the tested matrix. Then update repo description/topics to name Codex and OpenCode.
- [ ] **Step 4: Clean up** isolated profiles and `ovnfs rm qualflare-ai-native-hosts` after the release lands.
