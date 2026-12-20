# DevShift

**Migrate your AI coding assistant environment — including complete conversation history — between computers.**

Local-first CLI. No account, no cloud, no telemetry. One self-contained package you carry on a USB stick or cloud drive.

```bash
devshift scan      # detect installed AI tools, show what can be migrated
devshift preview   # exactly what an export would include
devshift export    # create a self-contained migration package
devshift import ./devshift-backup.zip   # restore on another computer
devshift verify    # validate a restore against the manifest
devshift list      # supported applications
```

## Why

Switching computers means losing your AI coding history: sessions, conversations, tool calls, agent state, skills, configurations. Backing up "the config folder" is not enough — live SQLite databases corrupt under naive copying, credentials are machine-bound, caches bloat packages, and absolute paths break projects.

DevShift never blindly copies directories. Every application adapter classifies its data as **portable**, **machine-specific**, **sensitive**, or **regenerable**, snapshots live databases consistently, and verifies the result.

## Universal discovery — 80+ tools, migrate only what you select

DevShift bundles a **tool registry** of 80+ AI coding agents, terminal CLIs, IDEs, orchestrators and shared config hubs (Claude Code, Codex, Gemini CLI, OpenCode, Cursor, Windsurf, Zed, Goose, Crush, Kiro, Droid, Antigravity, Qwen Code, Copilot CLI, …). `devshift scan` discovers them on your computer — executables on PATH, package-manager installs, data directories, environment overrides like `CODEX_HOME` — without creating or changing anything. Discovery is comprehensive; **migration is selective**: nothing is ever exported or restored unless you pick it (interactively or via `--apps`).

```bash
devshift list            # the full registry with live status (● data · ▲ installed · ○ not detected)
devshift scan            # what's on this machine: sizes, sessions, migration status
devshift scan --deep     # + npm global packages, Start Menu / Applications
devshift scan --json     # machine-readable inventory
```

Selection in the terminal is interactive (search, ↑↓ move, space select, ctrl+a select all, enter confirm) or scripted with `--apps zcode,opencode`.

Three states are always kept apart: **registered** (we know the tool), **detected** (it's on this machine), and **verified** (an adapter has proven migration end-to-end). For every registered tool DevShift also resolves its standard destination directories on a new computer and can prepare them on request — a prepared destination is reported as *prepared*, never as *installed*.

## Supported applications

| Application | Status | Migrates |
|---|---|---|
| **ZCode** | ✅ verified end-to-end | Session DB (consistent snapshot), artifacts, rollouts, skills, agents, memories, plugins, configs; sensitive credentials opt-in only |
| Claude Code | 🔍 detect/inspect only | — |
| Gemini CLI | 🔍 detect/inspect only | — |
| OpenAI Codex CLI | 🔍 detect/inspect only | — |
| OpenCode | 🔍 detect/inspect only | — |
| 75+ more | 👁 registered & discoverable | standard destination paths known; adapters welcome — see [docs/registry.md](docs/registry.md) |

**Verification policy:** an adapter is marked *verified* only after its full export → restore → verify loop has been proven against real application data, with databases reopening cleanly. Detect-only adapters can scan and report but export/import is refused — DevShift never claims compatibility it has not tested.

## How it works

1. **scan** — every adapter detects its application under the home directory and measures its data: counts (sessions, messages), sizes, classifications, and sensitive files.
2. **export** — selected data is staged and packaged into a single zip:
   - SQLite databases are snapshotted with `VACUUM INTO` — a bit-wise consistent copy of a **live** WAL database, safe even while the app is running.
   - `regenerable` caches are always skipped; `sensitive` data is excluded unless you explicitly pass `--include-sensitive`.
   - A versioned `manifest.json` records source machine, per-file classifications, and stat counters; `checksums.json` holds a SHA-256 for every packaged file.
3. **transfer** — the package is one file. Encrypt it (`--encrypt`) with scrypt + AES-256-GCM if it will leave your hands.
4. **import** — checksums are verified before anything touches disk; existing files are rolled back to a safety directory (replace mode) or left untouched (merge mode). Databases are never merged. Optional `--remap "OLD=NEW"` rewrites source-machine absolute paths inside configs and session databases.
5. **verify** — re-checksums every restored file, runs SQLite `integrity_check` on every restored database, and compares application stat counters against the manifest.

## Simulating a second computer

You do not need a second machine to test a migration:

```bash
devshift export --apps zcode -o test-package.zip
devshift import test-package.zip --home "%TEMP%\fake-machine" --yes
devshift verify test-package.zip --home "%TEMP%\fake-machine"
```

`--home` redirects every adapter to an alternative home directory.

## Install & develop

Requires Node.js ≥ 24 (built-in `node:sqlite`), no native dependencies.

```bash
npx devshift scan                # run without installing
npm install -g devshift          # or install globally
```

From source:

```bash
git clone https://github.com/ibrahimkhan008/devshift && cd devshift
npm install
npm run build   # tsc -b
npm test        # vitest — includes a full simulated two-machine migration
npm run bundle  # single-file CLI build (what npm publishes)
node packages/cli/dist/devshift.js scan
```

MIT licensed. See [docs/package-format.md](docs/package-format.md) for the archive layout, [docs/registry.md](docs/registry.md) to add a tool to the registry, and [docs/adapters.md](docs/adapters.md) to write an adapter.

## Engineering rules

- No desktop app, no web dashboard, no backend, no accounts, no mandatory cloud.
- No silent credential export; no conversation content in logs.
- Original source data is never modified during export.
- No fake compatibility claims — unsupported means unsupported.
