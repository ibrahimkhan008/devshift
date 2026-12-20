# DevShift package format (v1)

A migration package is a single zip file (optionally encrypted) containing:

```
devshift-backup-<timestamp>.zip
├── manifest.json          # versioned description of the migration
├── checksums.json         # sha256 of every other file in the archive
└── data/
    └── <appId>/           # native application data, relative to the app root
        ├── cli/db/db.sqlite
        ├── skills/…
        └── …
```

Native formats are preserved exactly — databases are packaged as consistent
standalone snapshots (SQLite `VACUUM INTO`), transcripts stay JSONL, configs
stay JSON/TOML. DevShift never converts session data to text dumps.

## manifest.json

```json
{
  "formatVersion": 1,
  "generator": { "name": "devshift", "version": "0.1.0" },
  "createdAt": "2026-12-21T02:00:00.000Z",
  "source": {
    "platform": "win32",
    "home": "C:\\Users\\example",
    "username": "example"
  },
  "applications": [
    {
      "id": "zcode",
      "name": "ZCode",
      "verified": true,
      "rootRelPath": ".zcode",
      "includeSensitive": false,
      "items": [
        {
          "relPath": "cli/db/db.sqlite",
          "kind": "sqlite-db",
          "classification": "machine-specific",
          "sizeBytes": 1158266880,
          "packaged": true
        }
      ],
      "stats": { "sessions": 568, "messages": 60558 },
      "dbSnapshots": [
        { "sourceRelPath": "cli/db/db.sqlite", "method": "VACUUM INTO" }
      ]
    }
  ]
}
```

- `items[].classification` — one of `portable`, `machine-specific`,
  `sensitive`, `unsupported`, `regenerable`.
- `items[].packaged` — whether the file is actually in the archive
  (sensitive/regenerable/unsupported items are measured but not packaged).
- `stats` — application counters measured at export; `verify` compares them
  after restore.

## checksums.json

```json
{
  "algorithm": "sha256",
  "files": {
    "manifest.json": "…",
    "data/zcode/cli/db/db.sqlite": "…"
  }
}
```

`checksums.json` cannot contain its own hash and is the only unpackaged
entry. Keys are archive-relative POSIX paths.

## Encryption

Encrypted packages (`.dsm.zip`, or any package starting with the `DSF1`
magic) use password-based AES-256-GCM:

```
"DSF1" | u32le header-length | header JSON | ciphertext | 16-byte GCM tag
header = { "v": 1, "kdf": "scrypt", "scrypt": { "N": 16384, "r": 8, "p": 1 },
           "salt": <b64>, "iv": <b64> }
```

The password never touches disk and is not stored in the package.

## Import safety rules

- Every checksummed file is verified **before** any file is placed.
- `replace` mode moves overwritten files into
  `<home>/.devshift-rollback-<timestamp>/<appId>/…`.
- `merge` mode never modifies existing files and **never merges databases** —
  an existing database is kept and reported.
- Archive entry names are resolved and checked against the destination root
  (zip-slip protection); yauzl's own entry validation runs as a second layer.
- Archive entry names are POSIX paths; `import` re-separates for the host OS.
