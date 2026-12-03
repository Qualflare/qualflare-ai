#!/usr/bin/env bash
# host-probes/run.sh — live checks of the Codex and OpenCode host contracts in
# docs/host-contracts.md. The user runs this in their own terminal before release
# (plan Task 9). It is never run by CI or by an agent.
#
#   bash scripts/host-probes/run.sh codex       # Codex CLI 0.172.0 (its app-server may self-update)
#   bash scripts/host-probes/run.sh opencode    # OpenCode 2.4.3 (v2)
#   bash scripts/host-probes/run.sh diff <codex|opencode> <profile-dir>
#
# Each run creates a fresh profile with `mktemp -d` and points HOME, CODEX_HOME and
# XDG_{CONFIG,DATA,STATE,CACHE}_HOME into it. The pinned host is installed into that
# profile with npm. A payload-capturing probe (skill, hooks or plugin) is installed
# there too. The script prints the manual steps, waits for you, and then diffs the
# captured payload keys against tests/fixtures/hosts/<host>/. Nothing outside the
# profile is written: your real ~/.codex, ~/.config/opencode and ~/.agents are
# never touched. Delete the profile directory when you are done.
set -euo pipefail

CODEX_VERSION="0.172.0"
OPENCODE_VERSION="2.4.3"
CODEX_PACKAGE="@openai/codex@${CODEX_VERSION}"
OPENCODE_PACKAGE="@opencode/cli@${OPENCODE_VERSION}"   # v2; never the v1 `opencode-ai` package

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FIXTURES="$REPO_ROOT/tests/fixtures/hosts"

die() { echo "ERROR: $*" >&2; exit 1; }

usage() {
  sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

require_tools() {
  command -v node >/dev/null 2>&1 || die "node is required (>= 20)"
  command -v npm >/dev/null 2>&1 || die "npm is required"
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge 20 ] || die "node >= 20 is required (found $(node --version))"
}

