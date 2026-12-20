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

# How DevShift works

## The problem it solves

AI coding assistants keep their most valuable data — conversation history, tool-call transcripts, agent state, skills, memories — inside your user profile. When you switch computers, four things destroy a naive "copy the folder" backup:

1. **Live SQLite databases corrupt.** Assistants store sessions in write-ahead-logging SQLite databases. A raw file copy mid-write tears transactions apart; the restored history is truncated or the file is unusable.
2. **Credentials are dangerous baggage.** Sign-in tokens and keys travel silently in config folders and end up in backups, cloud drives, and shared machines.
3. **Caches bloat everything.** Image caches, logs, and temp folders routinely turn a 100 MB of real history into a 5 GB archive.
4. **Absolute paths break.** Session records store `C:\Users\OldName\projects\app`. On the new machine those paths point nowhere, and old conversations stop opening their projects.

DevShift addresses each one with a specific mechanism instead of hoping for the best.

## The journey — a complete migration, narrated

What follows is one full migration of **ZCode** from an old computer (`C:\Users\ibrahim`) to a new computer, exactly as it happens in a terminal. Every command's chapter below expands on what you see here.

**Chapter 1 — Look before you leap.** On the old computer, ask DevShift what exists:

```console
$ npx devshift scan

DevShift — Agent Discovery
Home: C:\Users\ibrahim

Registered 82 tools · installed 8 · with data 49 · verified adapters 1

Data found:
  ● ZCode (zcode) — terminal-agent — verified
      config: ~/.zcode 2.5 GB (size truncated)
      conversations: ~/.zcode/cli/db/db.sqlite 0 B
      conversations: ~/.zcode/cli/artifacts 605.3 MB
      skills: ~/.zcode/skills 98.4 KB
      sessions=568 · messages=60893 · parts=205397 · todos=2044
```

DevShift checked **82 tools it knows about** against this machine. It found ZCode's data (2.5 GB of it, including 568 sessions), plus Codex, OpenCode, Gemini and others — all reported with sizes, live counters, and an honest migration status. Nothing was touched: scanning is strictly read-only.

**Chapter 2 — See exactly what would travel.**

```console
$ npx devshift preview --apps zcode

ZCode (zcode) — verified
  Root: C:\Users\ibrahim\.zcode
  Stats: sessions=568 · messages=60893 · parts=205397
  Would package: 2.4 GB
  Sensitive (excluded; use --include-sensitive): 1.2 KB
  Planned items:
    ✓ cli/db/db.sqlite                ← will be snapshotted
    ✓ cli/artifacts/                  ← will be copied
    ✓ skills/                         ← will be copied
    ✗ v2/credentials.json (sensitive) ← excluded, on purpose
    ✗ tmp/ (regenerable)              ← skipped, on purpose
```

Every file is accounted for before anything happens: what's in, what's out, and why.

**Chapter 3 — Create the package.**

```console
$ npx devshift export --apps zcode

Migration preview
  Selected:   ZCode
  Excluded:   Claude Code, OpenAI Codex CLI, OpenCode, Gemini CLI
  Estimated:  2.4 GB
  Sensitive:  excluded (use --include-sensitive to override)
  Nothing has been modified yet.
Start export? [y/N] y

ZCode: snapshotting cli/db/db.sqlite (consistent copy of live database)…
ZCode: copying cli/artifacts/…
ZCode: copying skills/…

Package created: devshift-backup-2026-12-21-034001.zip
  Size: 604.8 MB
  Applications: zcode
```

One confirmation, then the magic: the session database was captured with **`VACUUM INTO`** — a bit-wise consistent snapshot taken *while ZCode was still running*. The result is a single 604.8 MB zip (the 2.4 GB shrinks because caches were skipped and the zip compresses). Inside it: `manifest.json` (what was taken, from where), `checksums.json` (a SHA-256 for every file), and `data/zcode/…` in ZCode's own native format — not a lossy text export.

