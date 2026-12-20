# Writing a DevShift adapter

An adapter teaches DevShift about one application's local data. The core
engine does the generic work (copying, snapshots, checksums, rollback);
the adapter only declares **what** the application stores and **how** it is
classified.

## The contract

```ts
export const myAppAdapter: MigrationAdapter = {
  id: "my-app",                    // stable identifier, used in packages
  name: "My App",
  verified: false,                 // becomes true ONLY after real verification
  rootRelPath: ".myapp",           // data root, relative to the user home

  detect(rootPath) { /* exists? */ },

  items: [
    // Declarative inventory. Every file the app owns MUST appear here with
    // an honest classification — unknown files must be surfaced, not ignored.
    { relPath: "settings.json", kind: "file", classification: "portable" },
    { relPath: "sessions.sqlite", kind: "sqlite-db", classification: "machine-specific",
      containsMachinePaths: true },
    { relPath: "auth.json", kind: "file", classification: "sensitive" },
    { relPath: "cache", kind: "dir", classification: "regenerable" },
  ],

  dynamicItems(rootPath) { /* glob-based extras, e.g. credential temp files */ },

  computeStats(rootPath) { /* counters: sessions, messages, … */ },
  remap(rootPath, mappings) { /* rewrite absolute source paths after restore */ },
  postRestoreNotes(rootPath) { /* reauthentication advice, etc. */ },
};
```

## Classification rules

| Class | Behavior |
|---|---|
| `portable` | packaged by default |
| `machine-specific` | packaged by default; embeds absolute paths — provide `remap` |
| `sensitive` | **excluded** unless `--include-sensitive` |
| `regenerable` | never packaged (caches, logs, temp) |
| `unsupported` | never packaged; reported in scan |

When in doubt, classify `sensitive`. Over-classifying costs one flag;
under-classifying leaks credentials.

## SQLite databases

Live assistant databases run in WAL mode. **Never** copy the raw file —
declare `kind: "sqlite-db"` and the engine snapshots it with `VACUUM INTO`
(consistent even while the application is running). For path remapping use
`replaceColumnsText`, which tolerates schema drift between app versions.

## Verification gate

`export` and `import` refuse adapters with `verified: false`. To earn
verification:

1. Test `scan`/`inspect` against a real installation.
2. Export a real package and restore it into a simulated home
   (`--home <dir>`).
3. Confirm the application itself opens its history from the restored data
   (resume a session, read old messages).
4. Set `verified: true` and document exactly what was tested — and what was
   not — in the adapter's header comment.

Do not claim native restoration that you have not watched work. If restore
is only possible at the data level (files land correctly but the app has no
session picker), say so in `postRestoreNotes` and the README matrix.

## Registering

Add the adapter to `packages/adapters/<id>`, reference it from the CLI's
adapter list, and add a row to the README matrix with an honest status.
