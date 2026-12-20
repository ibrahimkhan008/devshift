/**
 * Universal Tool Registry — schema.
 *
 * A registry entry is *knowledge* about an application: where it lives, where
 * it stores its data, and what DevShift can honestly do with that data.
 * Three things must never be conflated (see docs/registry.md):
 *
 *   1. Registry entry      — what we know about a tool (this file).
 *   2. Discovery result    — what the scanner actually found on this computer.
 *   3. Migration adapter   — code that understands and migrates its data.
 *
 * A registry entry with no adapter is still valuable: the scanner can detect
 * it and the destination resolver can prepare its standard directories.
 * It must never be presented as migration-supported.
 */

export type Platform = "win32" | "darwin" | "linux";

/**
 * `true`/`false` = verified knowledge. `"partial"` = works for some data
 * kinds or some versions. `"unknown"` = honestly not researched yet.
 */
export type Capability = boolean | "partial" | "unknown";

export type ToolCategory =
  /** Terminal coding agents and CLIs. */
  | "terminal-agent"
  /** Desktop IDEs and editors (including agent-aware ones). */
  | "ide"
  /** Tools that orchestrate other agents; their state is kept separately. */
  | "orchestrator"
  /** Shared directories / cross-tool configuration hubs. */
  | "universal";

/**
 * Path entries are home-relative POSIX strings in one of two forms:
 *   `~/…`        → resolved against the user home (real or simulated via --home)
 *   `%VAR%/…`    → resolved against a well-known base derived from the home
 *                  (%APPDATA% → <home>/AppData/Roaming, %LOCALAPPDATA% → <home>/AppData/Local)
 * Deriving Windows bases from the home keeps discovery correct for real
 * machines *and* hermetic for simulated homes in tests.
 */
export interface PlatformPaths {
  /** Same on every platform. */
  all?: string[];
  win32?: string[];
  darwin?: string[];
  linux?: string[];
}

export interface ToolDetection {
  /** Executable names to look up on PATH (extensionless). */
  executables: string[];
  /** npm package names matched in the global install tree (`scan --deep`). */
  packageNames?: string[];
  /** Where the application itself is installed (desktop IDEs). */
  appDirs?: PlatformPaths;
  /** Environment overrides that relocate the tool's data root (e.g. CODEX_HOME). */
  envOverrides?: { var: string; note?: string }[];
}

export interface ToolStorage {
  config?: PlatformPaths;
  conversations?: PlatformPaths;
  skills?: PlatformPaths;
  agents?: PlatformPaths;
  mcp?: PlatformPaths;
}

export interface ToolCapabilities {
  /** Native conversation history exists and can be read. */
  conversationExport: Capability;
  /** Conversations can be restored natively (same application). */
  nativeRestore: Capability;
  settingsMigration: Capability;
  skillsMigration: Capability;
}

export interface ToolDefinition {
  /** Stable id — kebab-case, unique. Matches adapter ids where one exists. */
  id: string;
  name: string;
  category: ToolCategory;
  aliases?: string[];
  detection: ToolDetection;
  storage: ToolStorage;
  capabilities: ToolCapabilities;
  /** Present when a migration adapter exists for this tool. */
  adapterId?: string;
  docsUrl?: string;
  note?: string;
}

/** Derived by discovery from registry + adapter + filesystem reality. */
export type MigrationStatus =
  /** A verified adapter migrated this tool's data end-to-end. */
  | "VERIFIED"
  /** An adapter exists but is not verified — detection and reporting only. */
  | "DETECTION_ONLY"
  /** No adapter, but the tool's data directories were found. */
  | "DATA_FOUND"
  /** Nothing found and no adapter. Registered for discovery + destinations. */
  | "NOT_TESTED";

export function migrationStatusLabel(status: MigrationStatus): string {
  switch (status) {
    case "VERIFIED":
      return "verified";
    case "DETECTION_ONLY":
      return "detection only";
    case "DATA_FOUND":
      return "data found (no adapter)";
    case "NOT_TESTED":
      return "not tested";
  }
}