**Chapter 4 — Carry it.** Copy the zip to the new computer: USB stick, cloud drive, `scp` — it is one ordinary file. Encrypt it on export (`--encrypt`) if it travels through someone else's cloud.

**Chapter 5 — Restore on the new computer.**

```console
$ npx devshift import devshift-backup-2026-12-21-034001.zip

Which applications do you want to restore?
  ❯ ○ ZCode  (604.8 MB · sessions=568)      ← space to select, enter to confirm

Restore plan
  ZCode: destination ~/.zcode will be created —
         the application itself is not installed here
Existing files will be backed up to a rollback directory and replaced. Continue? [y/N] y

Restoring ZCode → C:\Users\newname\.zcode
Restored: zcode
```

The import showed what the package *actually contains*, let you choose, declared the plan, and only then wrote files. Because `~/.zcode` didn't exist on the new machine, it was created — and the report says precisely that: *destination prepared*, not *application installed*.

**Chapter 6 — Fix the old machine's paths.** The restored database still remembers `C:\Users\ibrahim\projects\…` from the old computer:

```console
$ npx devshift import devshift-backup-2026-12-21-034001.zip --apps zcode --yes --remap "C:\Users\ibrahim=C:\Users\newname"

Restored: zcode
  Remap (zcode): 14 text file(s), 348 DB row(s)
```

The remap rewrote old absolute paths to new ones — inside text configs **and** inside the session database's path columns. Old conversations now open their projects on the new machine.

**Chapter 7 — Prove it worked.**

```console
$ npx devshift verify devshift-backup-2026-12-21-034001.zip

zcode:
  DB cli/db/db.sqlite: integrity ok
  DB v2/tasks-index.sqlite: integrity ok
  Result: OK

Verify: PASS
```

Every file re-hashed against the manifest, every database run through SQLite's `integrity_check`, every counter (568 sessions, 60,893 messages) compared against what export measured. `Verify: PASS` is evidence, not a claim.

---

## What DevShift will not do

- It will **not** migrate a tool it has not verified. Unverified tools show up in scans with honest labels (`detection only`, `data found (no adapter)`) and export refuses them. A green light is earned, not assumed.
- It will **not** migrate everything automatically. You select applications — one, several, or all — and confirm before anything happens. A machine with 50 detected tools migrates exactly the ones you pick.
- It will **not** silently carry credentials. Sensitive files are excluded unless you pass `--include-sensitive`, and the package then announces that it contains them.
- It will **not** overwrite carelessly. Replace mode moves every overwritten file into a rollback directory first; merge mode keeps existing files; databases are never merged, because merging two session histories corrupts both.
- It will **not** phone home. No account, no cloud, no telemetry. The registry of 82 tools is bundled inside the CLI and works offline.

---

# Installation

Requires **Node.js ≥ 24** (uses the built-in `node:sqlite`). No native dependencies.

```bash
# Run without installing (recommended for one-off migrations):
npx devshift scan

# Or install globally:
npm install -g devshift
```

---

# The commands

Six commands, one story: **scan → preview → export → (move the file) → import → verify**.
Each chapter below gives the definition, the syntax, a worked example, and the full option list.

---

## 1 · `devshift scan`

> **Definition.** The discovery command. It checks every tool in the bundled registry against this computer — executables, data directories, environment overrides, app installations — and reports where each tool's data lives, how large it is, and whether DevShift can migrate it. It is strictly read-only: scanning never creates, moves, deletes, exports or restores anything.

**Syntax**

```bash
devshift scan [--deep] [--no-sizes] [--json]
```

**Worked example**

