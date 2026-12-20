import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildInventory } from "@devshift/core";
import { zcodeAdapter } from "@devshift/adapter-zcode";
import { createZcodeHome } from "./helpers/zcode-fixture";

describe("zcode adapter", () => {
  it("detects and inventories a ZCode home with live row counts", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-zc-home-"));
    createZcodeHome(home, 4);

    const inventory = await buildInventory(zcodeAdapter, home);
    expect(inventory.detected).toBe(true);
    expect(inventory.verified).toBe(true);
    expect(inventory.stats.sessions).toBe(4);
    expect(inventory.stats.messages).toBe(4);
    expect(inventory.stats.parts).toBe(4);
    expect(inventory.stats.artifactSessions).toBe(1);

    const dbItem = inventory.items.find((i) => i.relPath === "cli/db/db.sqlite");
    expect(dbItem?.exists).toBe(true);
    expect(dbItem?.classification).toBe("machine-specific");

    const credentials = inventory.items.find((i) => i.relPath === "v2/credentials.json");
    expect(credentials?.classification).toBe("sensitive");

    const skills = inventory.items.find((i) => i.relPath === "skills");
    expect(skills?.exists).toBe(true);
    expect(skills?.classification).toBe("portable");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("reports stale credential temp files via dynamicItems", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-zc-tmp-"));
    const root = createZcodeHome(home, 1);
    fs.writeFileSync(
      path.join(root, "v2", ".credentials.json.123.456.abc.tmp"),
      "leftover",
    );
    const inventory = await buildInventory(zcodeAdapter, home);
    const stale = inventory.items.find((i) => i.relPath.includes(".credentials.json."));
    expect(stale?.classification).toBe("sensitive");
    expect(stale?.exists).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("rewrites machine paths in the session database during remap", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-zc-remap-"));
    createZcodeHome(home, 2);
    const rootPath = path.join(home, ".zcode");

    const report = await zcodeAdapter.remap?.(rootPath, [
      { from: path.join(home, "projects"), to: "D:\\newhome\\projects" },
    ]);
    expect(report?.dbChanges).toBeGreaterThanOrEqual(4); // session.directory + path + permission + dwf_run

    // Verify through a fresh connection.
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(rootPath, "cli", "db", "db.sqlite"));
    const row = db.prepare("SELECT directory FROM session WHERE id = ?").get("sess_0") as {
      directory: string;
    };
    db.close();
    expect(row.directory.startsWith("D:\\newhome\\projects")).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });
});
