# Host probes (user-run)

`docs/host-contracts.md` derives the Codex and OpenCode contracts from upstream source at the pinned tags; the user ran this kit against the real hosts on 2026-12-01/02 and the contracts record those live results. **You** run it in your own terminal again before a release (plan Task 9). Agents and CI never run it against a host. `npm test` runs only this folder's `*.test.mjs`, which check `run.sh`'s syntax and its diff on temporary captures; no host is installed or started.

```bash
bash scripts/host-probes/run.sh codex       # Codex CLI 0.172.0  (@openai/codex@0.172.0; the managed app-server may self-update, tested with 0.172.0–0.173.0)
bash scripts/host-probes/run.sh opencode    # OpenCode 2.4.3 v2  (@opencode/cli@2.4.3, not opencode-ai)
bash scripts/host-probes/run.sh diff <codex|opencode> <profile-dir>   # re-diff an earlier run
```

## What it does

1. Creates a fresh profile with `mktemp -d` and points `HOME`, `CODEX_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` at directories inside it. npm's cache and user config are also inside it. The script refuses to write outside the profile, and your real `~/.codex`, `~/.config/opencode` and `~/.agents` are never read or written. npm and the host run under `env -i` with an allowlist: `PATH`, `TERM`, `LANG`, `LC_*`, `TMPDIR`, `SHELL`, `USER`, `LOGNAME` and `COLORTERM`, plus the profile variables. Inherited API keys and tokens (`OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN`, `OPENCODE_API_KEY`, provider keys) are not passed through, so you log in inside the profile. Neither are overrides that could point writes or connections outside it (`CODEX_SQLITE_HOME`, `OPENCODE_DB`, `OPENCODE_CONFIG*`, `OPENCODE_CLI_CONFIG_CONTENT`, `OPENCODE_SERVER_*`, proxies).
2. Installs the pinned host into `<profile>/prefix` with `npm install --save-exact`.
3. Installs a payload-capturing probe:
   - **Codex:** a `qf-probe` skill symlinked into `<profile>/home/.agents/skills/` (its frontmatter has `allowed-tools` and `argument-hint`), plus `<profile>/codex-home/hooks.json` with `SessionStart`, `PostToolUse` (matcher `*`), `Stop` and `SessionEnd` groups running `probe/capture.mjs`. That script saves each stdin payload. `SessionStart` returns an `additionalContext` with a random probe word; `Stop` alternates between `{"systemMessage": …}` and `{}`.
   - **OpenCode:** the same skill, plus a plugin directory with `.`, `./tui` and `./rpc` exports, symlinked into `<profile>/xdg-config/opencode/plugins/qf-probe`. The server part records `execute.after` events, pushes a probe line through the `context` hook, records what `skill.transform` sees (at setup and after activation), registers a `qf-probe-plugin` skill and serves a `ping` RPC. The TUI part listens for `session.execution.succeeded`, calls the RPC with the session's Location (`event.location ?? context.data.session.get(sessionID)?.location`, recorded in `tui-location-*` with the source used; 2.4.3 events carry no `location`) and shows a toast.
4. Writes `<profile>/enter.sh`, which starts the pinned host inside the profile (extra arguments go to the host; `QF_PROBE_CWD` chooses the start directory). Then it prints the numbered manual steps: log in, then the prompts to send.
5. Waits for Enter, then diffs the captured payloads against `tests/fixtures/hosts/<host>/*.json` by key path and value type (`shape.mjs`). Each fixture reports `OK`, `DIFFERENT` (missing and extra key paths, and `changed type:` lines such as `durable.seq: number -> string`) or `NO CAPTURE`, and the diff exits 1 on any problem. A `null` on either side matches any type, so a field that is `null` in one run and a string in another is not reported. Array elements are compared by their shared shape (`content[]`). Each fixture's provenance is in `tests/fixtures/hosts/README.md`.

Codex hooks are installed untrusted on purpose. The kit never passes `--dangerously-bypass-hook-trust`: you review and trust them in Codex, which is itself one of the checks (C7).

The profile keeps the credentials you entered for the probe. Delete it when done (`rm -rf <profile>`); the script prints the path. Both hosts leave a detached process running from the profile — Codex's `codex app-server daemon` (inside `codex-home`, which can self-update) and OpenCode's `opencode serve --service` (outlives the TUI; server-plugin changes need it restarted). Kill it before deleting the profile.

## Questions each probe answers

Probe IDs match the "Live probe" column of `docs/host-contracts.md`.

