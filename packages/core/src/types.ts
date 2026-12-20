import type { Manifest } from "./manifest.js";

/**
 * Classification of a piece of application data.
 *
 * Every adapter must classify every file it touches. Nothing is copied
 * blindly: `sensitive` data is excluded unless explicitly requested,
 * `regenerable` caches are always skipped, `unsupported` data is reported
 * but never packaged.
 */
export type DataClass =
  /** Safe to transfer as-is. */
  | "portable"
  /** Transferred, but embeds absolute paths/ids tied to the source machine; remapping available. */
  | "machine-specific"
  /** Credentials, tokens, private keys. Excluded unless the user explicitly opts in. */
  | "sensitive"
  /** Cannot be migrated reliably. Reported, never packaged. */
  | "unsupported"
  /** Caches, logs, temp files. Skipped; the application regenerates them. */
  | "regenerable";

export type ItemKind = "file" | "dir" | "sqlite-db";

/** Declarative description of one piece of an application's data. */
export interface ItemDecl {
  /** Path relative to the application root (e.g. `cli/db/db.sqlite`). */
  relPath: string;
  kind: ItemKind;
  classification: DataClass;
  /** For `dir` items: path segments to prune during the copy (e.g. `cache`). */
  excludes?: string[];
  /** True when the data embeds absolute paths from the source machine. */
  containsMachinePaths?: boolean;
  /**
   * For `sqlite-db` items: tables stripped from the packaged SNAPSHOT only
   * (e.g. credential stores embedded in the same database file). The source
   * machine is never modified; the manifest records the stripping.
   */
  sanitizeTables?: string[];
  note?: string;
}

/** An {@link ItemDecl} after measurement against the real filesystem. */
export interface InventoryItem extends ItemDecl {
  exists: boolean;
  sizeBytes: number;
  fileCount?: number;
}

export interface AppInventory {
  appId: string;
  appName: string;
  verified: boolean;
  /** Absolute root of the application's data (may not exist). */
  rootPath: string;
  rootRelPath: string;
  detected: boolean;
  items: InventoryItem[];
  /** Application-specific counters, e.g. `{ sessions: 123, messages: 4567 }`. */
  stats: Record<string, number>;
  totalBytes: number;
  warnings: string[];
}

export interface PathMapping {
  from: string;
  to: string;
}

export interface RemapReport {
  appId: string;
  textFilesChanged: number;
  dbChanges: number;
}

export interface ExportOptions {
  output?: string;
  apps: string[];
  includeSensitive: boolean;
  encrypt?: boolean;
  password?: string;
  /** Version recorded in the package manifest's `generator` block (the CLI passes its own). */
  generatorVersion?: string;
  onProgress?: (message: string) => void;
}

export interface ExportResult {
  packagePath: string;
  bytes: number;
  manifest: Manifest;
}

export type RestoreMode = "replace" | "merge";

export interface RestoreOptions {
  mode: RestoreMode;
  remap?: string[];
  password?: string;
  /** Restore only these application ids from the package. Default: every app the package contains. */
  apps?: string[];
  onProgress?: (message: string) => void;
}

export interface RestoreResult {
  restoredApps: string[];
  rollbackDir?: string;
  remaps: RemapReport[];
  warnings: string[];
}

export interface VerifyOptions {
  password?: string;
}

export interface DbVerifyResult {
  path: string;
  integrity: string;
}

export interface AppVerifyResult {
  appId: string;
  checksumFailures: string[];
  missingPaths: string[];
  dbResults: DbVerifyResult[];
  statMismatches: Record<string, { expected: number; actual: number }>;
}

export interface VerifyResult {
  ok: boolean;
  apps: AppVerifyResult[];
}

/**
 * The contract every application adapter implements. Adapters are
 * declarative first ({@link items}) with optional hooks for measurement,
 * path remapping and post-restore validation.
 */
export interface MigrationAdapter {
  id: string;
  name: string;
  /**
   * True only after the adapter's full export → restore → application
   * reopens-its-history loop has been verified on real data. Never claim
   * compatibility that has not been tested.
   */
  verified: boolean;
  /** Directory, relative to the user home, holding the app's data. */
  rootRelPath: string;
  items: ItemDecl[];
  /** Additional items that depend on the actual filesystem (e.g. globs). */
  dynamicItems?(rootPath: string): ItemDecl[];
  detect?(rootPath: string): boolean;
  /** Counters surfaced in `scan` and compared during `verify`. */
  computeStats?(rootPath: string): Promise<Record<string, number>> | Record<string, number>;
  /** Rewrite machine-specific absolute paths after restore. */
  remap?(rootPath: string, mappings: PathMapping[]): Promise<RemapReport> | RemapReport;
  /** Extra warnings after a restore (e.g. reauthentication advice). */
  postRestoreNotes?(rootPath: string): Promise<string[]> | string[];
}

/** ManifestApplication lives in manifest.ts (re-exported from the package index). */
