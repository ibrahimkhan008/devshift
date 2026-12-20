import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha256File, toPosix } from "./checksums.js";
import { getSourceUsername } from "./paths.js";
import { DevshiftPackage, writePackage } from "./package.js";
import { GENERATOR_NAME, GENERATOR_VERSION, Manifest, ManifestApplication } from "./manifest.js";
import { buildInventory } from "./scanner.js";
import { integrityCheck, snapshotDatabase, stripTablesFromSnapshot } from "./sqlite.js";
import { parseRemapArgs } from "./remap.js";
import {
  AppVerifyResult,
  ExportOptions,
  ExportResult,
  MigrationAdapter,
  RestoreOptions,
  RestoreResult,
  VerifyResult,
} from "./types.js";

function timestamp(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function copyDir(src: string, dest: string, excludes: string[]): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludes.includes(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d, excludes);
    else if (entry.isFile()) fs.copyFileSync(s, d);
    // Symbolic links are deliberately not followed (archive-safety).
  }
}

/**
 * Build a self-contained migration package from the selected, verified
 * adapters. Sensitive and regenerable data is never packaged unless the
 * user explicitly opted in to sensitive data.
 */
export async function exportPackages(
  adapters: MigrationAdapter[],
  home: string,
  opts: ExportOptions,
): Promise<ExportResult> {
  const log = opts.onProgress ?? (() => {});
  const selected = adapters.filter((a) => opts.apps.includes(a.id));
  if (selected.length === 0) {
    throw new Error(`No matching applications for --apps "${opts.apps.join(",")}"`);
  }
  for (const adapter of selected) {
    if (!adapter.verified) {
      throw new Error(
        `Refusing to export "${adapter.name}": the adapter is not verified yet ` +
          `(it can detect and report, but export/restore is not proven). ` +
          `This is intentional — DevShift never claims compatibility it has not tested.`,
      );
    }
  }

  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-export-"));
  try {
    const manifestApps: ManifestApplication[] = [];
    for (const adapter of selected) {
      const inventory = await buildInventory(adapter, home);
      if (!inventory.detected) {
        log(`${adapter.name}: not detected — skipping`);
        continue;
      }
      const root = inventory.rootPath;
      const appDir = path.join(stagingDir, "data", adapter.id);
      const dbSnapshots: Array<{ sourceRelPath: string; method: string }> = [];
      let packagedCount = 0;

      for (const item of inventory.items) {
        if (!item.exists) continue;
        const excluded =
          item.classification === "regenerable" ||
          item.classification === "unsupported" ||
          (item.classification === "sensitive" && !opts.includeSensitive);
        if (excluded) continue;
        packagedCount++;

        const src = path.join(root, item.relPath);
        const dest = path.join(appDir, item.relPath);
        if (item.kind === "sqlite-db") {
          log(`${adapter.name}: snapshotting ${item.relPath} (consistent copy of live database)…`);
          await snapshotDatabase(src, dest);
          let method = "VACUUM INTO";
          if (item.sanitizeTables && item.sanitizeTables.length > 0) {
            const removed = stripTablesFromSnapshot(dest, item.sanitizeTables);
            method += ` (stripped: ${item.sanitizeTables.join(", ")} — ${removed} row(s))`;
            if (removed > 0) {
              log(`${adapter.name}: stripped ${removed} credential row(s) from the package copy of ${item.relPath}`);
            }
          }
          dbSnapshots.push({ sourceRelPath: item.relPath, method });
        } else if (item.kind === "file") {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(src, dest);
        } else {
          log(`${adapter.name}: copying ${item.relPath}/…`);
          copyDir(src, dest, item.excludes ?? []);
        }
      }
      if (packagedCount === 0) {
        log(`${adapter.name}: nothing to package after exclusions`);
      }

      manifestApps.push({
        id: adapter.id,
        name: adapter.name,
        verified: adapter.verified,
        rootRelPath: adapter.rootRelPath,
        includeSensitive: opts.includeSensitive,
        items: inventory.items.map((i) => ({
          relPath: i.relPath,
          kind: i.kind,
          classification: i.classification,
          sizeBytes: i.sizeBytes,
          ...(i.fileCount !== undefined ? { fileCount: i.fileCount } : {}),
          packaged:
            i.exists &&
            i.classification !== "regenerable" &&
            i.classification !== "unsupported" &&
            !(i.classification === "sensitive" && !opts.includeSensitive),
        })),
        stats: inventory.stats,
        dbSnapshots,
      });
    }

    const manifest: Manifest = {
      formatVersion: 1,
      generator: { name: GENERATOR_NAME, version: opts.generatorVersion ?? GENERATOR_VERSION },
      createdAt: new Date().toISOString(),
      source: {
        platform: process.platform,
        home,
        username: getSourceUsername(),
      },
      applications: manifestApps,
    };

    const outPath = opts.output ?? `devshift-backup-${timestamp()}.zip`;
    await writePackage({
      stagingDir,
      manifest,
      outPath,
      ...(opts.encrypt ? { encrypt: true } : {}),
      ...(opts.password ? { password: opts.password } : {}),
      onProgress: log,
    });
    return { packagePath: outPath, bytes: fs.statSync(outPath).size, manifest };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

/**
 * Restore a package into `home`. Existing files are protected: in replace
 * mode they are first moved into a rollback directory; in merge mode they
 * are left untouched. Databases are never merged — the packaged snapshot
 * replaces them or (merge mode) is skipped with a warning.
 */
export async function restorePackage(
  adapters: MigrationAdapter[],
  home: string,
  packagePath: string,
  opts: RestoreOptions,
): Promise<RestoreResult> {
  const log = opts.onProgress ?? (() => {});
  const pkg = await DevshiftPackage.open(packagePath, opts.password);
  const result: RestoreResult = { restoredApps: [], remaps: [], warnings: [] };
  let rollbackDirPath: string | undefined;

  try {
    const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-restore-"));
    try {
      log("Extracting and verifying package…");
      await pkg.extractAll(extractDir);
      const failures = await pkg.verifyExtracted(extractDir);
      if (failures.length > 0) {
        throw new Error(`Package integrity check failed:\n  ${failures.join("\n  ")}`);
      }

      const rollbackBase = path.join(home, `.devshift-rollback-${timestamp()}`);
      const mappings = opts.remap?.length ? parseRemapArgs(opts.remap) : [];
      const wantedApps = opts.apps ? new Set(opts.apps) : null;

      for (const app of pkg.manifest.applications) {
        if (wantedApps && !wantedApps.has(app.id)) {
          log(`${app.name}: not selected — skipped`);
          continue;
        }
        const adapter = adapters.find((a) => a.id === app.id);
        if (!adapter) {
          result.warnings.push(`No adapter installed for "${app.id}" — skipped`);
          continue;
        }
        if (!adapter.verified) {
          result.warnings.push(`${app.name}: adapter not verified — skipped`);
          continue;
        }
        const payloadDir = path.join(extractDir, "data", app.id);
        if (!fs.existsSync(payloadDir)) continue;

        const destRoot = path.join(home, app.rootRelPath);
        const dbRelPaths = new Set(
          app.items.filter((i) => i.kind === "sqlite-db" && i.packaged).map((i) => i.relPath),
        );
        log(`Restoring ${app.name} → ${path.join(home, app.rootRelPath)}`);
        placeTree(
          payloadDir,
          destRoot,
          opts.mode,
          path.join(rollbackBase, app.id),
          dbRelPaths,
          result.warnings,
          () => {
            rollbackDirPath = rollbackBase;
          },
        );
        result.restoredApps.push(app.id);

        if (mappings.length > 0 && adapter.remap) {
          result.remaps.push(await adapter.remap(destRoot, mappings));
        }
        const notes = await adapter.postRestoreNotes?.(destRoot);
        if (notes) result.warnings.push(...notes);
      }
    } finally {
      fs.rmSync(extractDir, { recursive: true, force: true });
    }
  } finally {
    await pkg.close();
  }
  const rollbackDir = rollbackDirPath;
  if (rollbackDir !== undefined) result.rollbackDir = rollbackDir;
  return result;
}

function placeTree(
  payloadDir: string,
  destRoot: string,
  mode: "replace" | "merge",
  rollbackDir: string,
  dbRelPaths: Set<string>,
  warnings: string[],
  onRollback: () => void,
): void {
  const rec = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const src = path.join(current, entry.name);
      if (entry.isDirectory()) {
        rec(src);
        continue;
      }
      if (!entry.isFile()) continue;
      // Manifest keys and messages use POSIX separators on every OS.
      const rel = toPosix(path.relative(payloadDir, src));
      const target = path.join(destRoot, rel);
      const isDb = dbRelPaths.has(rel);

      if (fs.existsSync(target)) {
        if (mode === "merge") {
          warnings.push(
            isDb
              ? `merge: kept existing database ${rel} (databases are never merged)`
              : `merge: kept existing ${rel}`,
          );
          continue;
        }
        const rollbackTarget = path.join(rollbackDir, rel);
        fs.mkdirSync(path.dirname(rollbackTarget), { recursive: true });
        fs.renameSync(target, rollbackTarget);
        onRollback();
      } else if (isDb && mode === "merge") {
        // New database in merge mode is fine to place.
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(src, target);
    }
  };
  rec(payloadDir);
}

/**
 * Verify a restore against the package manifest: per-file checksums,
 * SQLite `integrity_check` on every snapshotted database, and application
 * stat counters compared to what export measured.
 */
export async function verifyPackage(
  adapters: MigrationAdapter[],
  home: string,
  packagePath: string,
  opts: { password?: string } = {},
): Promise<VerifyResult> {
  const pkg = await DevshiftPackage.open(packagePath, opts.password);
  try {
    const apps: AppVerifyResult[] = [];
    for (const app of pkg.manifest.applications) {
      const res: AppVerifyResult = {
        appId: app.id,
        checksumFailures: [],
        missingPaths: [],
        dbResults: [],
        statMismatches: {},
      };
      const destRoot = path.join(home, app.rootRelPath);
      const prefix = `data/${app.id}/`;

      for (const [name, expected] of Object.entries(pkg.checksums.files)) {
        if (!name.startsWith(prefix)) continue;
        const rel = name.slice(prefix.length);
        const target = path.join(destRoot, rel);
        if (!fs.existsSync(target)) {
          res.missingPaths.push(rel);
          continue;
        }
        if ((await sha256File(target)) !== expected) res.checksumFailures.push(rel);
      }

      for (const snapshot of app.dbSnapshots) {
        const dbPath = path.join(destRoot, snapshot.sourceRelPath);
        if (fs.existsSync(dbPath)) {
          res.dbResults.push({ path: snapshot.sourceRelPath, integrity: integrityCheck(dbPath) });
        } else {
          res.missingPaths.push(snapshot.sourceRelPath);
        }
      }

      const adapter = adapters.find((a) => a.id === app.id);
      if (adapter?.computeStats) {
        let actual: Record<string, number> = {};
        try {
          actual = await adapter.computeStats(destRoot);
        } catch {
          actual = {};
        }
        for (const [key, expected] of Object.entries(app.stats)) {
          const got = actual[key] ?? -1;
          if (got !== expected) res.statMismatches[key] = { expected, actual: got };
        }
      }
      apps.push(res);
    }

    const ok = apps.every(
      (a) =>
        a.checksumFailures.length === 0 &&
        a.missingPaths.length === 0 &&
        a.dbResults.every((d) => d.integrity === "ok") &&
        Object.keys(a.statMismatches).length === 0,
    );
    return { ok, apps };
  } finally {
    await pkg.close();
  }
}
