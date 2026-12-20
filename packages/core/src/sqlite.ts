import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * SQLite helpers shared by all adapters.
 *
 * Live AI-assistant databases run in WAL mode. Copying the raw `.db` file
 * while the application is running can tear pages and corrupt the copy, and
 * moving a database without its `-wal` sidecar silently loses committed
 * transactions (see sqlite.org/wal.html). Every snapshot therefore goes
 * through `VACUUM INTO`, which produces a standalone, bit-wise consistent
 * copy of a live database (see sqlite.org/backup.html).
 */

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBusyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /locked|busy/i.test(message);
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Produce a consistent standalone snapshot of `src` (which may be live and
 * WAL-mode) at `dest`. Retries through writer contention.
 */
export async function snapshotDatabase(
  src: string,
  dest: string,
  opts: { retries?: number } = {},
): Promise<void> {
  const retries = opts.retries ?? 10;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  for (const stale of [dest, `${dest}-wal`, `${dest}-shm`]) {
    if (fs.existsSync(stale)) fs.rmSync(stale);
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(src);
      db.exec(`VACUUM INTO ${sqlString(dest)}`);
      return;
    } catch (error) {
      lastError = error;
      if (!isBusyError(error) || attempt === retries) break;
      await sleep(500 * (attempt + 1));
    } finally {
      db?.close();
    }
  }
  throw new Error(
    `Failed to snapshot ${src}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

/** Run `PRAGMA integrity_check` and return the verdict. */
export function integrityCheck(dbPath: string): string {
  const db = new DatabaseSync(dbPath);
  try {
    const rows = db.prepare("PRAGMA integrity_check").all();
    const first = rows[0] as Record<string, unknown> | undefined;
    const verdict = first ? String(Object.values(first)[0]) : "unknown";
    if (rows.length > 1 || verdict !== "ok") {
      const detail = rows
        .slice(0, 5)
        .map((r) => String(Object.values(r as Record<string, unknown>)[0]))
        .join("; ");
      return detail.length > 200 ? `${detail.slice(0, 200)}…` : detail;
    }
    return verdict;
  } finally {
    db.close();
  }
}

/**
 * Row counts for the named tables. A table that does not exist (schema
 * changed between versions) is reported as `-1` rather than failing the
 * whole scan.
 */
export function tableCounts(dbPath: string, tables: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath);
    for (const table of tables) {
      if (!IDENTIFIER_RE.test(table)) throw new Error(`Unsafe table name: ${table}`);
      try {
        const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as
          | { n: number }
          | undefined;
        counts[table] = row ? Number(row.n) : -1;
      } catch {
        counts[table] = -1;
      }
    }
  } catch {
    for (const table of tables) counts[table] = -1;
  } finally {
    db?.close();
  }
  return counts;
}

export interface ColumnRemap {
  table: string;
  column: string;
  match: string;
  replace: string;
}

/**
 * Strip whole tables (e.g. credential stores) from a SNAPSHOT copy of a
 * database. Runs on the packaged copy only — the source machine's database
 * is never touched. Used so a migration package carries conversations but
 * not the login secrets embedded inside the same database file; the
 * application simply asks the user to sign in again after a restore.
 * Returns the number of rows removed across all tables.
 */
export function stripTablesFromSnapshot(dbPath: string, tables: string[]): number {
  if (tables.length === 0) return 0;
  let removed = 0;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath);
    for (const table of tables) {
      if (!IDENTIFIER_RE.test(table)) throw new Error(`Unsafe table name: ${table}`);
      try {
        const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as
          | { n: number }
          | undefined;
        const before = row ? Number(row.n) : 0;
        if (before > 0) {
          db.exec(`DELETE FROM "${table}"`);
          removed += before;
        }
      } catch {
        /* table missing in this schema version — nothing to strip */
      }
    }
  } catch {
    /* unreadable snapshot — leave as-is; the manifest records the attempt */
  } finally {
    db?.close();
  }
  return removed;
}

/**
 * Rewrite absolute paths inside live columns of a restored SQLite database.
 * Missing tables/columns are skipped (schema drift between versions must
 * not fail a restore). Returns the number of updated rows.
 */
export function replaceColumnsText(dbPath: string, updates: ColumnRemap[]): number {
  let changed = 0;
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("BEGIN");
    for (const update of updates) {
      if (!IDENTIFIER_RE.test(update.table) || !IDENTIFIER_RE.test(update.column)) continue;
      const columns = db.prepare(`PRAGMA table_info("${update.table}")`).all() as Array<
        Record<string, unknown>
      >;
      if (!columns.some((c) => c["name"] === update.column)) continue;
      const result = db
        .prepare(
          `UPDATE "${update.table}" SET "${update.column}" = replace("${update.column}", ?, ?) WHERE "${update.column}" LIKE ?`,
        )
        .run(update.match, update.replace, `%${update.match}%`);
      changed += Number(result.changes);
    }
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* connection may already be closed */
    }
    db.close();
    throw error;
  } finally {
    db.close();
  }
  return changed;
}