```console
$ npx devshift scan                      # scan the current computer

DevShift — Agent Discovery               # the report header
Home: C:\Users\ibrahim                   # which home was scanned

Registered 82 tools · installed 8 · with data 49 · verified adapters 1
# ↑ the machine at a glance: how many tools DevShift knows (82),
#   how many show installation evidence (8), how many hold data (49),
#   and how many have a fully verified migration adapter (1)

Data found:
  ● ZCode (zcode) — terminal-agent — verified
      config: ~/.zcode 2.5 GB (size truncated)
      #   every storage path the registry knows for this tool, with its size;
      #   "size truncated" = the directory exceeded the 25,000-file
      #   measurement cap instead of making you wait
      conversations: ~/.zcode/cli/artifacts 605.3 MB
      skills: ~/.zcode/skills 98.4 KB
      sessions=568 · messages=60893 · parts=205397 · todos=2044
      #   live counters — read straight out of the application's own
      #   database by the verified adapter

  ● OpenAI Codex CLI (codex) — terminal-agent — detection only
      config: ~/.codex 1.5 GB
      conversations: ~/.codex/sessions 11.8 MB
      skills: ~/.agents/skills 80.9 MB shared
      #   "shared" = the universal agents skills directory that dozens of
      #   tools read; it does not count as this tool's own data

  ● Qwen Code (qwen-code) — terminal-agent — data found (no adapter)
      #   data exists, but no migration adapter is verified for it yet

Installed, no data found:
  ▲ JetBrains IDEs (jetbrains) — C:\Users\ibrahim\AppData\Local\Programs
      #   installation seen, but nothing to migrate yet

32 registered tools not detected on this computer — run `devshift list` for the full registry.
```

**How the detection works.** Four layers, merged per tool: (1) a filename index of your `PATH` directories plus known package-manager bins (npm, pnpm, bun, cargo, pipx, volta, scoop, Homebrew) — built once, then matched against all tools; (2) each tool's documented storage paths from the registry; (3) environment overrides such as `CODEX_HOME` and `CLAUDE_CONFIG_DIR`; (4) desktop install locations for IDEs. `--deep` adds Start Menu / Applications listing matches.

**Options**

| Option | Effect |
|---|---|
| `--deep` | Also match npm global package names and Start Menu / Applications entries. Slower; catches custom installs |
| `--no-sizes` | Skip size measurement — fastest scan |
| `--json` | Machine-readable full report for scripts and CI |

---

## 2 · `devshift list`

> **Definition.** The registry browser. It prints all 82 tools DevShift knows — installed or not — with their live status on this machine, their standard storage paths, and documentation links. Where `scan` answers "what is on this computer", `list` answers "what does DevShift support".

**Syntax**

```bash
devshift list [--installed] [--category <name>] [--json]
```

**Worked example**

```console
$ npx devshift list

DevShift registry — 82 tools (49 with data, 8 installed)

● ZCode              terminal-agent  verified         https://zcode…
    ~/.zcode          # the tool's primary path, shown under each row
● Claude Code        terminal-agent  detection only   https://docs.anthropic.com/en/docs/claude-code
    ~/.claude
● OpenAI Codex CLI   terminal-agent  detection only   https://developers.openai.com/codex/cli
    ~/.codex
○ Kiro CLI           terminal-agent  not tested
    ~/.kiro           # ○ = not on this computer — but DevShift still knows
                      # exactly where its data would live on a new machine
```

**Reading the marks**

| Mark | Meaning |
|---|---|
| `●` | data directories exist on this computer |
| `▲` | installed (executable / app found) but no data yet |
| `○` | not detected here — still registered, still has known destination paths |

**Options**

| Option | Effect |
|---|---|
| `--installed` | Only rows that are detected (`●` or `▲`) |
| `--category <name>` | `terminal-agent`, `ide`, `orchestrator`, `universal` |
| `--json` | Machine-readable registry with live statuses |

---

## 3 · `devshift preview`

> **Definition.** A dry run of the export, per file. It runs the same inventory the export uses — measuring and classifying every declared item — and prints exactly what would be packaged, what would be excluded, and why. It writes nothing.

**Syntax**

