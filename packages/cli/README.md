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

## Why DevShift exists

Switching computers — or juggling several AI coding tools — means losing your history: chat sessions, tool-call transcripts, agent state, skills, memories, configuration. Backing up "the config folder" fails in four predictable ways:

1. **Live SQLite databases corrupt** when copied as plain files (they write ahead-of-time logs that a raw copy tears apart).
2. **Credentials are machine-bound and dangerous** to carry blindly.
3. **Caches and logs bloat** the backup to gigabytes of useless data.
4. **Absolute paths break** — every recorded `C:\Users\OldName\project` dies on a machine named differently.

DevShift solves each one specifically: consistent database snapshots, credentials excluded unless you opt in, caches always skipped, and a `--remap` system that rewrites old paths inside configs **and** session databases.

## Who it is for

| You | DevShift gives you |
|---|---|
| **A developer switching to a new PC** | One zip with your entire AI coding history, restored and verified on the new machine |
| **A power user running several AI tools** (ZCode + Claude Code + Codex + OpenCode + …) | A single command that finds them all and migrates only the ones you pick |
| **A consultant / IT admin setting up machines** | Scriptable, non-interactive commands (`--apps`, `--yes`, `--json`), verification with exit codes, encrypted transfer packages |
| **A cautious person** | Read-only scanning, explicit previews, confirmations, rollback of anything overwritten, and honest "not supported yet" labels instead of fake guarantees |

## How it works (the 30-second tour)

```
Registry        →  Discovery      →  Selection     →  Preview  →  Export  →  Transfer  →  Import  →  Verify
(82 known         (find tools        (you pick        (exact      (one zip,              (restore    (checksums,
 tools + their     + their data,      what to          scope,      consistent             only what   DB integrity,
 storage paths)    read-only)         migrate)         confirm)    DB snapshots)          you chose)  counters)
```

- The **registry** is bundled inside the CLI (82 tools, offline): for every known tool it stores the executables, per-platform data paths, npm package names, environment overrides, and what migration can honestly do.
- The **discovery engine** checks PATH directories, package-manager bins, data directories and env overrides — without creating or changing anything.
- **Nothing migrates unless you select it.** Discovery is comprehensive; migration is strictly selective.
- Export writes a versioned `manifest.json` + `checksums.json` (SHA-256) + each app's data in its **native format** — conversations are never converted to lossy text dumps.
- Import verifies checksums **before** touching disk, rolls back anything it overwrites, and never merges databases.
- Verify re-reads everything and proves the restore.

---

## Install

Requires **Node.js ≥ 24** (uses the built-in `node:sqlite`). No native dependencies.

```bash
# Run without installing (recommended for one-off migrations):
npx devshift scan

# Or install globally:
npm install -g devshift
```

---

## Quick start — migrate ZCode from this PC to a new PC

**1 · On the old computer — create the package:**

```bash
npx devshift export --apps zcode
# → devshift-backup-2026-12-21-0340.zip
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

Six commands, one mental model: **scan → preview → export → (move file) → import → verify**. Every command accepts `--help` and the global `--home <dir>` override (see [Simulating a second computer](#global-option--simulating-a-second-computer)).

---

## `devshift scan`

### What it is
The discovery command. It walks the bundled 82-tool registry and reports which tools exist on **this** computer, where their data lives, how big it is, and whether DevShift can migrate it.

### What it is for
Answering "what would I even migrate?" before committing to anything. It is the read-only map of your machine's AI tool landscape.

### Who it is for
Everyone, always, first. If you are unsure what AI tools are installed — or where a tool put its data — start here.

### How it works
Four independent detection layers, merged per tool:

1. **Executable discovery** — indexes every filename in your `PATH` directories plus known package-manager bin dirs (npm, pnpm, bun, cargo, pipx, volta, scoop, Homebrew) once, then matches all tools against that index (fast — no process is spawned per tool).
2. **Data-directory discovery** — checks each tool's documented storage paths from the registry (e.g. `~/.claude`, `%APPDATA%/Cursor`, `~/.config/opencode`).
3. **Environment overrides** — tools that can relocate their root (e.g. `CODEX_HOME`, `CLAUDE_CONFIG_DIR`) are resolved from the environment first.
4. **App installation evidence** — desktop IDEs are additionally checked in their install locations (`%LOCALAPPDATA%/Programs/...`, `/Applications`, `/opt`).

Sizes are measured by walking each existing data directory (capped at 25,000 files per directory — huge caches show `size truncated` instead of hanging). Directories shared by many tools (like the universal `~/.agents/skills`) are marked `shared` and never counted as a tool's own data. **Nothing is created, moved, deleted or exported.**

### Usage

```bash
devshift scan
```

```
DevShift — Agent Discovery
Home: C:\Users\ibrahim

