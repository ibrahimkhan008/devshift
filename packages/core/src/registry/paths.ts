import path from "node:path";

import { PlatformPaths, ToolDefinition } from "./schema.js";

export type StorageKind = keyof Pick<
  ToolDefinition["storage"],
  "config" | "conversations" | "skills" | "agents" | "mcp"
>;

export const STORAGE_KINDS: StorageKind[] = [
  "config",
  "conversations",
  "skills",
  "agents",
  "mcp",
];

/**
 * Resolve one registry path entry (`~/x` or `%APPDATA%/x`) against `home`.
 * Windows bases are derived from the home so simulated homes in tests stay
 * hermetic; on real machines they coincide with the actual environment vars.
 */
export function resolvePathEntry(entry: string, home: string): string {
  const posix = entry.replaceAll("\\", "/");
  if (posix.startsWith("~/") || posix === "~") {
    return path.join(home, posix.slice(2));
  }
  const match = /^%([A-Z_]+)%(\/.*)?$/.exec(posix);
  if (match) {
    const base = knownBase(match[1] ?? "", home);
    if (base === null) return "";
    const rest = match[2] ?? "";
    return rest ? path.join(base, rest.slice(1)) : base;
  }
  // Entries must be anchored; anything else is a registry bug.
  throw new Error(`registry path entry must start with ~ or %VAR%: ${entry}`);
}

function knownBase(varName: string, home: string): string | null {
  switch (varName) {
    case "USERPROFILE":
    case "HOME":
      return home;
    case "APPDATA":
      return path.join(home, "AppData", "Roaming");
    case "LOCALAPPDATA":
      return path.join(home, "AppData", "Local");
    default:
      return null;
  }
}

/** Resolve a PlatformPaths block for the running platform. Empty parts are skipped. */
export function resolvePlatformPaths(paths: PlatformPaths | undefined, home: string): string[] {
  if (!paths) return [];
  const platform = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
  const entries = [...(paths.all ?? []), ...(paths[platform] ?? [])];
  const resolved: string[] = [];
  for (const entry of entries) {
    const full = resolvePathEntry(entry, home);
    if (full) resolved.push(full);
  }
  return resolved;
}

/**
 * Every storage path this tool may own on this platform, tagged by kind.
 * This is the single source used by discovery, `list`, and destinations.
 */
export interface ResolvedStoragePath {
  kind: StorageKind;
  path: string;
  /** Raw registry entry, for display. */
  raw: string;
  /** True when the directory is a shared hub (e.g. the universal ~/.agents/skills). */
  shared?: boolean;
}

export function resolveToolPaths(tool: ToolDefinition, home: string): ResolvedStoragePath[] {
  const out: ResolvedStoragePath[] = [];
  for (const kind of STORAGE_KINDS) {
    const platform = tool.storage[kind];
    if (!platform) continue;
    const platformKey = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
    const raws = [...(platform.all ?? []), ...(platform[platformKey] ?? [])];
    for (const raw of raws) {
      const full = resolvePathEntry(raw, home);
      if (!full) continue;
      out.push({
        kind,
        path: full,
        raw,
        ...(kind === "skills" && /^~\/(\.agents|\.config\/agents)\//.test(raw) ? { shared: true } : {}),
      });
    }
  }
  return out;
}