| Probe | Question | How |
|---|---|---|
| CX1 | C1: symlinked skill discovered; path the model sees (link or target) | Codex step 5 (`$qf-probe alpha beta` → `PATH:`) |
| CX2 | C2: `allowed-tools` / `argument-hint` tolerated | Codex step 5 (the skill loads at all) |
| CX3 | C3: `PostToolUse` for successful vs failed `apply_patch` | Codex steps 6–7; diff of `post-tool-use-ok.json`; no capture for the failed patch (a failed shell command does produce `PostToolUse-Bash`) |
| CX4 | C4: `Stop` with `{}` / `{"systemMessage"}` valid, shown, not continued | Codex step 8 |
| CX5 | C5: `additionalContext` for `startup`, `resume`, `compact`; duplication on resume | Codex steps 4, 9, 11; diff of `session-start.json` |
| CX6 | C6: `$<name> <args>` invocation | Codex step 5 (`ARGS:`) |
| CX7 | C7: untrusted hooks skipped; `/hooks` review; changed hooks re-reviewed | Codex steps 2, 3, 12 |
| — | `stop.json`, `session-end.json` key paths and value types | Codex steps 8, 10; diff |
| OC1 | O1: symlinked plugin directory; `.`, `./tui`, `./rpc` load | OpenCode step 2 (`server-setup`, `tui-setup`) |
| OC2 | O2: `@opencode/plugin/*` resolve with no `node_modules` | OpenCode step 2 (`server-imports`, no `ERROR:`) |
| OC3 | O3: one `setup` per Location; session directory; RPC routed by Location | OpenCode steps 5 and 8 (`session-get`, second `server-setup`, toast text) |
| OC4 | O4: `execute.after` for `write`/`edit`/`patch`, ok and failed | OpenCode step 4; diff of the six `execute-after-*` fixtures. Steps 4a–d need a non-GPT model (`write`/`edit`), 4e–f a GPT-5+ model (`patch` only). A declined permission prompt cannot be produced with default permissions (source-only) |
| OC5 | O5: `session.execution.succeeded` data | OpenCode step 5; diff of `execution-succeeded.json` |
| OC6 | O6: `skill.transform` entries, skill output shows the directory; plugin transforms never see disk skills | OpenCode step 6 (`skill-transform-early` / `-late` list no disk skill; `Base directory` line of the plugin skill) |
| OC7 | O7: `context` `system.push` reaches the model, also after compaction | OpenCode steps 3 and 7 |
| OC8 | O8: `@<name> <args>` invocation (picked from the `@` list); typed `@name` without picking attaches nothing | OpenCode step 6 |
| OC9 | O9: `ui.toast.show` from the TUI part | OpenCode step 5 |

After a run, update the affected rows in `docs/host-contracts.md`: set the confidence to `live` and add the date and host version. Before 2026-12-02 the probe narrowed `error.error` to its `_tag`, so older `execute-after-write-failed` captures report `error.error.path`/`actual` as missing.

## Checks Task 7 adds

Run these with the real plugin installed (`node bin/qualflare-ai.mjs install --host opencode` inside an `enter.sh` environment), then restart OpenCode's service (it is detached and survives TUI restarts). Do not run them from an agent.

1. Skills: the `@` list shows the eight skills (`qf-cover`, `qf-doctor`, `qf-fix`, `qf-hook`, `qf-init`, `qf-run`, `qf-state`, `qf-update`) once each. Repeat with the Codex install present: the `~/.agents/skills` entries win, and each must still resolve to the install.
2. Picking `@qf-state` from the `@` list (or `/skills`) runs it and reports the project state.
3. Context line: ask the model for `project_root` from its Qualflare context; it answers with the session directory. Run a manual compaction and ask again: the line is still present.
4. Enable the reminder (`/qf-hook on`, or `"stopHookEnabled": true` in `.qualflare/config.json`). With a non-GPT model (`write`/`edit`), then with a GPT-5+ model (`patch`), create a source file under `src/` without a test. A toast reading "Qualflare: N source file(s) changed without test updates. Run @qf-cover (pick it from the @ list) to add coverage." must be visibly seen (O9, R12). The same edit set must not toast twice.
5. No toast: after a failed edit (for example `edit` with an `oldString` that is not in the file), after a compaction in a session with no edits, and with `stopHookEnabled` off or absent.
6. A nested package (cd into a subdirectory of an initialized project) still sees the root config and context.
