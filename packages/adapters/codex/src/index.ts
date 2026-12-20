import fs from "node:fs";
import path from "node:path";
import { ItemDecl, MigrationAdapter } from "@devshift/core";

/**
 * OpenAI Codex CLI adapter — detect/inspect scaffold.
 *
 * Storage model (verified against source `codex-rs/rollout` + docs):
 * everything under `CODEX_HOME` (default `~/.codex`). Sessions are
 * self-describing rollout JSONL under `sessions/YYYY/MM/DD/` — note the
 * date folders use LOCAL time, so one session can span date folders across
 * timezones. Newer builds split live state across several sqlx-managed
 * SQLite databases. OpenAI documents copying `auth.json` between machines
 * but explicitly does not support session migration (issue #43258).
 */
export const codexAdapter: MigrationAdapter = {
  id: "codex",
  name: "OpenAI Codex CLI",
  verified: false,
  rootRelPath: ".codex",

  detect(rootPath: string): boolean {
    return fs.existsSync(rootPath);
  },

  items: [
    {
      relPath: "config.toml",
      kind: "file",
      classification: "machine-specific",
      note: "Contains per-project trust paths.",
    },
    { relPath: "AGENTS.md", kind: "file", classification: "portable" },
    { relPath: "version.json", kind: "file", classification: "portable" },
    { relPath: "history.jsonl", kind: "file", classification: "machine-specific" },
    { relPath: "session_index.jsonl", kind: "file", classification: "portable" },
    {
      relPath: "sessions",
      kind: "dir",
      classification: "machine-specific",
      containsMachinePaths: true,
      note: "Rollout JSONL transcripts; date folders use local time.",
    },
    { relPath: "skills", kind: "dir", classification: "portable" },
    { relPath: "rules", kind: "dir", classification: "portable" },
    { relPath: "prompts", kind: "dir", classification: "portable" },
    { relPath: "state_5.sqlite", kind: "sqlite-db", classification: "machine-specific" },
    { relPath: "thread_history_1.sqlite", kind: "sqlite-db", classification: "machine-specific" },
    { relPath: "goals_1.sqlite", kind: "sqlite-db", classification: "machine-specific" },
    { relPath: "memories_1.sqlite", kind: "sqlite-db", classification: "machine-specific" },
    { relPath: "queue_1.sqlite", kind: "sqlite-db", classification: "machine-specific" },
    { relPath: "models_cache.json", kind: "file", classification: "regenerable" },
    { relPath: "cache", kind: "dir", classification: "regenerable" },
    { relPath: "packages", kind: "dir", classification: "regenerable" },
    { relPath: ".sandbox-bin", kind: "dir", classification: "regenerable" },
    { relPath: ".sandbox", kind: "dir", classification: "regenerable" },
    { relPath: "tmp", kind: "dir", classification: "regenerable" },
    { relPath: ".tmp", kind: "dir", classification: "regenerable" },
    { relPath: "plugins", kind: "dir", classification: "regenerable" },
    { relPath: "mcp-oauth-locks", kind: "dir", classification: "regenerable" },
    { relPath: "thread-writer-locks", kind: "dir", classification: "regenerable" },
    { relPath: "app-server-daemon", kind: "dir", classification: "regenerable" },
    { relPath: "app-server-control", kind: "dir", classification: "regenerable" },
    { relPath: "logs_2.sqlite", kind: "sqlite-db", classification: "regenerable" },
    { relPath: "auth.json", kind: "file", classification: "sensitive" },
    { relPath: "cap_sid", kind: "file", classification: "sensitive" },
    { relPath: ".sandbox-secrets", kind: "dir", classification: "sensitive" },
  ],
};
