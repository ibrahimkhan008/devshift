import fs from "node:fs";
import path from "node:path";

import { getHome } from "../paths.js";
import { MigrationAdapter } from "../types.js";
import {
  MigrationStatus,
  ToolDefinition,
  migrationStatusLabel,
} from "../registry/schema.js";
import { ResolvedStoragePath, resolveToolPaths } from "../registry/paths.js";
import { allTools } from "../registry/index.js";
import { PathIndex, buildPathIndex, findExecutables } from "./executable-finder.js";

export { migrationStatusLabel };

/** Hard cap so a huge cache directory can never make `scan` hang. */
const MAX_MEASURED_FILES = 25_000;

export interface DiscoveredPath extends ResolvedStoragePath {
  exists: boolean;
  sizeBytes: number;
  truncated?: boolean;
}

export interface DiscoveredTool {
  definition: ToolDefinition;
  installation: {
    detected: boolean;
    executablePaths: string[];
    appDirPaths: string[];
    /** Absolute data root from an environment override (e.g. CODEX_HOME). */
    envRoot?: string;
    npmGlobal?: boolean;
  };
  data: {
    detected: boolean;
    paths: DiscoveredPath[];
    totalBytes: number;
    /** True when the only hit is a shared hub (e.g. the universal skills dir). */
    sharedOnly?: boolean;
  };
  migration: {
    adapterAvailable: boolean;
    status: MigrationStatus;
    label: string;
  };
  destination: {
    /** Standard destination directories (config + conversations roots). */
    standardPaths: string[];
    directoriesExist: boolean;
  };
}

export interface DiscoveryReport {
  home: string;
  registered: number;
  installed: number;
  withData: number;
  verifiedAdapters: number;
  tools: DiscoveredTool[];
}

export interface DiscoverOptions {
  home?: string;
  /** Include package-manager and Start-Menu / Applications lookups. */
  deep?: boolean;
  /** Walk data directories for sizes (default true; --no-sizes to skip). */
  sizes?: boolean;
  /** Adapters used to derive migration status. */
  adapters: MigrationAdapter[];
  /** Prebuilt PATH index (used by tests); built lazily otherwise. */
  pathIndex?: PathIndex;
}

/**
 * Layered, strictly read-only discovery:
 *   1. executable lookup on PATH + known package-manager bin dirs
 *   2. per-tool storage paths from the registry (existence + optional size)
 *   3. environment-override roots (CODEX_HOME, CLAUDE_CONFIG_DIR, …)
 *   4. desktop app directories (IDE install evidence)
 *   5. `deep`: npm global tree + Start Menu / Applications listings
 *
 * Never creates, moves or deletes anything.
 */
export async function discoverTools(options: DiscoverOptions): Promise<DiscoveryReport> {
  const { adapters } = options;
  const home = options.home ?? getHome();
  const withSizes = options.sizes !== false;
  const index = options.pathIndex ?? buildPathIndex(home);
  const adapterById = new Map(adapters.map((a) => [a.id, a]));

  const tools: DiscoveredTool[] = [];
  for (const definition of allTools()) {
    tools.push(discoverTool(definition, home, index, adapterById, withSizes));
  }

  if (options.deep) {
    await applyDeepHints(tools, home, index);
  }

  const installed = tools.filter((t) => t.installation.detected).length;
  const withData = tools.filter((t) => t.data.detected).length;
  const verifiedAdapters = tools.filter((t) => t.migration.status === "VERIFIED").length;
  return { home, registered: tools.length, installed, withData, verifiedAdapters, tools };
}

function discoverTool(
  definition: ToolDefinition,
  home: string,
  index: PathIndex,
  adapterById: Map<string, MigrationAdapter>,
  withSizes: boolean,
): DiscoveredTool {
  // ── executables ──
  const executablePaths = definition.detection.executables.length
    ? findExecutables(definition.detection.executables, index)
    : [];

  // ── storage paths ──
  const resolved = resolveToolPaths(definition, home);
  const dataPaths: DiscoveredPath[] = resolved.map((p) => {
    const exists = pathExists(p.path);
    return {
      ...p,
      exists,
      ...(exists && withSizes ? measurePath(p.path) : { sizeBytes: 0 }),
    };
  });

  // ── env overrides relocate a tool's entire data root ──
  let envRoot: string | undefined;
  for (const override of definition.detection.envOverrides ?? []) {
    const value = process.env[override.var];
    if (value && pathExists(value)) {
      envRoot = value;
      break;
    }
  }

  // ── desktop app installation evidence ──
  const appDirPaths: string[] = [];
  const appDirs = definition.detection.appDirs;
  if (appDirs) {
    const platform = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
    for (const raw of appDirs[platform] ?? []) {
      const full = resolveAppDirEntry(raw, home);
      if (full && pathExists(full)) appDirPaths.push(full);
    }
  }

  const dataDetected = dataPaths.some((p) => p.exists && !p.shared) || envRoot !== undefined;
  const sharedOnly =
    !dataDetected && dataPaths.some((p) => p.exists && p.shared === true);
  const installationDetected = executablePaths.length > 0 || appDirPaths.length > 0;

  // ── migration status: registry × adapter × filesystem ──
  const adapter = definition.adapterId ? adapterById.get(definition.adapterId) : undefined;
  let status: MigrationStatus;
  if (adapter) {
    status = adapter.verified ? "VERIFIED" : "DETECTION_ONLY";
  } else if (dataDetected) {
    status = "DATA_FOUND";
  } else {
    status = "NOT_TESTED";
  }

  // ── destination ──
  const standardPaths = dedupe(
    resolved
      .filter((p) => p.kind === "config" || p.kind === "conversations")
      .map((p) => p.path),
  );
  const directoriesExist = standardPaths.length > 0 && standardPaths.every((p) => pathExists(p));

  return {
    definition,
    installation: {
      detected: installationDetected,
      executablePaths,
      appDirPaths,
      ...(envRoot !== undefined ? { envRoot } : {}),
    },
    data: {
      detected: dataDetected,
      paths: dataPaths,
      totalBytes: dataPaths.reduce((sum, p) => sum + p.sizeBytes, 0),
      ...(sharedOnly ? { sharedOnly: true } : {}),
    },
    migration: {
      adapterAvailable: adapter !== undefined,
      status,
      label: migrationStatusLabel(status),
    },
    destination: { standardPaths, directoriesExist },
  };
}

