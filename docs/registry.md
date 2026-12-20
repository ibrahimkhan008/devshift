# The DevShift Tool Registry

The registry is the bundled, offline knowledge base of AI coding tools DevShift can
discover: `packages/core/src/registry/`. It works with no network access and no
installation — a registered tool is discoverable and gets standard destination
paths even on a machine that has never run it.

## The three-layer rule

Keep these apart. The registry test suite enforces the honesty rule.

| Layer | Lives in | Answers |
|---|---|---|
| **Registry entry** | `registry/tools.ts` | Where does this tool store data? What do we *know*? |
| **Discovery result** | `discovery/scanner.ts` | What did we actually find on *this* computer? |
| **Adapter** | `packages/adapters/*` | How do we migrate its data — proven how? |

A registry entry **without** an adapter is normal and useful (discovery +
destination paths). It must never claim `nativeRestore: true` — only adapters
that passed the full export → restore → verify loop against real data earn
`VERIFIED` status.

## Adding a tool

1. Add an entry to the right category array in `packages/core/src/registry/tools.ts`
   (`TERMINAL_AGENTS`, `IDES`, `ORCHESTRATORS`, `UNIVERSAL`).

2. Fill in what you *know*, and leave the rest honestly unknown:

   ```ts
   tool({
     id: "my-agent",                    // kebab-case, unique, matches adapter id if any
     name: "My Agent",
     category: "terminal-agent",
     exec: ["myagent"],                 // PATH lookup names (extensionless)
     npm: ["my-agent"],                 // optional: npm global package names (--deep)
     env: [{ var: "MYAGENT_HOME" }],    // optional: env-var root overrides
     config: { all: ["~/.myagent"], win32: ["%APPDATA%/MyAgent"] },
     conversations: { all: ["~/.myagent/sessions"] },
     skills: { all: ["~/.myagent/skills"] },
     caps: { settingsMigration: "partial" },  // everything else defaults to "unknown"
     docsUrl: "https://…",
     note: "anything a user should know",
   })
   ```

3. Path conventions:
   - `~/…` resolves against the user home (real or simulated with `--home`).
   - `%APPDATA%/…` and `%LOCALAPPDATA%/…` resolve under `<home>/AppData/{Roaming,Local}`
     so tests stay hermetic.
   - Per-platform blocks: `{ all, win32, darwin, linux }`.
   - Entries must be anchored (`~/` or `%VAR%/` or absolute) — the validator rejects
     bare relative paths.

4. Capability values: `true` / `false` (verified knowledge), `"partial"`
   (works for some data kinds or versions), `"unknown"` (not researched).
   **Rule:** `nativeRestore: true` requires an `adapterId`.

5. If the tool has a migration adapter, set `adapterId` to the adapter's id —
   discovery then derives `VERIFIED` / `DETECTION_ONLY` automatically.

6. Run the suite — `npx vitest run tests/registry.test.ts` — it validates
   uniqueness, path anchoring, executable presence, capability honesty and
   adapter references.

## Path research tips

- Install the tool in a VM or container and diff `$HOME` before/after first run.
- Check the tool's docs for env-var overrides (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`).
- Compare with the community catalogue in
  [vercel-labs/skills](https://github.com/vercel-labs/skills) (`docs/agents.md`)
  for skill-directory conventions — many agents read the universal
  `~/.agents/skills` directory, which is recorded as `shared` and never counts
  as owned data during discovery.

## Destination provisioning

`resolveDestinations(toolId, home)` returns the standard directories for a tool
on the current platform; `prepareDestinations([...], home)` creates missing ones
— only after the user explicitly selected that tool for restoration. Reports
must say **"destination prepared"**, never "application installed".