Registered 82 tools · installed 8 · with data 49 · verified adapters 1

Data found:
  ● ZCode (zcode) — terminal-agent — verified
      config: ~/.zcode 2.5 GB (size truncated)
      conversations: ~/.zcode/cli/db/db.sqlite 0 B
      skills: ~/.zcode/skills 98.4 KB
      sessions=568 · messages=60893 · parts=205397
...
```

### Options

| Option | Effect |
|---|---|
| `--deep` | Also match npm global package names (`@openai/codex`, `@anthropic-ai/claude-code`, …) and Start Menu / Applications entries. Slower; catches custom installs |
| `--no-sizes` | Skip size measurement — fastest scan |
| `--json` | Machine-readable full report (for scripts and CI) |

### Reading the output

- Migration status per tool: **verified** (proven end-to-end), **detection only** (adapter exists but export is refused), **data found (no adapter)**, **not tested**.
- Environment-override roots are printed (`env override root: …`) so you can see when a tool stores data somewhere unusual.

---

## `devshift list`

### What it is
The registry browser. Shows all 82 registered tools with their **live** status on this computer — including tools that are *not* installed.

### What it is for
Seeing the full support surface without scanning: what DevShift knows about, each tool's standard paths, and its documentation link. This is the difference between "we know the tool" and "the tool is on this machine".

### Who it is for
Users deciding whether their tool is supported; contributors checking which entries need adapters; anyone who wants destination paths for a tool they plan to install later.

### How it works
Loads the bundled registry (offline), resolves each entry's platform paths against your home, and checks existence to decorate rows with status marks. No deep filesystem walking.

### Usage

```bash
devshift list
devshift list --installed
devshift list --category ide
```

Status marks:

| Mark | Meaning |
|---|---|
| `●` | data directories exist on this computer |
| `▲` | installed (executable / app found) but no data yet |
| `○` | not detected here — still registered, still has known destination paths |

### Options

| Option | Effect |
|---|---|
| `--installed` | Only rows that are detected (`●` or `▲`) |
| `--category <name>` | `terminal-agent`, `ide`, `orchestrator`, `universal` |
| `--json` | Machine-readable registry with live statuses |

---

## `devshift preview`

### What it is
A dry run of the export, per file.

### What it is for
Knowing **exactly** what would go into the package — every file, its size, its classification, and why anything is excluded — before anything is written.

### Who it is for
Careful users auditing what leaves the machine; anyone about to hand a package to someone else; script authors validating selections.

### How it works
Runs the same inventory the export uses — every declared item is measured and classified (`portable`, `machine-specific`, `sensitive`, `regenerable`, `unsupported`) — but writes nothing.

### Usage

```bash
devshift preview --apps zcode
devshift preview                # interactive picker
```

Each existing item prints with a mark:

| Mark | Meaning |
|---|---|
| `✓` | will be packaged |
| `✗` | excluded — the reason is shown in parentheses (`sensitive`, `regenerable`, `unsupported`) |

### Options

| Option | Effect |
|---|---|
| `--apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select |
| `--include-sensitive` | Show where sensitive files *would* land if included |
| `--json` | Machine-readable inventories |

