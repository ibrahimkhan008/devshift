import fs from "node:fs";
import path from "node:path";
import { AppInventory, InventoryItem, MigrationAdapter } from "./types.js";

function measureFile(fullPath: string): { exists: boolean; sizeBytes: number } {
  try {
    const st = fs.statSync(fullPath);
    return { exists: true, sizeBytes: st.size };
  } catch {
    return { exists: false, sizeBytes: 0 };
  }
}

function measureDir(fullPath: string): { exists: boolean; sizeBytes: number; fileCount: number } {
  let sizeBytes = 0;
  let fileCount = 0;
  const rec = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) rec(full);
      else if (entry.isFile()) {
        fileCount++;
        try {
          sizeBytes += fs.statSync(full).size;
        } catch {
          /* unreadable file — ignore for measurement */
        }
      }
    }
  };
  if (!fs.existsSync(fullPath)) return { exists: false, sizeBytes: 0, fileCount: 0 };
  rec(fullPath);
  return { exists: true, sizeBytes, fileCount };
}

/**
 * Build a full inventory for one adapter against `home`. This is the
 * reporting backbone of `devshift scan` and `devshift preview`.
 */
export async function buildInventory(
  adapter: MigrationAdapter,
  home: string,
): Promise<AppInventory> {
  const rootPath = path.join(home, adapter.rootRelPath);
  const detected = adapter.detect ? adapter.detect(rootPath) : fs.existsSync(rootPath);

  const declarations = [...adapter.items, ...(adapter.dynamicItems?.(rootPath) ?? [])];
  const items: InventoryItem[] = [];
  const warnings: string[] = [];
  let totalBytes = 0;

  for (const decl of declarations) {
    const full = path.join(rootPath, decl.relPath);
    let exists = false;
    let sizeBytes = 0;
    let fileCount: number | undefined;

    if (decl.kind === "dir") {
      const measured = measureDir(full);
      exists = measured.exists;
      sizeBytes = measured.sizeBytes;
      fileCount = measured.fileCount;
    } else {
      const measured = measureFile(full);
      exists = measured.exists;
      sizeBytes = measured.sizeBytes;
    }

    if (exists && decl.classification !== "regenerable" && decl.classification !== "unsupported") {
      totalBytes += sizeBytes;
    }
    if (exists && decl.classification === "sensitive") {
      warnings.push(
        `${decl.relPath}: sensitive — excluded unless you pass --include-sensitive`,
      );
    }
    if (exists && decl.classification === "unsupported") {
      warnings.push(`${decl.relPath}: unsupported — cannot be migrated reliably`);
    }
    items.push({ ...decl, exists, sizeBytes, ...(fileCount !== undefined ? { fileCount } : {}) });
  }

  let stats: Record<string, number> = {};
  if (detected && adapter.computeStats) {
    try {
      stats = await adapter.computeStats(rootPath);
    } catch (error) {
      warnings.push(
        `Stats unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    appId: adapter.id,
    appName: adapter.name,
    verified: adapter.verified,
    rootPath,
    rootRelPath: adapter.rootRelPath,
    detected,
    items,
    stats,
    totalBytes,
    warnings,
  };
}

/** Inventory every adapter; a failing adapter degrades to a warning, never a crash. */
export async function scanAll(
  adapters: MigrationAdapter[],
  home: string,
): Promise<AppInventory[]> {
  const inventories: AppInventory[] = [];
  for (const adapter of adapters) {
    try {
      inventories.push(await buildInventory(adapter, home));
    } catch (error) {
      inventories.push({
        appId: adapter.id,
        appName: adapter.name,
        verified: adapter.verified,
        rootPath: path.join(home, adapter.rootRelPath),
        rootRelPath: adapter.rootRelPath,
        detected: false,
        items: [],
        stats: {},
        totalBytes: 0,
        warnings: [
          `Scan failed: ${error instanceof Error ? error.message : String(error)}`,
        ],
      });
    }
  }
  return inventories;
}
