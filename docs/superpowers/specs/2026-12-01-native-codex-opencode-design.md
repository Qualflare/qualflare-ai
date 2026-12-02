# Qualflare AI: native Codex and OpenCode support

Status: approved 2026-12-01 (scope: GitHub-distributed native local integrations, reminders included; no public OpenAI directory submission). Planning refinements below supersede earlier sections where they differ.

## Goal and approved distribution scope

Make Qualflare's testing workflows native to local Codex and OpenCode, not merely discoverable Markdown. Support setup, coverage generation, execution/reporting, failure repair, diagnostics, state refresh, state inspection, and the optional coverage reminder. Preserve Claude Code and omp behavior.

User selected GitHub-distributed local integrations, including reminders. Public OpenAI plugin-directory submission and a second hook-free marketplace product are outside this project.

## Evidence and version targets

Inspected upstream `Qualflare/qualflare-ai` main: seven `skills/qf-*/SKILL.md` files; `commands/qf-hook.md`; Claude plugin manifests; `hooks/{hooks.json,stop-hook.mjs,classify.mjs}`; `omp/{qualflare.mjs,lib.mjs}`; manifest/skill validators and release script. Current plugin manifest version: 0.22.0.

Current portability obstacles:
- Skills embed `${CLAUDE_PROJECT_DIR}`, `${CLAUDE_PLUGIN_ROOT}`, `$ARGUMENTS`, Claude tool names and an Explore-subagent requirement.
- Setup writes only `CLAUDE.md` and offers a Claude-specific Stop hook.
- omp compensates by rewriting placeholders in message content and setting process-wide variables.
- Claude's hook parses a Claude transcript; that parser is not a Codex or OpenCode interface.
- `hooks/classify.mjs` already supplies reusable classification and reminder wording.
- Release verification currently omits omp tests although the package test script includes them. New adapters must be included in the actual release gate.