```bash
devshift preview [--apps <ids>] [--include-sensitive] [--json]
```

**Worked example**

```console
$ npx devshift preview --apps zcode

ZCode (zcode) — verified                # the adapter status
  Root: C:\Users\ibrahim\.zcode         # the data root that was measured
  Stats: sessions=568 · messages=60893 · parts=205397
  Would package: 2.4 GB                 # the real export estimate
  Sensitive (excluded; use --include-sensitive): 1.2 KB
  Planned items:
    ✓ cli/db/db.sqlite  2.1 GB          # ✓ = will be packaged (DB → consistent snapshot)
    ✓ cli/artifacts/    605.3 MB        # a trailing / means a directory
    ✓ skills/           98.4 KB
    ✗ v2/credentials.json  1.2 KB (sensitive)
                                        # ✗ = excluded; the reason is in parentheses
    ✗ cli/image-cache/     44.2 MB (regenerable)
                                        # caches are skipped on principle
```

**Options**

| Option | Effect |
|---|---|
| `--apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select |
| `--include-sensitive` | Show where sensitive files *would* land if included |
| `--json` | Machine-readable inventories |

---

## 4 · `devshift export`

> **Definition.** The packaging command. It creates one self-contained zip containing the selected applications' data in their **native formats** — live databases captured as consistent snapshots, caches skipped, credentials excluded unless explicitly requested — together with a manifest describing everything and SHA-256 checksums for every file.

**Syntax**

```bash
devshift export [-a|--apps <ids>] [-o|--output <path>]
                [--include-sensitive] [--encrypt] [--password <pw>]
                [--yes] [--json]
```

**Worked example**

```console
$ npx devshift export --apps zcode

Migration preview                       # the exact scope, before anything happens
  Selected:   ZCode
  Excluded:   Claude Code, OpenAI Codex CLI, OpenCode, Gemini CLI
  #             every other detected tool is named — you can see nothing
  #             else will be touched
  Detected but not migratable yet: OpenCode (opencode) — adapters unverified or pending
  Estimated:  2.4 GB
  Sensitive:  excluded (use --include-sensitive to override)
  Nothing has been modified yet.
Start export? [y/N] y                   # explicit confirmation

ZCode: snapshotting cli/db/db.sqlite (consistent copy of live database)…
  #   VACUUM INTO — a bit-wise consistent copy of the WAL database,
  #   correct even while ZCode is running and writing
ZCode: copying cli/artifacts/…
ZCode: copying skills/…

Package created: devshift-backup-2026-12-21-034001.zip
  Size: 604.8 MB                        # smaller than "would package": caches
  Applications: zcode                   #   skipped + zip compression
```

**What is inside the package**

```
devshift-backup-2026-12-21-034001.zip
├── manifest.json      # format version, source machine, per-file
│                      #   classifications, live stat counters
├── checksums.json     # a SHA-256 for every packaged file
└── data/
    └── zcode/…        # the application's own native data — never
                       #   converted to lossy text
```

**Encrypted variant**

```console
$ npx devshift export --apps zcode --encrypt
Package password: ████████████           # input hidden, asked twice
Package created: devshift-backup-….zip
```

The whole zip is encrypted (scrypt KDF + AES-256-GCM). Use this whenever the package travels through cloud storage or messaging.

**Options**

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Comma-separated application ids. Omitted → interactive multi-select. Non-interactive shells **must** pass this |
| `-o, --output <path>` | Output path. Default: `devshift-backup-<timestamp>.zip` in the current directory |
| `--include-sensitive` | Include credentials/tokens/private keys. Off by default; the package then says it contains them — keep it private and delete it after restore |
| `--encrypt` | Encrypt the package (scrypt + AES-256-GCM), interactive password |
| `--password <pw>` | Password non-interactively (weaker; prefer the prompt) |
| `--yes` | Skip the confirmation prompt (scripts) |
| `--json` | Print `{ packagePath, bytes }` at the end |

---

## 5 · `devshift import <package>`

> **Definition.** The restore command. It inspects a migration package, lets you choose which of its applications to restore, declares exactly what will happen to each destination, and then places the data into the correct native locations on this computer — with checksums verified before anything touches disk, and every overwritten file rolled back to a safety directory.

**Syntax**

```bash
devshift import <package> [-a|--apps <ids>] [--mode replace|merge]
                  [--remap <old=new>] [--yes] [--password <pw>]
