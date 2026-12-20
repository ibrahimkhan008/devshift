# devshift

**Migrate your AI coding environment — conversations, sessions, skills, configuration — between computers.**

Local-first CLI. No account, no cloud, no telemetry. One self-contained package file you carry on a USB stick or cloud drive.

[![npm version](https://img.shields.io/npm/v/devshift)](https://www.npmjs.com/package/devshift)
[![CI](https://github.com/ibrahimkhan008/devshift/actions/workflows/ci.yml/badge.svg)](https://github.com/ibrahimkhan008/devshift/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/devshift)](https://github.com/ibrahimkhan008/devshift/blob/main/LICENSE)

```bash
npx devshift scan
```

## What it does

DevShift discovers **80+ AI coding tools** on your computer — Claude Code, OpenAI Codex CLI, Gemini CLI, OpenCode, ZCode, Cursor, Windsurf, Zed, Goose, Crush, Kiro, Droid, Antigravity, Qwen Code, Copilot CLI and more — and migrates the ones **you select** to another computer:

- **Complete conversation history** — live SQLite session databases are snapshotted with `VACUUM INTO` (a bit-wise consistent copy, safe even while the app is running), never naive-copied
- **Skills, agents, memories, plugins** — portable data moved as-is
- **Configuration** — settings migrated with classification
- **Credentials are excluded by default** — transferred only with an explicit opt-in
- **Caches, logs, temp files are always skipped**

Every adapter classifies its data as *portable*, *machine-specific*, *sensitive*, or *regenerable*. Nothing is ever copied blindly. Nothing is migrated unless you pick it.

## Migrate ZCode (or any tool) from this PC to a new PC

**1 · On the old computer — create the package:**

```bash
npx devshift export --apps zcode
# → devshift-backup-<timestamp>.zip
```

Interactive instead: `npx devshift export` opens a selectable list (search, arrow keys, space to select, ctrl+a select all, enter to confirm) showing sizes and counts — e.g. `ZCode: 568 sessions · 60,589 messages · 2.5 GB`.

Useful export options:

```bash
npx devshift export --apps zcode --encrypt                 # password-protect (scrypt + AES-256-GCM)
npx devshift export --apps zcode --include-sensitive       # also carry credentials (opt-in only)
npx devshift export -o D:\backup.zip --apps zcode          # choose output path
```

**2 · Move the one `.zip` file** to the new computer (USB, cloud drive, `scp` — your choice).

**3 · On the new computer — restore:**

```bash
npx devshift import devshift-backup-2026-12-21-0340.zip
```

You'll pick which applications to restore and confirm the plan (existing files are backed up to a rollback directory; existing data is never silently overwritten). Scripted version:

```bash
npx devshift import devshift-backup-....zip --apps zcode --mode replace --yes
```

- `--mode replace` — overwrite (old files rolled back to a safety directory)
- `--mode merge` — keep existing files; databases are never merged
- If the tool isn't installed on the new PC yet, DevShift prepares its standard directory and tells you: *destination prepared — install the application to use the restored data.*

**4 · Fix absolute paths from the old machine (usually needed):**

```bash
npx devshift import devshift-backup-....zip --remap "C:\Users\OldName=C:\Users\NewName"
```

`--remap OLD=NEW` rewrites the old machine's absolute paths inside configs **and** inside session databases (repeatable for multiple mappings).

**5 · Verify the result:**

```bash
npx devshift verify devshift-backup-....zip
# → per-file checksums, SQLite integrity_check on every restored DB, stat counters vs manifest
# → Verify: PASS
```

## Commands

| Command | What it does |
|---|---|
| `devshift scan` | Discover installed AI tools: executables, data dirs, sizes, session counts, migration status. Read-only. `--deep` adds npm-global + Start Menu checks; `--json` for machines |
| `devshift list` | The full 82-tool registry with live status (● data found · ▲ installed · ○ not detected). `--installed`, `--category`, `--json` |
| `devshift preview` | Exactly what an export would include, per file, with classifications |
| `devshift export` | Package selected apps into one zip. `--apps zcode,opencode` · `--encrypt` · `--include-sensitive` · `-o path` |
| `devshift import <pkg>` | Restore selected apps. `--apps` · `--mode replace\|merge` · `--remap OLD=NEW` · `--yes` |
| `devshift verify <pkg>` | Checksums + SQLite integrity + stat counters against the manifest |

Every command accepts `--home <dir>` to simulate another computer — you can test a full migration without owning a second machine:

```bash
npx devshift export --apps zcode -o test.zip
npx devshift import test.zip --home "%TEMP%\fake-machine" --yes
npx devshift verify test.zip --home "%TEMP%\fake-machine"
```

## Discovery, not auto-migration

`scan`/`list` show three different things, always kept apart:

- **Registered** — DevShift knows the tool and its storage layout (82 tools bundled, fully offline)
- **Detected** — found on this computer (executable and/or data directories)
- **Verified** — a migration adapter has proven export → restore → the app reopens its history

| Tool | Status |
|---|---|
| ZCode | ✅ verified end-to-end |
| Claude Code, Codex, Gemini CLI, OpenCode | 🔍 adapters detect & report; export refused until verified |
| 75+ others | 👁 registered & discoverable, standard destination paths known |

DevShift **never claims compatibility it has not tested** and never migrates every detected app automatically — discovery is comprehensive, migration is strictly selective.

## Requirements

Node.js ≥ 24 (uses the built-in `node:sqlite`). No native dependencies, no telemetry, works fully offline.

## Development

```bash
git clone https://github.com/ibrahimkhan008/devshift && cd devshift
npm install
npm test        # 51 tests incl. a full simulated two-machine migration
npm run bundle  # single-file CLI build
```

See [docs/registry.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/registry.md) to add a tool to the registry and [docs/package-format.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/package-format.md) for the archive layout.

## License

MIT