/**
 * An app-dir entry can name either a directory that *is* the installation
 * (`%LOCALAPPDATA%/Programs/cursor`) or a parent to scan for name matches
 * (`/Applications` with the tool name as an `.app`/subdir).
 */
function resolveAppDirEntry(raw: string, home: string): string | null {
  const posix = raw.replaceAll("\\", "/");
  if (posix.startsWith("~/")) return path.join(home, posix.slice(2));
  const match = /^%([A-Z_]+)%(\/.*)?$/.exec(posix);
  if (match) {
    const base =
      match[1] === "APPDATA"
        ? path.join(home, "AppData", "Roaming")
        : match[1] === "LOCALAPPDATA"
          ? path.join(home, "AppData", "Local")
          : null;
    if (!base) return null;
    return match[2] ? path.join(base, match[2].slice(1)) : base;
  }
  // Absolute system locations (/Applications, /opt, …) are used as-is.
  return raw;
}

function applyDeepHints(tools: DiscoveredTool[], home: string, index: PathIndex): void {
  // npm global tree: one process, all package names.
  const npmGlobal = npmGlobalPackages(home);
  // Start Menu / Applications listings for desktop apps.
  const launcherNames = launcherIndex(home);

  for (const t of tools) {
    const pkgNames = t.definition.detection.packageNames ?? [];
    if (pkgNames.some((p) => npmGlobal.has(p))) {
      t.installation.npmGlobal = true;
      t.installation.detected = true;
    }
    if (t.definition.category === "ide" && t.installation.appDirPaths.length === 0) {
      const names = [t.definition.name.toLowerCase(), ...(t.definition.aliases ?? []).map((a) => a.toLowerCase())];
      for (const name of names) {
        if (launcherNames.has(name)) {
          t.installation.detected = true;
          break;
        }
      }
    }
    void index;
  }
}

function npmGlobalPackages(home: string): Set<string> {
  const found = new Set<string>();
  // Read the global node_modules directly — no process spawn, no lock-in.
  const globalRoots = [
    path.join(home, "AppData", "Roaming", "npm", "node_modules"),
    path.join(home, ".npm-global", "lib", "node_modules"),
    path.join(home, ".local", "lib", "node_modules"),
    "/usr/lib/node_modules",
    "/usr/local/lib/node_modules",
    "/opt/homebrew/lib/node_modules",
  ];
  for (const root of globalRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith("@")) {
        let scoped: fs.Dirent[];
        try {
          scoped = fs.readdirSync(path.join(root, entry.name), { withFileTypes: true });
        } catch {
          continue;
        }
        for (const sub of scoped) {
          if (sub.isDirectory()) found.add(`${entry.name}/${sub.name}`);
        }
      } else if (entry.isDirectory()) {
        found.add(entry.name);
      }
    }
  }
  return found;
}

function launcherIndex(home: string): Set<string> {
  const names = new Set<string>();
  const roots =
    process.platform === "win32"
      ? [
          path.join(home, "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs"),
          "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",
        ]
      : process.platform === "darwin"
        ? ["/Applications", path.join(home, "Applications")]
        : ["/usr/share/applications", path.join(home, ".local", "share", "applications")];

  const walk = (dir: string, depth: number): void => {
    if (depth > 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else names.add(launcherName(entry.name));
    }
  };
  for (const root of roots) walk(root, 0);
  return names;
}

function launcherName(fileName: string): string {
  const lower = fileName.toLowerCase();
  const stripped = lower.replace(/\.(lnk|desktop|app|url)$/, "");
  return stripped;
}

function pathExists(full: string): boolean {
  try {
    fs.statSync(full);
    return true;
  } catch {
    return false;
  }
}

function measurePath(full: string): { sizeBytes: number; truncated?: boolean } {
  let sizeBytes = 0;
  let files = 0;
  let truncated = false;
  const walk = (dir: string): void => {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // permission errors are expected — measurement is best-effort
    }
    for (const entry of entries) {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) {
        files++;
        if (files > MAX_MEASURED_FILES) {
          truncated = true;
          return;
        }
        try {
          sizeBytes += fs.statSync(child).size;
        } catch {
          /* unreadable file — ignore */
        }
      }
    }
  };
  walk(full);
  return truncated ? { sizeBytes, truncated: true } : { sizeBytes };
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
