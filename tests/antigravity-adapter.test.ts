import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildInventory, exportPackages, restorePackage, verifyPackage } from "@devshift/core";
import { antigravityAdapter } from "@devshift/adapter-antigravity";
import { createAntigravityHome } from "./helpers/antigravity-fixture";

const adapters = [antigravityAdapter];

describe("antigravity adapter", () => {
  it("detects and inventories an Antigravity home with live counts", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-ag-home-"));
    createAntigravityHome(home, 3);

    const inventory = await buildInventory(antigravityAdapter, home);
    expect(inventory.detected).toBe(true);
    expect(inventory.stats.conversations).toBe(3);
    expect(inventory.stats.conversationSummaries).toBe(3);
    expect(inventory.stats.hubSummaries).toBe(0);
    expect(inventory.stats.brainWorkspaces).toBe(1);
    expect(inventory.stats.historyEntries).toBe(2);

    // One sqlite-db item per conversation database, discovered dynamically.
    // Separator-tolerant: path.join uses the host's separator.
    const convDbs = inventory.items.filter(
      (i) =>
        i.kind === "sqlite-db" &&
        i.relPath.replaceAll("\\", "/").startsWith("antigravity-cli/conversations/"),
    );
    expect(convDbs.length).toBe(3);

    // WAL sidecars are regenerable, the application binary is skipped, no
    // credentials exist under ~/.gemini.
    const wal = inventory.items.find((i) => i.relPath.endsWith(".db-wal"));
    expect(wal?.classification).toBe("regenerable");
    const binary = inventory.items.find((i) => i.relPath === "bin");
    expect(binary?.classification).toBe("regenerable");
    expect(inventory.items.some((i) => i.classification === "sensitive")).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("exports, restores into a second home and verifies PASS", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-ag-export-"));
    createAntigravityHome(home, 2);
    const out = path.join(home, "pkg.zip");

    const result = await exportPackages(adapters, home, {
      apps: ["antigravity"],
      includeSensitive: false,
      output: out,
    });
    expect(result.packagePath).toBe(out);
    expect(result.manifest.applications[0]?.id).toBe("antigravity");
    expect(fs.existsSync(out)).toBe(true);

    const target = path.join(path.dirname(home), path.basename(home) + "-restored");
    fs.mkdirSync(target, { recursive: true });
    await restorePackage(adapters, target, out, { mode: "replace" });

    const verify = await verifyPackage(adapters, target, out);
    expect(verify.ok).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  });

  it("remaps machine paths in text files and URL-encoded workspace URIs", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-ag-remap-"));
    createAntigravityHome(home, 1);
    const rootPath = path.join(home, ".gemini");

    const report = await antigravityAdapter.remap?.(rootPath, [
      { from: "C:\\Users\\old", to: "C:\\Users\\new" },
    ]);
    expect(report?.appId).toBe("antigravity");
    expect(report?.textFilesChanged).toBeGreaterThanOrEqual(2); // settings.json + history.jsonl

    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(
      path.join(rootPath, "antigravity-cli", "conversation_summaries.db"),
    );
    const row = db.prepare("SELECT workspace_uris, project_id FROM conversation_summaries").get() as {
      workspace_uris: string;
      project_id: string;
    };
    db.close();
    // Both the URL-encoded and the raw Windows form were rewritten.
    expect(row.workspace_uris).toContain("c%3A/Users/new/proj");
    expect(row.workspace_uris).not.toContain("c%3A/Users/old");
    expect(row.project_id.startsWith("C:\\Users\\new")).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });
});
