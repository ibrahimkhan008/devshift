# devshift

**Migrate your AI coding environment — conversations, sessions, skills, configuration — between computers.**

Local-first CLI. No account, no cloud, no telemetry. One self-contained package file you carry on a USB stick or cloud drive.

[![npm version](https://img.shields.io/npm/v/devshift)](https://www.npmjs.com/package/devshift)
[![CI](https://github.com/ibrahimkhan008/devshift/actions/workflows/ci.yml/badge.svg)](https://github.com/ibrahimkhan008/devshift/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/devshift)](https://github.com/ibrahimkhan008/devshift/blob/main/LICENSE)

```bash
npx devshift scan
```

---

## What it does

DevShift discovers **80+ AI coding tools** on your computer — Claude Code, OpenAI Codex CLI, Gemini CLI, OpenCode, ZCode, Cursor, Windsurf, Zed, Goose, Crush, Kiro, Droid, Antigravity, Qwen Code, Copilot CLI and more — and migrates the ones **you select** to another computer:

- **Complete conversation history** — live SQLite session databases are snapshotted with `VACUUM INTO` (a bit-wise consistent copy, safe even while the app is running), never naive-copied
- **Skills, agents, memories, plugins** — portable data moved as-is
- **Configuration** — settings migrated with classification
- **Credentials are excluded by default** — transferred only with an explicit opt-in
- **Caches, logs, temp files are always skipped**

Every adapter classifies its data as *portable*, *machine-specific*, *sensitive*, or *regenerable*. Nothing is ever copied blindly. Nothing is migrated unless you pick it.

---

## Install

```bash
# Run without installing (recommended for one-off migrations):
npx devshift scan

# Or install globally:
npm install -g devshift

# Requires Node.js ≥ 24. No native dependencies. Works fully offline.
```

---

## Quick start — migrate ZCode from this PC to a new PC

**1 · On the old computer — create the package:**

```bash
npx devshift export --apps zcode
# → devshift-backup-<timestamp>.zip
```

Interactive instead: `npx devshift export` opens a selectable list showing sizes and counts — e.g. `ZCode: 568 sessions · 60,589 messages · 2.5 GB`.

**2 · Move the one `.zip` file** to the new computer (USB, cloud drive, `scp` — your choice). Add `--encrypt` on step 1 if it travels through cloud storage.

**3 · On the new computer — restore:**

```bash
npx devshift import devshift-backup-2026-12-21-0340.zip
```

You'll pick which applications to restore and confirm the plan. Scripted version:

```bash
npx devshift import devshift-backup-....zip --apps zcode --mode replace --yes
```

**4 · Fix absolute paths from the old machine (usually needed):**

```bash
npx devshift import devshift-backup-....zip --remap "C:\Users\OldName=C:\Users\NewName"
```

**5 · Verify the result:**

```bash
npx devshift verify devshift-backup-....zip
# → Verify: PASS
```

---

# Command reference

Every command also accepts `--help` (shows all options) and the global `--home <dir>` override (see [Simulating a second computer](#simulating-a-second-computer)).

## `devshift scan`

**Discover every registered AI tool on this computer. Strictly read-only** — it never creates, moves, deletes, exports or restores anything.

```bash
devshift scan
```

Output walks through three groups:

- **Data found** — tools whose data directories exist, with per-path sizes, live counters from verified adapters (e.g. `sessions=568 · messages=60893 · parts=205397`), migration status, and notes. Directories shared by many tools (like the universal `~/.agents/skills`) are marked `shared` and don't count as the tool's own data.
- **Installed, no data found** — executable seen on PATH, but nothing to migrate yet.
- A final line counts the registered tools **not detected** on this machine.

### Options

| Option | Effect |
|---|---|
| `--deep` | Also match npm global packages (`@openai/codex`, `@anthropic-ai/claude-code`, …) and Start Menu / Applications entries. Slower but catches custom installs |
| `--no-sizes` | Skip measuring directory sizes — fastest scan |
| `--json` | Machine-readable full report (pipe to a file, parse with anything) |

Notes: size measurement caps at 25,000 files per directory (huge caches show `size truncated` rather than hanging); environment overrides such as `CODEX_HOME` and `CLAUDE_CONFIG_DIR` are honored; unreadable directories are skipped silently.

## `devshift list`

**Show the full bundled registry** — all 82 tools, installed or not.

```bash
devshift list
```

Status marks on the left of each row:

| Mark | Meaning |
|---|---|
| `●` | data directories exist on this computer |
| `▲` | installed (executable / app found) but no data |
| `○` | not detected here — still registered, still has known destination paths |

### Options

| Option | Effect |
|---|---|
| `--installed` | Only rows that are detected (`●` or `▲`) |
| `--category <name>` | Filter: `terminal-agent`, `ide`, `orchestrator`, `universal` |
| `--json` | Machine-readable registry with live statuses |

## `devshift preview`

**Show exactly what an export would include — per file, before anything happens.** Read-only.

```bash
devshift preview --apps zcode
devshift preview                 # interactive picker
```

Each existing item prints with a mark: `✓` will be packaged, `✗` excluded with its reason (`sensitive`, `regenerable`, `unsupported`).

### Options

| Option | Effect |
|---|---|
| `--apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select |
| `--include-sensitive` | Show where sensitive files *would* land if included |
| `--json` | Machine-readable inventories |

## `devshift export`

**Create the migration package** — one zip containing a versioned `manifest.json`, a `checksums.json` (SHA-256 per file), and `data/<appId>/…` in each application's native format.

```bash
devshift export                          # interactive: pick apps, see summary, confirm
devshift export --apps zcode
devshift export --apps zcode,opencode -o D:\backup.zip
```

Flow: discover → select → **preview summary** (selected, excluded, estimated size, sensitive note, "nothing has been modified yet") → **confirm** → package. Only tools with a **verified** adapter and detected data are selectable; detected-but-unverified tools are listed as "not migratable yet" — export refuses them intentionally.

### Options

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select. Non-interactive shells **must** pass this |
| `-o, --output <path>` | Where to write the package. Default: `devshift-backup-<timestamp>.zip` in the current directory |
| `--include-sensitive` | Include credentials/tokens/private keys. **Off by default**; the package then deserves private handling and deletion after restore |
| `--encrypt` | Encrypt the whole package (scrypt KDF + AES-256-GCM). Prompts for a password twice, input hidden |
| `--password <pw>` | Provide the encryption password non-interactively (weaker — prefer the prompt) |
| `--yes` | Skip the confirmation prompt (for scripts) |
| `--json` | Print `{ packagePath, bytes }` at the end |

During export, SQLite databases are snapshotted with `VACUUM INTO` while the app may still be running; `regenerable` caches are always skipped; source data is never modified.

## `devshift import <package>`

**Restore selected applications from a package onto this computer.**

```bash
devshift import devshift-backup-2026-12-21-0340.zip
devshift import backup.zip --apps zcode --mode replace --yes
devshift import backup.zip --remap "C:\Users\Old=C:\Users\New" --remap "D:\projects=E:\projects"
```

Flow: inspect the package (real contents, sizes, counters) → **select which apps to restore** (nothing is preselected) → **restore plan** showing per app whether existing data will be replaced or kept → confirm → restore → report.

### Options

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Restore only these ids from the package. Omitted → interactive multi-select among the package's contents. Unselected apps are skipped with a log line — never touched |
| `--mode <mode>` | `replace` (default) — overwritten files are first **moved into a rollback directory** (`<home>\.devshift-rollback-<timestamp>`) so you can undo. `merge` — existing files are **kept**, new files added; **databases are never merged** — an existing DB is kept and the packaged one skipped with a warning, because merging session databases would corrupt history |
| `--remap <old=new>` | Rewrite absolute paths from the source machine — in text configs (both raw and JSON-escaped forms) **and** inside session databases via adapter hooks. Repeatable for multiple mappings |
| `--yes` | Skip the replace-mode confirmation |
| `--password <pw>` | Password for an encrypted package |

If a restored tool isn't installed on this computer, DevShift creates its standard directory and reports **"destination prepared — install the application itself to use the restored data"** — directory creation is never reported as an installation. Adapters may add post-restore notes (e.g. "sign in again — credentials were not migrated").

## `devshift verify <package>`

**Prove the restore.** Re-checksums every packaged file against `checksums.json`, runs SQLite `integrity_check` on every snapshotted database, and compares live application counters (sessions/messages/…) against what export measured.

```bash
devshift verify devshift-backup-2026-12-21-0340.zip
#  zcode:
#    DB cli/db/db.sqlite: integrity ok
#    Result: OK
#  Verify: PASS
```

Exit code `1` on any failure (missing file, checksum mismatch, corrupt DB, counter drift) — safe to use in scripts. `--password <pw>` for encrypted packages, `--json` for machine-readable output.

---

## Interactive selection

Any prompt that asks *which applications* opens the same terminal UI:

```
── Which applications do you want to migrate? ──────────
Search: █
↑↓ move · space select · ctrl+a select all · ctrl+d select none · type to search · enter confirm · esc cancel

❯ ● ZCode (~/.zcode)
  ○ OpenCode (.config/opencode)
```

| Key | Action |
|---|---|
| `↑` / `↓` | Move the cursor |
| `space` | Select / deselect the highlighted row |
| `ctrl+a` | Select **everything in the registry** — not just the filtered rows |
| `ctrl+d` | Deselect all |
| typing | Live search (matches name or id); selections are never lost while filtering |
| `enter` | Confirm the selection |
| `esc` / `ctrl+c` | Cancel — nothing happens |

Selected rows show a green `●`, unselected a hollow `○`.

## Global option — simulating a second computer

Every command accepts `--home <dir>`, redirecting the *entire engine* to an alternative home directory. Test a full migration without owning a second machine:

```bash
npx devshift export --apps zcode -o test.zip
npx devshift import test.zip --home "%TEMP%\fake-machine" --yes
npx devshift verify test.zip --home "%TEMP%\fake-machine"
```

---

## Discovery, not auto-migration

`scan`/`list` keep three states apart, always:

- **Registered** — DevShift knows the tool and its storage layout (82 tools bundled, fully offline)
- **Detected** — found on this computer (executable and/or data directories)
- **Verified** — a migration adapter has proven export → restore → the app reopens its history

| Tool | Status |
|---|---|
| ZCode | ✅ verified end-to-end |
| Claude Code, Codex, Gemini CLI, OpenCode | 🔍 adapters detect & report; export refused until verified |
| 75+ others | 👁 registered & discoverable, standard destination paths known |

DevShift **never claims compatibility it has not tested** and never migrates every detected app automatically — discovery is comprehensive, migration is strictly selective.

## Package safety model

| Classification | Behavior |
|---|---|
| `portable` | Copied as-is |
| `machine-specific` | Copied; embeds old absolute paths — fix with `--remap` after import |
| `sensitive` | **Excluded unless `--include-sensitive`** |
| `regenerable` | Always skipped (caches, logs, temp) |
| `unsupported` | Reported, never packaged |

Packages are plain zips you can inspect (`manifest.json` is zod-validated, `checksums.json` is SHA-256); extraction is zip-slip-protected and checksums are verified **before** anything touches disk. Encrypted packages use scrypt + AES-256-GCM. Details: [docs/package-format.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/package-format.md).

## Development

```bash
git clone https://github.com/ibrahimkhan008/devshift && cd devshift
npm install
npm test        # 51 tests incl. a full simulated two-machine migration
npm run bundle  # single-file CLI build (what npm publishes)
```

See [docs/registry.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/registry.md) to add a tool to the registry and [docs/adapters.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/adapters.md) to write an adapter.

## License

MIT
