import fs from "node:fs";
import path from "node:path";
import { ItemDecl, MigrationAdapter } from "@devshift/core";

/**
 * Gemini CLI adapter — detect/inspect scaffold.
 *
 * Storage model (verified against source `packages/core/src/config/storage.ts`):
 * everything lives under `~/.gemini` on every OS. Session recordings are
 * JSONL under `tmp/<project-short-id>/chats/`; current versions key project
 * dirs by short-ID (not cwd hash), which simplifies cross-machine copies.
 * Checkpoint shadow-git repos live under `history/`. Caveat: this machine
 * hosts an Antigravity-flavored layout, so verification needs a classic
 * Gemini CLI install.
 */
export const geminiCliAdapter: MigrationAdapter = {
  id: "gemini-cli",
  name: "Gemini CLI",
  verified: false,
  rootRelPath: ".gemini",

  detect(rootPath: string): boolean {
    return fs.existsSync(rootPath);
  },

  items: [
    { relPath: "settings.json", kind: "file", classification: "portable" },
    { relPath: "GEMINI.md", kind: "file", classification: "portable" },
    { relPath: "commands", kind: "dir", classification: "portable" },
    { relPath: "skills", kind: "dir", classification: "portable" },
    { relPath: "agents", kind: "dir", classification: "portable" },
    { relPath: "extensions", kind: "dir", classification: "portable" },
    {
      relPath: "tmp",
      kind: "dir",
      classification: "machine-specific",
      containsMachinePaths: true,
      note: "Session recordings (chats) + per-project logs and checkpoints.",
    },
    {
      relPath: "history",
      kind: "dir",
      classification: "machine-specific",
      note: "Checkpoint shadow-git repositories.",
    },
    { relPath: "oauth_creds.json", kind: "file", classification: "sensitive" },
    { relPath: "mcp-oauth-tokens.json", kind: "file", classification: "sensitive" },
    { relPath: "a2a-oauth-tokens.json", kind: "file", classification: "sensitive" },
    { relPath: "google_accounts.json", kind: "file", classification: "sensitive" },
  ],
};
