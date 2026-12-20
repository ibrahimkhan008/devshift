import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { integrityCheck, replaceColumnsText, snapshotDatabase, tableCounts } from "@devshift/core";

function makeLiveWalDb(dbPath: string, rows: number): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec("CREATE TABLE items (id integer primary key, note text)");
  const insert = db.prepare("INSERT INTO items (note) VALUES (?)");
  for (let i = 0; i < rows; i++) insert.run(`row-${i}`);
  db.close();
}

describe("snapshotDatabase", () => {
  it("produces a standalone consistent copy of a WAL database", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-wal-"));
    const src = path.join(dir, "live.sqlite");
    makeLiveWalDb(src, 50);

    const dest = path.join(dir, "snapshot.sqlite");
    await snapshotDatabase(src, dest);

    expect(fs.existsSync(dest)).toBe(true);
    // A VACUUM INTO snapshot must not need sidecars to be readable.
    expect(fs.existsSync(`${dest}-wal`)).toBe(false);
    expect(integrityCheck(dest)).toBe("ok");
    expect(tableCounts(dest, ["items"])["items"]).toBe(50);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("captures committed writes happening while the snapshot is taken", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-live-"));
    const src = path.join(dir, "live.sqlite");
    makeLiveWalDb(src, 10);

    // A writer keeps committing into the live database (WAL) while we snapshot.
    const writer = new DatabaseSync(src);
    const stop = Date.now() + 1500;
    const writeLoop = (async () => {
      let n = 0;
      while (Date.now() < stop) {
        writer.prepare("INSERT INTO items (note) VALUES (?)").run(`concurrent-${n++}`);
        await new Promise((r) => setTimeout(r, 20));
      }
      writer.close();
    })();

    const dest = path.join(dir, "snapshot.sqlite");
    await snapshotDatabase(src, dest);
    await writeLoop;

    expect(integrityCheck(dest)).toBe("ok");
    const snapshotRows = tableCounts(dest, ["items"])["items"] ?? 0;
    expect(snapshotRows).toBeGreaterThanOrEqual(10);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("replaces a stale snapshot instead of failing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-reuse-"));
    const src = path.join(dir, "live.sqlite");
    makeLiveWalDb(src, 5);
    const dest = path.join(dir, "snapshot.sqlite");
    await snapshotDatabase(src, dest);
    await snapshotDatabase(src, dest); // must not throw on existing file
    expect(tableCounts(dest, ["items"])["items"]).toBe(5);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("tableCounts", () => {
  it("reports -1 for tables that do not exist instead of throwing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-counts-"));
    const dbPath = path.join(dir, "db.sqlite");
    makeLiveWalDb(dbPath, 2);
    const counts = tableCounts(dbPath, ["items", "nope"]);
    expect(counts["items"]).toBe(2);
    expect(counts["nope"]).toBe(-1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("replaceColumnsText", () => {
  it("rewrites matching column values and skips missing tables/columns", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-remap-"));
    const dbPath = path.join(dir, "db.sqlite");
    makeLiveWalDb(dbPath, 1);
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE session (id text primary key, directory text)");
    db.prepare("INSERT INTO session (id, directory) VALUES (?, ?)").run(
      "s1",
      "C:\\Users\\OLD\\work\\demo",
    );
    db.close();

    const changed = replaceColumnsText(dbPath, [
      { table: "session", column: "directory", match: "C:\\Users\\OLD", replace: "C:\\Users\\NEW" },
      { table: "session", column: "nope", match: "x", replace: "y" },
      { table: "missing_table", column: "x", match: "x", replace: "y" },
    ]);
    expect(changed).toBe(1);

    const check = new DatabaseSync(dbPath);
    const row = check.prepare("SELECT directory FROM session WHERE id = ?").get("s1") as {
      directory: string;
    };
    check.close();
    expect(row.directory).toBe("C:\\Users\\NEW\\work\\demo");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
