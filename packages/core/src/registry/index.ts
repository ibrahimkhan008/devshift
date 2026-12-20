import { ALL_TOOLS } from "./tools.js";
import { ToolCategory, ToolDefinition } from "./schema.js";

export {
  Capability,
  MigrationStatus,
  Platform,
  PlatformPaths,
  ToolCapabilities,
  ToolCategory,
  ToolDefinition,
  ToolDetection,
  ToolStorage,
  migrationStatusLabel,
} from "./schema.js";
export { STORAGE_KINDS, ResolvedStoragePath, StorageKind, resolvePathEntry, resolvePlatformPaths, resolveToolPaths } from "./paths.js";

export const REGISTRY_VERSION = 1;

/** All bundled tool definitions (works fully offline — no network fetches). */
export function allTools(): ToolDefinition[] {
  return ALL_TOOLS;
}

export function getTool(id: string): ToolDefinition | undefined {
  return ALL_TOOLS.find((t) => t.id === id);
}

export function toolsByCategory(category: ToolCategory): ToolDefinition[] {
  return ALL_TOOLS.filter((t) => t.category === category);
}

export function searchTools(query: string): ToolDefinition[] {
  const q = query.trim().toLowerCase();
  if (!q) return ALL_TOOLS;
  return ALL_TOOLS.filter(
    (t) =>
      t.id.includes(q) ||
      t.name.toLowerCase().includes(q) ||
      (t.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
  );
}
