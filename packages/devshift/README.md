# DevShift

**Migrate your AI coding environment — conversations, sessions, skills, configuration — between computers.**

This package is a launcher. The CLI ships as [`@devshift/cli`](https://www.npmjs.com/package/@devshift/cli); installing either gives you the same `devshift` command.

```bash
npx devshift scan      # discover 80+ AI CLIs & IDEs on this machine (read-only)
npx devshift export    # package the apps you select
npx devshift import ./devshift-backup.zip
```

- Local-first: no account, no cloud, no telemetry.
- Live SQLite session databases are snapshotted consistently (`VACUUM INTO`), never raw-copied.
- Sensitive credentials are excluded unless you explicitly opt in.
- Discovery is comprehensive; migration is strictly selective.

Docs: https://github.com/ibrahimkhan008/devshift