Proposed release baseline:
- Codex CLI: tested with 0.172.0–0.173.0 (0.172.0 was the release observed during planning; Codex's managed app-server self-updates, so no single exact version is claimed).
- OpenCode 2.4.3 (current v2 release observed during planning). The default website describes v2, while `opencode-ai@latest` and GitHub's `/releases/latest` still identify v1.19.6. Do not install or test an unqualified npm `latest` and mistake it for v2.
- Keep the existing Node >=20 requirement for shared helpers and command hooks. Use the SDK/runtime required by the pinned OpenCode v2 release for its adapter.
- macOS and Linux local workflows are the initial native acceptance targets. Do not claim Windows, hosted Codex, IDE, or desktop parity without exercising that surface; document the tested matrix rather than inferring it from shared files.
- OpenCode v1 is not silently supported through a v2 plugin. Document the v2 requirement and fail clearly on an incompatible host: the installer stops with "OpenCode 2.x required" when an `opencode` on `PATH` reports a major version below 2, and without one it installs and prints the v2 requirement.

## Architecture options

1. **Skills-only distribution:** simplest packaging, but leaves hook behavior, project context and setup conventions unresolved. Does not meet native-support goals.
2. **Independent per-host skill trees:** straightforward initially, but duplicates framework runner rules, credential safeguards and fixes. Rejected because these already have a substantial shared contract.
3. **Shared host-neutral skills plus small native adapters — recommended:** one source for workflow instructions and classification; adapters own installation, context, invocation and lifecycle translation. Host-specific assets are not independent workflow implementations.

Keep one repository and one coordinated release. Do not create another test execution engine, upload client, OAuth flow, or model orchestration layer. The `qf` CLI remains the execution/reporting boundary.

## Shared workflow contract

### Skills and context

Maintain one canonical `skills/` tree. Make instructions independent of Claude-specific substitutions and tool names. Supporting references are resolved relative to the installed skill/package directory. The adapter supplies the host, project root, package root, instruction-file convention and invocation syntax; instructions resolve those values to explicit paths before shell execution.

Shared context rules:
- Resolve the initialized project from the nearest applicable `.qualflare/test-state.md` within the current worktree; before initialization use the worktree root, or a recognizable current project directory outside Git.
- Never cross a worktree boundary or select an unrelated parent's test state.
- Use session-local context, not mutable process-global project variables. Two sessions in different projects must not share roots or reminder state.
- Preserve the package/identifier mapping and existing `.qualflare/test-state.md` format.
- Use native subagents when available, with inline detection otherwise. Parallel stack detection is an optimization, not a prerequisite for setup.
- Use host-native argument/skill invocation conventions. Do not assume `/qf-run` and `$qf-run` are interchangeable on every host; validate the installed names before documenting examples.

`qf-init` writes only Qualflare-owned marker blocks, preserving surrounding user instructions. Claude uses `CLAUDE.md`; Codex and OpenCode use their supported `AGENTS.md` convention. omp retains its existing supported convention. Re-initializing from a different host must not overwrite another host's instruction file or discard package state.

Move the hook toggle's shared instructions to a canonical `qf-hook` skill so all hosts receive the same on/off/status semantics. Remove any command that would shadow the same skill; update installation/help references together and verify Claude/omp invocation during migration.

### Credentials and permissions

Continue asking the user to run `qf login <identifier>` in their own terminal. Never collect a token or sign-in code in chat, read the credential store, or put secrets into generated commands. Plugin installation must not change sandbox policy, preapprove tool calls, trust hooks automatically, or add MCP servers without an explicit request.

### Reminder behavior

Retain `.qualflare/config.json` version 1 and `stopHookEnabled`; default remains off. Reuse the existing `nudgeMessage(edits, invocation)` classification contract. This is a reminder about observed substantive source edits without test edits, not a claim that changed code is covered.

Native adapters must:
- Record successful host-attributed edits only, not all dirty files in Git.
- Track sessions/worktrees separately; ignore failed/denied writes and unrelated filesystem-watcher events.
- Surface a passive user-visible reminder at the host's completion boundary. Never submit a synthetic prompt, block Stop, invoke coverage generation, run tests, or upload automatically.
- Deduplicate the same edit set while allowing a fresh reminder for a subsequent qualifying edit set.
- Preserve existing exclusions for config, generated/vendor paths and type-only edits.
- Bound local event state, clean it up on session end, and remain silent when configuration is missing, disabled or malformed.
- Specify which native edit tools are observed; do not claim reliable attribution of arbitrary shell mutations unless the host exposes evidence for it.

## Codex native integration

Use the supported local skill-discovery and hook interfaces, with GitHub release distribution. A Codex installer registers Qualflare-owned skills in the user's native skill directory and hooks in the user's Codex hook configuration. It must support custom `CODEX_HOME` and avoid changing unrelated entries. Prefer stable local registration over assuming that all Codex clients support the same marketplace-install UI.

- `SessionStart`: provide session/project context and reference the initialized test-state file. Resume/compaction must not duplicate context indefinitely.
- `PostToolUse`: consume the documented event payload. For `apply_patch`, use `tool_input.command` and the result to collect successful changes. Do not reuse Claude transcript parsing: Codex explicitly documents its transcript format as unstable.
- `Stop`: return valid JSON with `systemMessage` for a qualifying reminder, otherwise a valid empty result. Never return `decision: block` or exit 2; those continue the agent instead of merely notifying the user.
- Respect Codex's hook-review/trust flow. Installation/update tells the user to review hooks; it never bypasses trust.
- Persist only minimal session-scoped edit metadata under Qualflare-owned local state, with atomic/concurrent-safe updates. Never retain the transcript or credentials.

Client acceptance must prove discovery, invocation and trusted-hook execution with the pinned CLI. Marketplace/desktop installation can be documented only when actually verified; it is not a substitute for the CLI acceptance path.

## OpenCode native integration

Use the OpenCode v2 plugin API (`@opencode/plugin`, `Plugin.define`), not v1's `@opencode-ai/plugin` or singular `plugin` configuration key.

- Package a native plugin with a server entry point and explicit supported SDK version.
- Register the shared skills through the native skill registry. Reference the installed package's real skill paths and bundle all required reference files.
- Resolve context from the affected session, not blindly from `ctx.location`, which describes a plugin instance rather than every event's session.
- Use native context and successful tool/session events to maintain per-session state and emit a passive reminder. Use a native presentation integration if required; do not simulate notifications by inserting an assistant/user message or generating a new turn.
- Accepted limitation: the in-memory edit list is lost when OpenCode unloads an idle plugin (after 1 hour) or its service restarts, so the reminder forgets earlier edits.
- Dispose registrations/subscriptions during unload; reloads and duplicate configuration must not multiply reminders.
- Use the host's supported local/Git package installation mechanism and versioned upgrades. Do not require a new npm publication if GitHub release installation works with the installed-package tests.

The first implementation gate is a real v2 contract smoke test for event attribution and notification delivery. The current documentation confirms plugin and skill APIs, but exact completion-event and display payloads must be captured from the pinned runtime before their interfaces are committed. If those APIs cannot meet the passive-reminder contract, return to design review rather than inventing a fallback.

## Installation, updates and removal

Provide explicit host-specific installation instructions and a Codex registration utility where the host does not offer a complete install command.

- Install from a versioned package/release; avoid mutable-branch installs in the recommended instructions.
- Keep a record of Qualflare-owned installed paths/registration entries. Reinstallation is idempotent.
- Detect conflicting skill names or user-edited installed files; stop with an actionable message rather than overwrite them. (`install.json` records a sha256 per installed file; an upgrade, reinstall or uninstall that would delete or reuse an edited file stops before any write.)
- Preserve existing Codex hook groups and OpenCode plugins, including user formatting where configuration is edited. For `hooks.json` this means the file's own indentation and trailing newline (ruling 2026-12-02: preserving every byte of a JSON file would need a concrete syntax tree); a backup is written before every rewrite.
- Updates refresh only owned assets and preserve project test state, identifiers and hook preference. Hook definition/script changes require host trust review again.
- Uninstall removes only owned registrations and assets. It does not remove `.qualflare`, credentials, or unrelated instructions.
- Keep version metadata aligned across Claude marketplace, plugin manifests and OpenCode package exports. Release validation must include all adapters.

## Proposed code boundaries

Existing files to migrate:
- `skills/*/SKILL.md`, plus `skills/qf-init/references/framework-slugs.md` only if reference paths change.
- `commands/qf-hook.md` -> canonical `skills/qf-hook/SKILL.md`, without a shadowing command.
- `hooks/classify.mjs` remains the shared classification authority; adapt `hooks/stop-hook.mjs` only where shared-contract changes require it.
- `omp/qualflare.mjs` and `omp/lib.mjs`: use the new neutral context contract and remove obsolete placeholder rewriting once no caller needs it.
- `scripts/check-skills.mjs`, `scripts/validate-manifests.mjs`, `scripts/release.sh`, `package.json`, CI, existing affected tests and README.

New focused areas:
- `lib/context.mjs`: project/installation context resolution and safe managed-instruction helpers.
- `lib/session-edits.mjs`: minimal normalized edit-state/deduplication contract where more than one adapter actually needs it.
- `codex/hooks.json`, `codex/hooks.mjs`, `codex/lib.mjs`: native event registration, command entry point and pure translation helpers.
- `scripts/install-codex.mjs`: owned local registration, update and removal.
- `opencode/index.ts` and any required native presentation entry point: OpenCode v2 registration/lifecycle only.
- Focused adjacent tests and host-event fixtures. Keep generation/setup code out of production hook paths unless needed at runtime.

Exact signatures and final packaging paths belong in the implementation plan after design approval and the versioned API contract checks. Do not add a generic multi-host plugin framework.

## Delivery sequence and acceptance

1. **Pin and verify host contracts.** Install the selected host versions in isolated test profiles, verify native discovery and trusted hooks, capture representative successful/failed edit and completion payloads, and establish the notification path. No production user profile changes.
2. **Make shared skills portable.** Implement context/argument/instruction-file handling and the canonical toggle; preserve all runner formats, stale-result protections and authentication safeguards. Migrate Claude and omp callers in the same change.
3. **Deliver Codex end to end.** Install -> initialize -> discover/invoke skills -> run/report/fix -> optional reminder -> update -> uninstall. Add isolated registration and event-contract tests.
4. **Deliver OpenCode end to end.** Install the packaged plugin, register skills, isolate sessions and verify real completion/reminder behavior. Test the actual installed package, not only repository imports.
5. **Release and document verified support.** Align versions, update validation/release checks, publish installation and compatibility guidance, and update GitHub metadata only after real host smoke proof.

Focused automated coverage:
- Roots with spaces, nested packages, non-Git projects, symlinks/worktrees and custom user config locations.
- Concurrent sessions and projects; successful vs failed writes; duplicate completion events; reload/resume/compaction; hook disabled or untrusted.
- Matching source/test edits, trivial edits, ignored files, bounded state, and fresh qualifying edits after a reminder.
- Fresh install, reinstall, upgrade, conflict, removal, missing runtime, preserving unrelated hooks/plugins/instructions.
- Existing CLI/report parsing and secret-handling safeguards across every host's instructions.

Real host smoke acceptance:
- All seven existing workflows plus hook toggle discoverable and invoked using host-native syntax.
- Test-state context remains usable after a fresh session and compaction/resume.
- A tiny fixture follows generate -> run -> inspect/fix -> rerun. Real upload proof uses an explicitly designated disposable Qualflare project (a throwaway project on the production service is allowed; never an existing project with real data), never an invented success response.
- Reminder appears once for a qualifying edit set, stays off when disabled, and never continues the agent or triggers an upload.
- Existing Claude Code and omp installation/commands still work.
- A version and surface is advertised only after its smoke test passes.

## Planning refinements (2026-12-01)

Found while reading current `main` (0006110) and host documentation during planning:

- **One context line replaces placeholder substitution.** Every host adapter (Claude Code `SessionStart` hook, Codex `SessionStart` hook, omp `before_agent_start`, OpenCode `session.hook("context")`) emits the same `Qualflare context: {json}` line built by `lib/context.mjs`. Skills read `project_root`, `qualflare_root`, `instructions_file` and `invoke` from it, with a deterministic fallback when absent. omp's message rewriting of `${CLAUDE_*}` is removed.
- **Codex CLI cannot install plugins from a marketplace.** `codex plugin marketplace add` registers a catalog; installation is done in the ChatGPT desktop app. The CLI path is therefore user skills (`~/.agents/skills`, symlinks followed) plus user hooks (`$CODEX_HOME/hooks.json`), as designed.
- **Hook command paths are versioned.** Codex trusts a hook definition by hash; pointing commands at the versioned install directory makes every update require `/hooks` review again, matching the requirement that changed hook code be re-reviewed.
- **`hooks.json` formatting.** Codex's user hooks file is rewritten after merging with the file's own indentation and trailing newline (2-space JSON for a new file); content outside Qualflare-owned groups is preserved semantically, not byte-for-byte, and a timestamped backup is written first. Files that are not valid JSON are left untouched and installation stops.
- **OpenCode reminder delivery.** Server plugins cannot show UI. The server part records successful edits from `tool.hook("execute.after")` and serves a `reminder` RPC method; the TUI part calls it on `session.execution.succeeded` and shows `ui.toast`. OpenCode Desktop (GUI part) is out of scope.
- **OpenCode skill duplicates.** OpenCode also discovers `~/.agents/skills` and `~/.claude/skills`. The OpenCode plugin registers skills with `ctx.skill.transform`. Disk skills load after user plugins, so a same-ID disk skill (foreign, or Qualflare's own Codex symlink) replaces the plugin's entry and a foreign skill is never overwritten (`docs/host-contracts.md` O6, R7).
- **OpenCode installation without config edits.** OpenCode discovers plugin package directories under `~/.config/opencode/plugins/`; the installer links the versioned package there instead of editing `opencode.jsonc`.
- **omp reminder unchanged.** omp's existing transcript-based reminder is kept as-is; only its context mechanism changes.

## Sources

- Repository: https://github.com/Qualflare/qualflare-ai
- Codex hooks and event schema: https://developers.openai.com/codex/hooks
- OpenAI package/path rules and public-directory hook restriction: https://developers.openai.com/plugins/build/plugins
- Codex skills: https://learn.chatgpt.com/docs/build-skills
- OpenCode v2 installation/configuration: https://opencode.ai/docs/plugins/
- OpenCode v2 plugin authoring: https://opencode.ai/docs/build/plugins/
- OpenCode v2 server/skill APIs: https://opencode.ai/docs/build/plugins/server/
- OpenCode v2 releases: https://github.com/anomalyco/opencode/releases/tag/v2.4.3
- Codex baseline: https://github.com/openai/codex/releases/tag/rust-v0.172.0
- OpenCode v1 npm channel evidence: https://registry.npmjs.org/opencode-ai/latest