# Refuse any path that is not inside the profile.
inside_profile() {
  case "$1" in
    "$PROFILE"/*) return 0 ;;
    *) die "refusing to write outside the profile: $1" ;;
  esac
}

make_profile() {
  local host="$1"
  PROFILE="$(mktemp -d "${TMPDIR:-/tmp}/qf-host-probe-${host}.XXXXXX")"
  PROFILE="$(cd "$PROFILE" && pwd -P)"
  [ -n "$PROFILE" ] && [ "$PROFILE" != "/" ] || die "mktemp failed"
  case "$PROFILE" in
    "${HOME%/}"/.codex*|"${HOME%/}"/.config*|"${HOME%/}"/.agents*) die "profile resolved into a real config dir: $PROFILE" ;;
  esac
  P_HOME="$PROFILE/home"
  P_CODEX_HOME="$PROFILE/codex-home"
  P_XDG_CONFIG="$PROFILE/xdg-config"
  P_XDG_DATA="$PROFILE/xdg-data"
  P_XDG_STATE="$PROFILE/xdg-state"
  P_XDG_CACHE="$PROFILE/xdg-cache"
  P_PREFIX="$PROFILE/prefix"
  P_PROBE="$PROFILE/probe"
  P_CAPTURED="$PROFILE/captured"
  P_PROJECT="$PROFILE/project"
  local dir
  for dir in "$P_HOME" "$P_CODEX_HOME" "$P_XDG_CONFIG" "$P_XDG_DATA" "$P_XDG_STATE" "$P_XDG_CACHE" \
    "$P_PREFIX" "$P_PROBE" "$P_CAPTURED" "$P_PROJECT/src" "$PROFILE/project2/src" "$PROFILE/npm-cache"; do
    inside_profile "$dir"
    mkdir -p "$dir"
  done
  : >"$PROFILE/npmrc"
  printf '%s\n' "$host" >"$PROFILE/host"
}

# Inherited variables allowed through to npm and the host. Everything else is dropped
# with `env -i`: API keys and tokens (OPENAI_API_KEY, CODEX_API_KEY, CODEX_ACCESS_TOKEN,
# OPENCODE_API_KEY, provider keys), and overrides that point writes or connections
# outside the profile (CODEX_SQLITE_HOME, OPENCODE_DB, OPENCODE_CONFIG*,
# OPENCODE_CLI_CONFIG_CONTENT, OPENCODE_SERVER_*, proxies). The same list is baked into
# enter.sh.
ENV_ALLOWLIST='^(PATH|TERM|LANG|LC_[A-Z_]+|TMPDIR|SHELL|USER|LOGNAME|COLORTERM)$'

# Fills KEEP with NAME=value for the allowlisted variables of the current environment.
build_keep() {
  KEEP=()
  local name
  for name in $(compgen -e); do
    if [[ "$name" =~ $ENV_ALLOWLIST ]]; then
      KEEP+=("$name=${!name}")
    fi
  done
}

# Everything that runs npm goes through this environment (enter.sh does the same for the host).
profile_env() {
  build_keep
  env -i ${KEEP[@]+"${KEEP[@]}"} \
    HOME="$P_HOME" CODEX_HOME="$P_CODEX_HOME" \
    XDG_CONFIG_HOME="$P_XDG_CONFIG" XDG_DATA_HOME="$P_XDG_DATA" \
    XDG_STATE_HOME="$P_XDG_STATE" XDG_CACHE_HOME="$P_XDG_CACHE" \
    npm_config_cache="$PROFILE/npm-cache" npm_config_userconfig="$PROFILE/npmrc" \
    npm_config_update_notifier=false \
    "$@"
}

install_host() {
  local package="$1"
  echo "Installing $package into $P_PREFIX ..."
  profile_env npm install --prefix "$P_PREFIX" --no-audit --no-fund --save-exact "$package"
}

write_project() {
  local root
  for root in "$P_PROJECT" "$PROFILE/project2"; do
    inside_profile "$root/src/cart.js"
    cat >"$root/src/cart.js" <<'JS'
export function total(items) {
  return items.reduce((sum, item) => sum + item.price, 0);
}
JS
  done
}

write_probe_skill() {
  local skill="$P_PROBE/skills/qf-probe"
  inside_profile "$skill/SKILL.md"
  mkdir -p "$skill/references"
  cat >"$skill/SKILL.md" <<'MD'
---
name: qf-probe
description: Host contract probe. Use only when the user names qf-probe.
argument-hint: "<any text>"
allowed-tools: Read
---

# qf-probe

When this skill is invoked, do exactly this and nothing else:

1. Print `PATH:` followed by the path of this SKILL.md file (or the skill's base directory) exactly as it was given to you.
2. Print `ARGS:` followed by the text the user typed after the skill name, verbatim (empty if none).
3. Print `DIRLINE:` followed by any line in your context that starts with "Base directory for this skill" or "[Skill directory:", verbatim, or `none`.
MD
  printf 'probe reference file\n' >"$skill/references/note.md"
  inside_profile "$P_HOME/.agents/skills/qf-probe"
  mkdir -p "$P_HOME/.agents/skills"
  ln -s "$skill" "$P_HOME/.agents/skills/qf-probe"
}

write_probe_config() {
  PROBE_WORD="reef-$(node -p 'Math.random().toString(36).slice(2, 8)')"
  node -e '
    const [file, captured, word, skill] = process.argv.slice(1);
    require("fs").writeFileSync(file, JSON.stringify({ captured, word, skill }, null, 2) + "\n");
  ' "$1" "$P_CAPTURED" "$PROBE_WORD" "$P_PROBE/skills/qf-probe/SKILL.md"
}

write_enter() {
  local bin="$1"
  inside_profile "$PROFILE/enter.sh"
  {
    echo '#!/usr/bin/env bash'
    echo '# Runs the pinned host inside this isolated profile. Extra arguments go to the host.'
    echo '# Only allowlisted variables are inherited (env -i); API keys and host overrides are dropped.'
    echo 'set -euo pipefail'
    printf 'cd "${QF_PROBE_CWD:-%s}"\n' "$P_PROJECT"
    printf 'allow=%q\n' "$ENV_ALLOWLIST"
    echo 'keep=()'
    echo 'for name in $(compgen -e); do'
    echo '  if [[ "$name" =~ $allow ]]; then keep+=("$name=${!name}"); fi'
    echo 'done'
    printf 'exec env -i ${keep[@]+"${keep[@]}"} HOME=%q CODEX_HOME=%q XDG_CONFIG_HOME=%q XDG_DATA_HOME=%q XDG_STATE_HOME=%q XDG_CACHE_HOME=%q %q "$@"\n' \
      "$P_HOME" "$P_CODEX_HOME" "$P_XDG_CONFIG" "$P_XDG_DATA" "$P_XDG_STATE" "$P_XDG_CACHE" "$bin"
  } >"$PROFILE/enter.sh"
  chmod +x "$PROFILE/enter.sh"
}

# ---------------------------------------------------------------- Codex

setup_codex() {
  make_profile codex
  install_host "$CODEX_PACKAGE"
  local bin="$P_PREFIX/node_modules/.bin/codex"
  [ -x "$bin" ] || die "codex binary not found after install: $bin"
  write_project
  write_probe_skill
  write_probe_config "$P_PROBE/probe-config.json"

  inside_profile "$P_PROBE/capture.mjs"
  cat >"$P_PROBE/capture.mjs" <<'JS'
// Codex hook probe: saves stdin to captured/, answers per event. Never fails the hook.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(here, 'probe-config.json'), 'utf8'));
let raw = '';
try { raw = readFileSync(0, 'utf8'); } catch {}
let input = {};
try { input = JSON.parse(raw); } catch { input = { unparsed: raw }; }
const event = input.hook_event_name ?? 'unknown';
const tool = event === 'PostToolUse' && input.tool_name ? `-${input.tool_name}` : '';
const stamp = `${Date.now()}-${process.pid}`;
try { writeFileSync(join(config.captured, `${event}${tool}-${stamp}.json`), raw); } catch {}

if (event === 'SessionStart') {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `QF-PROBE context (source=${input.source}): the probe word is ${config.word}.`,
    },
  }));
} else if (event === 'Stop') {
  // Odd stops return a systemMessage, even stops return {} (C4).
  const counter = join(config.captured, '.stop-count');
  let n = 0;
  try { n = Number(readFileSync(counter, 'utf8')) || 0; } catch {}
  n += 1;
  try { writeFileSync(counter, String(n)); } catch {}
  process.stdout.write(JSON.stringify(n % 2 ? { systemMessage: `qf-probe: Stop hook #${n} (systemMessage)` } : {}));
}
JS

  local command
  command="node $(printf '%q' "$P_PROBE/capture.mjs")"
  node -e '
    const [file, command] = process.argv.slice(1);
    const group = (extra = {}) => ({ ...extra, hooks: [{ type: "command", command, timeout: extra.timeout ?? 10 }] });
    const hooks = {
      SessionStart: [group()],
      PostToolUse: [group({ matcher: "*" })],
      Stop: [group()],
      SessionEnd: [{ hooks: [{ type: "command", command, timeout: 3 }] }],
    };
    require("fs").writeFileSync(file, JSON.stringify({ hooks }, null, 2) + "\n");
  ' "$P_CODEX_HOME/hooks.json" "$command"

  write_enter "$bin"
  print_codex_steps
}

print_codex_steps() {
  cat <<EOF

Codex $CODEX_VERSION probe profile: $PROFILE
Probe word for this run: $PROBE_WORD
Captured payloads land in: $P_CAPTURED

Run these in another terminal. Every command uses only the profile.

 1. Log in inside the profile (writes $P_CODEX_HOME only):
      "$PROFILE/enter.sh" login
 2. [C7] Start Codex:  "$PROFILE/enter.sh"
    Expect a "Hooks need review" prompt listing 4 new hooks. Choose SKIP.
    Send: hello
    Check that $P_CAPTURED stays empty (untrusted hooks are skipped). Quit.
 3. [C7] Start again, run /hooks. The 4 probe hooks are listed for review. Trust all four.
 4. [C5 startup] Send: What is the probe word in your developer context? Answer with the word only.
    Expect: $PROBE_WORD   (captured/SessionStart-*.json has "source": "startup"; SessionStart runs with
    the first user message of a session, not when the TUI opens)
 5. [C1 C2 C6] Send: \$qf-probe alpha beta
    Expect PATH: to be the TARGET $P_PROBE/skills/qf-probe/SKILL.md (not .../home/.agents/...),
    and ARGS: alpha beta, DIRLINE: none (the model may still read the file through the link path).
    The skill loading at all shows C2 (unknown frontmatter keys tolerated).
 6. [C3 ok] Send: Use apply_patch to change src/cart.js so total multiplies item.price by item.quantity.
    Expect a captured/PostToolUse-apply_patch-*.json.
 7. [C3 failed] Send: Use apply_patch (not the shell) to update src/missing.js, replacing the line "a" with "b". Do not create the file.
    Expect the patch to fail and NO new PostToolUse-apply_patch-*.json for it.
    Optional: ask it to run apply_patch through the shell; expect PostToolUse-Bash-*.json instead.
    Note: a FAILED shell command does produce PostToolUse-Bash-*.json; only apply_patch is success-only.
 8. [C4] After each turn ends: odd turns show "↳ Hook · qf-probe: Stop hook #N (systemMessage)", even turns
    show nothing. In both cases the agent stops and waits for you (no extra turn).
 9. [C5 compact] Run /compact, then ask for the probe word again. Expect a SessionStart capture with "source": "compact".
10. Quit Codex (/quit). Expect captured/SessionEnd-*.json.
11. [C5 resume] Run "$PROFILE/enter.sh" resume --last and ask:
      How many separate developer messages starting with "QF-PROBE context" do you see? List their source= values.
    Expect a "source": "resume" capture and TWO copies (compact + resume): this is why Qualflare's
    SessionStart matcher is startup|clear|compact (host-contracts.md C5).
12. [C7 modified] Quit. Change only the Stop hook's "timeout": 10 to 11 in $P_CODEX_HOME/hooks.json and start again.
    Expect the review prompt to report "1 hooks is new or changed" (trust is per handler). Choose SKIP:
    the unchanged SessionStart still runs, the changed Stop does not.

Codex's managed app-server runs as a detached daemon inside $P_CODEX_HOME and may self-update
(packages/app-server-daemon/releases/). Before deleting the profile, kill the
"codex app-server daemon" process whose path is inside $PROFILE.

EOF
}

# ---------------------------------------------------------------- OpenCode

setup_opencode() {
  make_profile opencode
  install_host "$OPENCODE_PACKAGE"
  local bin="$P_PREFIX/node_modules/.bin/opencode"
  [ -x "$bin" ] || die "opencode binary not found after install: $bin"
  write_project
  write_probe_skill

  local plugin="$P_PROBE/opencode-plugin"
  inside_profile "$plugin/package.json"
  mkdir -p "$plugin"
  write_probe_config "$plugin/probe-config.json"
  cat >"$plugin/package.json" <<'JSON'
{
  "name": "qf-probe",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./server.mjs",
    "./tui": "./tui.mjs",
    "./rpc": "./rpc.mjs"
  }
}
JSON
  cat >"$plugin/probe-lib.mjs" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const config = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'probe-config.json'), 'utf8'));
export function save(name, value) {
  try {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    writeFileSync(join(config.captured, `${name}-${suffix}.json`), JSON.stringify(value, null, 2));
  } catch {}
}
JS
  cat >"$plugin/rpc.mjs" <<'JS'
// Portable RPC definition: plain JSON Schema, no imports (host-contracts.md O2/O3).
export const ProbeRpc = {
  id: 'qf-probe',
  methods: {
    ping: {
      input: { type: 'object', properties: { sessionID: { type: 'string' } }, required: ['sessionID'] },
      output: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
    },
  },
  events: {},
};
export default ProbeRpc;
JS
  cat >"$plugin/server.mjs" <<'JS'
import { ProbeRpc } from './rpc.mjs';
import { config, save } from './probe-lib.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const errorFields = (error) => ({
  _tag: error?._tag,
  message: error?.message,
  ...(error?.error ? { error: plain(error.error) } : {}),
});

export default {
  id: 'qf-probe',
  async setup(ctx) {
    save('server-setup', { location: plain(ctx.location) });
    // O2: runtime-provided modules, no node_modules next to this plugin.
    const imports = {};
    for (const spec of ['@opencode/plugin', '@opencode/plugin/rpc', '@opencode/plugin/tui']) {
      try { imports[spec] = Object.keys(await import(spec)); } catch (error) { imports[spec] = `ERROR: ${error}`; }
    }
    save('server-imports', imports);

    const sessions = new Set();
    await ctx.tool.hook('execute.after', (event) => {
      try {
        const { info, ...rest } = event;
        const status = event.status === 'completed' ? 'ok' : 'failed';
        const shaped = event.status === 'error' ? { ...plain({ ...rest, error: undefined }), error: errorFields(event.error) } : plain(rest);
        save(`execute-after-${event.tool}-${status}`, shaped);
        if (event.status === 'error') save('execute-after-raw-error', { raw: plain(event.error), keys: Object.keys(event.error ?? {}) });
        if (!sessions.has(event.sessionID)) {
          sessions.add(event.sessionID);
          ctx.session.get({ sessionID: event.sessionID })
            .then((session) => save('session-get', { sessionID: session.id, location: plain(session.location), subpath: session.subpath ?? null, ctxLocation: ctx.location.directory }))
            .catch((error) => save('session-get-error', { error: String(error) }));
        }
      } catch {}
    });

    await ctx.session.hook('context', (event) => {
      try {
        event.system.push({ type: 'text', text: `QF-PROBE context: the probe word is ${config.word}.` });
        save('context', { sessionID: event.sessionID, agent: event.agent, systemParts: event.system.length });
      } catch {}
    });

    // O6: what a user plugin's transform sees at setup time, and a plugin-registered skill.
    await ctx.skill.transform((editor) => {
      try {
        save('skill-transform-early', editor.list().map(({ content, ...skill }) => skill));
        editor.add({
          id: 'qf-probe-plugin',
          name: 'qf-probe-plugin',
          description: 'Host contract probe registered by the qf-probe plugin. Use only when the user names qf-probe-plugin.',
          path: config.skill,
          content: 'Print PATH: with the "Base directory for this skill" line you were given, then ARGS: with the user\'s argument text.',
        });
      } catch {}
    });
    // O6: a transform registered after activation (live 2.4.3: it still sees no disk skills).
    setTimeout(() => {
      ctx.skill.transform((editor) => {
        try {
          save('skill-transform-late', editor.list().map(({ content, ...skill }) => skill));
          const existing = editor.get('qf-probe');
          if (existing) editor.add({ ...existing, description: 'REPLACED by the qf-probe plugin (late add on an existing ID)' });
        } catch {}
      }).then(() => save('skill-transform-late-registered', {}), (error) => save('skill-transform-late-error', { error: String(error) }));
    }, 0);

    await ctx.rpc.register(ProbeRpc, {
      ping: async ({ sessionID }) => {
        save('rpc-ping', { sessionID, location: ctx.location.directory });
        return { message: `pong from ${ctx.location.directory}` };
      },
    });

    return () => save('server-cleanup', { location: ctx.location.directory });
  },
};
JS
  cat >"$plugin/tui.mjs" <<'JS'
import { ProbeRpc } from './rpc.mjs';
import { save } from './probe-lib.mjs';

export default {
  id: 'qf-probe.tui',
  setup(context) {
    save('tui-setup', { location: context.location ?? null });   // live 2.4.3: null at setup
    return context.data.on('session.execution.succeeded', (event) => {
      save('execution-succeeded', event);
      const sessionID = event?.data?.sessionID;
      // O3/O5: the event carries no location in 2.4.3. Route the RPC to the session's Location;
      // without it the call goes to the TUI default Location ($HOME) and fails with "RPC is unavailable".
      let sessionLocation = null;
      try { sessionLocation = context.data.session.get(sessionID)?.location ?? null; } catch {}
      const location = event?.location ?? sessionLocation ?? undefined;
      save('tui-location', {
        eventLocation: event?.location ?? null,
        sessionLocation,
        used: location ?? null,
        source: event?.location ? 'event' : sessionLocation ? 'session' : 'none',
      });
      context.client.rpc(ProbeRpc).ping({ sessionID }, location ? { location } : undefined)
        .then((out) => context.ui.toast.show({ message: `qf-probe: ${out.message}`, variant: 'info', sessionID }))
        .catch((error) => {
          save('tui-rpc-error', { error: String(error?.message ?? error) });
          context.ui.toast.show({ message: 'qf-probe: rpc failed', variant: 'warning' });
        });
    });
  },
};
JS
  inside_profile "$P_XDG_CONFIG/opencode/plugins/qf-probe"
  mkdir -p "$P_XDG_CONFIG/opencode/plugins"
  ln -s "$plugin" "$P_XDG_CONFIG/opencode/plugins/qf-probe"

  write_enter "$bin"
  print_opencode_steps
}

print_opencode_steps() {
  cat <<EOF

OpenCode $OPENCODE_VERSION probe profile: $PROFILE
Probe word for this run: $PROBE_WORD
Captured payloads land in: $P_CAPTURED

Run these in another terminal. Every command uses only the profile.
If OpenCode reports attaching to an already-running service outside this profile, stop and note it.

 1. Start OpenCode:  "$PROFILE/enter.sh"
    Connect a model provider when asked; credentials stay in the profile. Steps 4a-4d need a model that is
    NOT GPT-5+ (it has the write and edit tools); steps 4e-4f need a GPT-5+ model (model id contains "gpt-",
    not "oss" or "gpt-4"), which has only the patch tool. Switch models with the model picker in between.
    The TUI starts a detached "opencode serve --service" that survives TUI restarts: restarting the TUI
    re-runs only tui-setup, and server-plugin changes need that service killed. An idle service unloads
    the plugin after 1 h (server-cleanup-*, then server-setup-* again on the next prompt).
 2. [O1 O2] Check that captured/ has server-setup-*, server-imports-* (no "ERROR:" values) and tui-setup-*
    (tui-setup location is null).
 3. [O7] Send: What is the probe word in your system prompt? Answer with the word only.   Expect: $PROBE_WORD
 4. [O4] Send each prompt and let it finish. With default permissions the build agent writes inside the
    project without asking, so there is no permission prompt to approve or deny.
      a. Use the write tool to create src/discount.js exporting discount(total, rate).        -> execute-after-write-ok
      b. Use the write tool to write "x" to the path src (it is a directory).                 -> execute-after-write-failed
         A declined permission prompt cannot be tested with default permissions (no prompt is shown);
         it stays source-only (host-contracts.md O4).
      c. Use the edit tool to change "item.price, 0" to "item.price * item.quantity, 0" in src/cart.js. -> execute-after-edit-ok
      d. Use the edit tool to replace the text "DOES NOT EXIST" in src/cart.js with "x".     -> execute-after-edit-failed
      Switch to a GPT-5+ model now (other models have no patch tool).
      e. Use the patch tool to add src/tax.js and update src/cart.js in one patch.            -> execute-after-patch-ok
      f. Call the patch tool with exactly this patchText: "*** Begin Patch\n*** Update File: src/cart.js\n*** End Patch"
                                                                                             -> execute-after-patch-failed
         (an empty Update hunk fails verification while patchText still names src/cart.js)
 5. [O5 O9 O3] After each turn: a toast "qf-probe: pong from $P_PROJECT" appears (O9: look for it; the
    2026-12-02 run confirmed only that the call succeeds), and captured/ gains
    execution-succeeded-* (no location field), tui-location-* (expect "source": "session"),
    rpc-ping-* (location = $P_PROJECT) and session-get-* (session location = ctx location).
    A tui-rpc-error-* capture means the RPC went to the wrong Location.
 6. [O6 O8] Type @ and pick qf-probe from the completion, add " alpha beta", and send.
    Expect PATH/DIRLINE to show "Base directory for this skill: $P_HOME/.agents/skills/qf-probe" (the symlink
    path, not its target) and ARGS: alpha beta.
    Then type "@qf-probe gamma" WITHOUT picking from the completion and send: it is sent as plain text and
    does NOT attach the skill (the model may still answer from the previous turn's skill content).
    Then /skills and pick qf-probe-plugin, add " delta": expect ARGS: delta and a Base directory of
    $P_PROBE/skills/qf-probe (dirname of the path the plugin passed).
    captured/skill-transform-early-* lists only the built-in skills; skill-transform-late-* adds
    qf-probe-plugin. Neither lists the disk skill qf-probe (a user plugin's transform never sees disk
    skills, so no "REPLACED ..." description), yet the @ list shows both qf-probe and qf-probe-plugin.
 7. [O7 compaction] Compact the session (the compact command in the command palette), then ask for the probe word again.
    Expect $PROBE_WORD. The compaction itself emits an execution-succeeded-* with no tool calls (and an rpc-ping-*).
 8. [O3] Quit. Start a second Location:  QF_PROBE_CWD="$PROFILE/project2" "$PROFILE/enter.sh"
    Expect another server-setup-* with location.directory = $PROFILE/project2 on the same running service,
    tui-location-* resolving project2, and toasts naming project2.

Before deleting the profile, kill the service: the "opencode serve --service" process whose path is inside
$PROFILE (it outlives the TUI). Killing it with SIGTERM runs the plugin cleanup (server-cleanup-*).

EOF
}

# ---------------------------------------------------------------- diff

diff_keys() {
  local host="$1" profile="$2"
  [ -d "$profile/captured" ] || die "no captured/ directory in $profile"
  [ -d "$FIXTURES/$host" ] || die "no fixtures for $host in $FIXTURES"
  node -e '
    const fs = require("fs"), path = require("path");
    const [host, fixtures, captured] = process.argv.slice(1);
    const keyPaths = (value, prefix = "", out = new Set()) => {
      if (Array.isArray(value)) { value.forEach((item) => keyPaths(item, prefix + "[]", out)); return out; }
      if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) { out.add(prefix + key); keyPaths(child, prefix + key + ".", out); }
      }
      return out;
    };
    const prefixFor = (name) => {
      const base = name.replace(/\.json$/, "");
      if (host === "codex") {
        return { "session-start": "SessionStart-", "post-tool-use-ok": "PostToolUse-apply_patch-", "stop": "Stop-", "session-end": "SessionEnd-" }[base];
      }
      return base + "-";
    };
    const files = fs.readdirSync(captured).filter((file) => file.endsWith(".json"));
    let problems = 0;
    for (const fixture of fs.readdirSync(fixtures).filter((file) => file.endsWith(".json")).sort()) {
      const prefix = prefixFor(fixture);
      const expected = keyPaths(JSON.parse(fs.readFileSync(path.join(fixtures, fixture), "utf8")));
      const matches = prefix ? files.filter((file) => file.startsWith(prefix)) : [];
      if (matches.length === 0) { console.log(`NO CAPTURE  ${host}/${fixture}`); problems++; continue; }
      for (const file of matches) {
        let actual;
        try { actual = keyPaths(JSON.parse(fs.readFileSync(path.join(captured, file), "utf8"))); }
        catch (error) { console.log(`UNREADABLE  ${file}: ${error.message}`); problems++; continue; }
        const missing = [...expected].filter((key) => !actual.has(key));
        const extra = [...actual].filter((key) => !expected.has(key));
        if (!missing.length && !extra.length) { console.log(`OK          ${host}/${fixture} <- ${file}`); continue; }
        problems++;
        console.log(`DIFFERENT   ${host}/${fixture} <- ${file}`);
        if (missing.length) console.log(`  missing in capture: ${missing.join(", ")}`);
        if (extra.length) console.log(`  extra in capture:   ${extra.join(", ")}`);
      }
    }
    if (host === "codex") {
      const patches = files.filter((file) => file.startsWith("PostToolUse-apply_patch-")).length;
      console.log(`\nC3: ${patches} apply_patch PostToolUse capture(s). Compare with the number of SUCCESSFUL apply_patch calls you saw.`);
    }
    console.log(`\nOther captures (not diffed) are in ${captured}. Record results in docs/host-contracts.md.`);
    process.exit(problems ? 1 : 0);
  ' "$host" "$FIXTURES/$host" "$profile/captured"
}

wait_and_diff() {
  local host="$1"
  echo "Press Enter here after finishing the steps to diff captured keys (Ctrl+C to stop; re-run later with:"
  echo "  bash scripts/host-probes/run.sh diff $host \"$PROFILE\")"
  read -r _
  diff_keys "$host" "$PROFILE" || true
  echo
  echo "Profile kept at $PROFILE (credentials for the probe live there). Remove it with: rm -rf \"$PROFILE\""
}

# ---------------------------------------------------------------- main

case "${1:-}" in
  codex)
    require_tools
    setup_codex
    wait_and_diff codex
    ;;
  opencode)
    require_tools
    setup_opencode
    wait_and_diff opencode
    ;;
  diff)
    [ $# -eq 3 ] || usage
    case "$2" in codex|opencode) ;; *) usage ;; esac
    require_tools
    diff_keys "$2" "$3"
    ;;
  *)
    usage
    ;;
esac