```

**Worked example — first import on a fresh machine**

```console
$ npx devshift import devshift-backup-2026-12-21-034001.zip

Which applications do you want to restore?
  ❯ ○ ZCode  (604.8 MB · sessions=568)
      #   the menu shows what the package ACTUALLY contains;
      #   nothing is preselected — unselected apps are never touched.
      #   space = select, enter = continue

Restore plan
  ZCode: destination ~/.zcode will be created —
         the application itself is not installed here
      #   honest reporting: DevShift prepares the directory, it does
      #   not pretend to install the application

Existing files will be backed up to a rollback directory and replaced. Continue? [y/N] y

Restoring ZCode → C:\Users\newname\.zcode
Restored: zcode
```

**Worked example — re-import with path remapping**

```console
$ npx devshift import devshift-backup-2026-12-21-034001.zip --apps zcode --yes --remap "C:\Users\ibrahim=C:\Users\newname"

Restored: zcode
  Rollback of overwritten files: C:\Users\newname\.devshift-rollback-20261221-034512
      #   every file this import overwrote was first MOVED here —
      #   undo is a copy back, nothing is lost
  Remap (zcode): 14 text file(s), 348 DB row(s)
      #   the old machine's absolute paths were rewritten to the new
      #   machine's — inside text configs AND inside the session
      #   database's path columns. Old conversations open their projects again.
```

**Replace vs merge**

| Mode | Existing file | Existing database |
|---|---|---|
| `replace` (default) | moved to the rollback directory, then replaced | replaced (snapshot wins) |
| `merge` | **kept** — only new files are added | **kept** — the packaged DB is skipped with a warning, because merging two session databases corrupts history |

**Options**

| Option | Effect |
|---|---|
| `-a, --apps <ids>` | Restore only these ids from the package. Omitted → interactive multi-select among the package's contents |
| `--mode <mode>` | `replace` (default, with rollback safety) or `merge` (keep existing) |
| `--remap <old=new>` | Rewrite source-machine absolute paths — repeat for multiple mappings |
| `--yes` | Skip the replace-mode confirmation |
| `--password <pw>` | Password for an encrypted package |

---

## 6 · `devshift verify <package>`

> **Definition.** The proof command. It re-checks a restored environment against the package manifest — re-hashing every file, running SQLite's `integrity_check` on every snapshotted database, and comparing live application counters against what export measured. It exits `0` on pass and `1` on any failure, so scripts can rely on it.

**Syntax**

```bash
devshift verify <package> [--password <pw>] [--json]
```

**Worked example**

```console
$ npx devshift verify devshift-backup-2026-12-21-034001.zip

zcode:                                  # one block per application
  DB cli/db/db.sqlite: integrity ok     # PRAGMA integrity_check on every
  DB v2/tasks-index.sqlite: integrity ok#   snapshotted database
  Result: OK                            # checksums + missing files + counters
                                        #   all clean → OK
Verify: PASS                            # the final verdict
```

If anything drifted — a modified file, a missing artifact, a counter mismatch — the offending item is listed by name and the command ends `Verify: FAIL` with exit code `1`.

**Options**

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

```console
$ npx devshift export --apps zcode -o test.zip
$ npx devshift import test.zip --home "%TEMP%\fake-machine" --yes
$ npx devshift verify test.zip --home "%TEMP%\fake-machine"
# → Verify: PASS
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