---

## `devshift export`

### What it is
The packaging command. Creates **one self-contained zip** holding the selected applications' data in their native formats.

### What it is for
The "old computer" half of a migration. The output is a single file you carry anywhere — USB stick, cloud drive, `scp`.

### Who it is for
Anyone leaving a machine (or snapshotting one before a reinstall); IT admins preparing standard developer setups.

### How it works

1. Discover → you **select** applications (interactive multi-select, or `--apps`).
2. A **preview summary** is printed: selected, excluded, estimated size, sensitive-data note, and the line *"Nothing has been modified yet."* → explicit **confirm** (skipped with `--yes`).
3. Each selected app's items are staged according to classification: portable and machine-specific data is copied; **sensitive data only with `--include-sensitive`**; **regenerable caches always skipped**.
4. Every SQLite database is snapshotted with **`VACUUM INTO`** — a bit-wise consistent copy that is correct even while the application is running and writing. This is the step that makes "just copy the folder" fail and DevShift work.
5. `manifest.json` (source machine, classifications, counters) and `checksums.json` (SHA-256 per file) are written, then everything is zipped. With `--encrypt`, the zip is additionally encrypted (scrypt KDF + AES-256-GCM).

Export **refuses unverified adapters** on purpose — DevShift never ships data migration it has not proven.

### Usage

```bash
devshift export                                    # interactive
devshift export --apps zcode
devshift export --apps zcode,opencode -o D:\backup.zip
devshift export --apps zcode --encrypt             # password-protected package
```

### Options

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select. **Non-interactive shells must pass this** |
| `-o, --output <path>` | Output package path. Default: `devshift-backup-<timestamp>.zip` in the current directory |
| `--include-sensitive` | Include credentials/tokens/private keys. Off by default; if used, keep the package private and delete it after restore |
| `--encrypt` | Encrypt the package (scrypt + AES-256-GCM). Prompts twice for a password, input hidden |
| `--password <pw>` | Provide the password non-interactively (weaker; prefer the prompt) |
| `--yes` | Skip the confirmation prompt (scripts) |
| `--json` | Print `{ packagePath, bytes }` at the end |

---

## `devshift import <package>`

### What it is
The restore command. Places the selected applications' data from a package back into the correct native locations on **this** computer.

### What it is for
The "new computer" half of a migration — and the safe re-apply path after a reinstall.

### Who it is for
You, on the new machine; IT admins scripting standardized restores; anyone undoing a bad day via the rollback directory.

### How it works

1. The package is opened and its **real contents** shown (apps, sizes, counters) — you select what to restore from what the package actually contains. **Nothing is preselected.**
2. A **restore plan** is printed per selected app:
   - existing data found → `replace` will back it up and overwrite / `merge` will keep it;
   - nothing there yet → the destination **will be created**, and the report says *"the application itself is not installed here"* — directory preparation is never claimed as installation.
3. Confirm (unless `--yes`).
4. Checksums are verified **before** anything touches disk; a failed check aborts the restore.
5. Files are placed into each app's native structure. In `replace` mode every overwritten file is first **moved into a rollback directory** (`<home>\.devshift-rollback-<timestamp>`) — undo is a copy back. In `merge` mode existing files are kept and only new files are added; **databases are never merged** (merging two session databases would corrupt history — the packaged DB is skipped with a warning instead).
6. Optional `--remap OLD=NEW` rewrites the old machine's absolute paths — in text configs (both raw and JSON-escaped forms) **and** inside session databases via adapter hooks (e.g. ZCode's `session.directory`, `input_history`).
7. A final report lists restored apps, rollback location, remap counts, and any adapter notes (e.g. "sign in again — credentials were not migrated").

### Usage

```bash
devshift import devshift-backup-2026-12-21-0340.zip
devshift import backup.zip --apps zcode --mode replace --yes
devshift import backup.zip --remap "C:\Users\Old=C:\Users\New" --remap "D:\proj=E:\proj"
devshift import encrypted.zip --password "…"      # or let it prompt
```

