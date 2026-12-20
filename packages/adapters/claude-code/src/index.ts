import fs from "node:fs";
import path from "node:path";
import { ItemDecl, MigrationAdapter } from "@devshift/core";

/**
 * Claude Code adapter — detect/inspect scaffold.
 *
 * Storage model (verified against official docs + source):
 * - Session transcripts: `~/.claude/projects/<project>/<session>.jsonl`
 *   plus per-session subagent/tool-result directories. The `<project>`
 *   folder encoding is NOT officially documented — restore requires
 *   empirical verification (milestone 2).
 * - `.claude.json` (account, trust decisions, MCP) lives in the HOME ROOT,
 *   outside this adapter root; multi-root support lands with the verified
 *   adapter.
 * - Transcripts are swept after `cleanupPeriodDays` (default 30).
 */
export const claudeCodeAdapter: MigrationAdapter = {
  id: "claude-code",
  name: "Claude Code",
  verified: false,
  rootRelPath: ".claude",

  detect(rootPath: string): boolean {
    return fs.existsSync(rootPath);
  },

  items: [
    { relPath: "settings.json", kind: "file", classification: "portable" },
    { relPath: "skills", kind: "dir", classification: "portable" },
    { relPath: "commands", kind: "dir", classification: "portable" },
    { relPath: "agents", kind: "dir", classification: "portable" },
    { relPath: "plugins", kind: "dir", classification: "portable", excludes: ["cache"] },
    { relPath: "history.jsonl", kind: "file", classification: "machine-specific" },
    {
      relPath: "projects",
      kind: "dir",
      classification: "machine-specific",
      containsMachinePaths: true,
      note: "Session transcripts; project folder encoding is undocumented.",
    },
    { relPath: "file-history", kind: "dir", classification: "machine-specific" },
    { relPath: "tasks", kind: "dir", classification: "portable" },
    { relPath: "todos", kind: "dir", classification: "portable", note: "Legacy directory." },
    { relPath: "shell-snapshots", kind: "dir", classification: "regenerable" },
    { relPath: "debug", kind: "dir", classification: "regenerable" },
    { relPath: "statsig", kind: "dir", classification: "regenerable" },
    {
      relPath: ".credentials.json",
      kind: "file",
      classification: "sensitive",
      note: "Credential location is version-dependent (may be OS keychain).",
    },
  ],
};
