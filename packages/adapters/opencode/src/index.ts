import fs from "node:fs";
import path from "node:path";
import { ItemDecl, MigrationAdapter } from "@devshift/core";

/**
 * OpenCode adapter — detect/inspect scaffold.
 *
 * Storage model (verified against source `packages/core/src/global.ts`):
 * OpenCode uses literal XDG paths on EVERY OS — `~/.local/share/opencode`
 * for data even on Windows and macOS, `~/.config/opencode` for config
 * (separate root; multi-root support lands with the verified adapter).
 * Sessions/messages live in a single event-sourced WAL SQLite database
 * (`opencode.db`) whose `credential` table also stores provider secrets —
 * treat any package containing it as sensitive. `opencode debug paths`
 * reports runtime paths and should be preferred over hardcoding.
 */
export const opencodeAdapter: MigrationAdapter = {
  id: "opencode",
  name: "OpenCode",
  verified: false,
  rootRelPath: path.join(".local", "share", "opencode"),

  detect(rootPath: string): boolean {
    return fs.existsSync(rootPath);
  },

  items: [
    {
      relPath: "opencode.db",
      kind: "sqlite-db",
      classification: "machine-specific",
      containsMachinePaths: true,
      note: "Event-sourced session store; its `credential` table holds provider secrets — encrypt packages containing it.",
    },
    { relPath: "auth.json", kind: "file", classification: "sensitive" },
    { relPath: "storage", kind: "dir", classification: "portable" },
    { relPath: "tool-output", kind: "dir", classification: "portable" },
    { relPath: "snapshot", kind: "dir", classification: "regenerable" },
    { relPath: "shell", kind: "dir", classification: "regenerable" },
    { relPath: "log", kind: "dir", classification: "regenerable" },
    { relPath: "repos", kind: "dir", classification: "regenerable" },
    { relPath: "opencode-.db", kind: "file", classification: "regenerable" },
  ],
};
