# Host fixtures

`hosts/<host>/*.json` are the payloads each host hands the Qualflare adapters: Codex hook
stdin, OpenCode plugin events, and omp extension events and tool calls. The evidence for
each one is in `docs/host-contracts.md` (the row named in the last column).

None of them is a verbatim live capture. Each one is a JSON rendering of the host's
source struct or event object: serde renames and `skip_serializing_if` applied (Codex),
or the object as `JSON.stringify` would emit it (OpenCode, omp), with `undefined` keys
dropped and live objects rendered as their data fields. String values (models, IDs,
paths, messages) are illustrative. Key paths and value types are the contract.
"Aligned with" means the fixture was corrected after a live run so its shape matches
what the host sent; the date is that run's. A fixture copied from a capture would say
"live capture <date>"; there is none today.

`bash scripts/host-probes/run.sh diff <codex|opencode> <profile>` compares captured
payloads with these files by key path and value type (`scripts/host-probes/shape.mjs`).
omp has no probe mode: its fixtures come from the installed binary's embedded bundle
(`strings -n 8`), and omp was not run.

`scripts/fixtures.test.mjs` fails when a fixture here is not loaded by any test, or has
no row below.

| Fixture | Provenance | Contract row |
|---|---|---|
| `codex/session-start.json` | rendering from `SessionStartCommandInput` (Codex `rust-v0.172.0`, `hooks/src/schema.rs:497`) | Codex payload notes, C5 |
| `codex/post-tool-use-ok.json` | rendering from `PostToolUseCommandInput` (Codex `rust-v0.172.0`, `hooks/src/schema.rs:321`), aligned with the live Codex run of 2026-12-01 (bare `@@` hunk header, `tool_use_id` `exec-<uuid>`) | Codex payload notes, C3 |
| `codex/stop.json` | rendering from `StopCommandInput` (Codex `rust-v0.172.0`, `hooks/src/schema.rs:586`) | Codex payload notes |
| `codex/session-end.json` | rendering from `SessionEndCommandInput` (Codex `rust-v0.172.0`, `hooks/src/schema.rs:513`); Qualflare no longer registers `SessionEnd` (R5, agents review) | Codex payload notes |
| `opencode/execute-after-write-ok.json` | rendering from the `execute.after` event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`; `info` omitted), aligned with the live OpenCode runs of 2026-12-01–02 | O4 |
| `opencode/execute-after-write-failed.json` | rendering from the `execute.after` error event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`), aligned with the live OpenCode runs of 2026-12-01–02; captures made before the 2026-12-02 probe fix lack `error.error.path`/`actual` | O4 |
| `opencode/execute-after-edit-ok.json` | rendering from the `execute.after` event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`), aligned with the live OpenCode runs of 2026-12-01–02 | O4 |
| `opencode/execute-after-edit-failed.json` | rendering from the `execute.after` error event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`), aligned with the live OpenCode runs of 2026-12-01–02 | O4 |
| `opencode/execute-after-patch-ok.json` | rendering from the `execute.after` event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`), aligned with the live OpenCode runs of 2026-12-01–02 (`result.output` is `{}`) | O4 |
| `opencode/execute-after-patch-failed.json` | rendering from the `execute.after` error event (OpenCode `v2.4.3`, `packages/core/src/tool.ts:192`), aligned with the live OpenCode runs of 2026-12-01–02; the message tail is illustrative (run 2's raw capture was lost) | O4 |
| `opencode/execution-succeeded.json` | rendering from the `session.execution.succeeded` envelope (OpenCode `v2.4.3`, `packages/schema/src/session-event.ts:29`, `packages/schema/src/event.ts:90`), aligned with the live OpenCode runs of 2026-12-01–02 (no `location`) | O5 |
| `omp/before-agent-start.json` | rendering from the omp 19.4.0 bundle (`emitBeforeAgentStart`; `images` omitted) | M1 |
| `omp/session-stop.json` | rendering from the omp 19.4.8 bundle (`emitSessionStop` and its caller; `signal` rendered `{}`; the reading turn only, tests add an edit call) | M3 |
| `omp/edit-apply-patch.json` | rendering from the omp 19.4.8 bundle (`toolCall` part with the `apply_patch` mode's `{ input }` arguments, `edit/schemas.ts`) | M5 |
| `omp/edit-replace.json` | rendering from the omp 19.4.8 bundle (`toolCall` part with the `replace` mode's `{ path, old_string, new_string }` arguments, `edit/schemas.ts`) | M5 |
| `omp/edit-hashline.json` | rendering from the omp 19.4.8 bundle (`toolCall` part with the `hashline` mode's `{ input }` arguments and a `[PATH#TAG]` header, `edit/schemas.ts`) | M5 |