### Options

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Restore only these ids from the package. Unselected apps are skipped with a log line — never touched |
| `--mode <mode>` | `replace` (default, with rollback safety) or `merge` (keep existing; databases never merged) |
| `--remap <old=new>` | Rewrite source-machine absolute paths; repeatable |
| `--yes` | Skip the replace-mode confirmation |
| `--password <pw>` | Password for an encrypted package |

---

## `devshift verify <package>`

### What it is
The proof command. Re-checks a restored environment against the package's manifest.

### What it is for
Confidence. "It restored" is a claim; "Verify: PASS" is evidence — every file byte-identical to what was exported, every database structurally sound, every counter matching.

### Who it is for
Anyone who just imported; IT admins who need scriptable success/failure (`exit code 0` = pass, `1` = fail); anyone auditing an old package against a machine.

### How it works
Three checks per application:

1. **Checksums** — every packaged file is re-hashed (SHA-256) and compared against `checksums.json`.
2. **Database integrity** — every snapshotted SQLite database gets `PRAGMA integrity_check`.
3. **Counters** — live stats (sessions, messages, …) recomputed through the adapter and compared with what export measured.

Results print per app with a final `Verify: PASS` / `Verify: FAIL`.

### Usage

```bash
devshift verify devshift-backup-2026-12-21-0340.zip
devshift verify backup.zip --password "…"
devshift verify backup.zip --json
```

### Options

| Option | Effect |
|---|---|
| `--password <pw>` | For encrypted packages |
| `--json` | Machine-readable results |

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
| `ctrl+a` | Select **everything in the registry** — never just the filtered rows |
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

This is also how DevShift tests itself — the automated suite performs a full simulated two-machine migration.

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

DevShift **never claims compatibility it has not tested** and never migrates every detected app automatically.

## Package safety model

| Classification | Behavior |
|---|---|
| `portable` | Copied as-is |
| `machine-specific` | Copied; embeds old absolute paths — fix with `--remap` after import |
| `sensitive` | **Excluded unless `--include-sensitive`** |
| `regenerable` | Always skipped (caches, logs, temp) |
| `unsupported` | Reported, never packaged |

Packages are plain zips you can inspect. Extraction is zip-slip-protected; checksums are verified **before** anything touches disk; encryption is scrypt + AES-256-GCM with a versioned header. Format details: [docs/package-format.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/package-format.md).

## FAQ

**`export` says "nothing to export — no verified adapter found data".**
No verified adapter detected data under the current home. Run `devshift scan`; if your tool shows *data found (no adapter)* or *detection only*, its migration isn't verified yet — that label is deliberate.

**The tool isn't installed on the new PC.**
Import still restores the data into the tool's standard directory and says *"destination prepared — install the application itself to use the restored data."* DevShift never installs third-party applications.

**My sessions show old paths / projects don't open.**
The package carries the old machine's absolute paths. Re-import with `--remap "C:\Users\OldName=C:\Users\NewName"` (or whatever mapping applies).

**Is my data private?**
Yes — everything is local: no account, no cloud, no telemetry. Packages are ordinary zips on your disk; encrypt them (`--encrypt`) before they leave your hands, and delete packages created with `--include-sensitive` after a successful restore.

**Why does `scan` show the same 80 MB "shared" skills directory under many tools?**
That's the universal `~/.agents/skills` directory read by dozens of agents. DevShift marks it `shared` and doesn't count it as a tool's own data.

## Development

```bash
git clone https://github.com/ibrahimkhan008/devshift && cd devshift
npm install
npm test        # 51 tests incl. a full simulated two-machine migration
npm run bundle  # single-file CLI build (what npm publishes)
```

Contribute a tool to the registry: [docs/registry.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/registry.md) · Write an adapter: [docs/adapters.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/adapters.md) · Package format: [docs/package-format.md](https://github.com/ibrahimkhan008/devshift/blob/main/docs/package-format.md)

## License

MIT
