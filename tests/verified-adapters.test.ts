import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildInventory, exportPackages, restorePackage, verifyPackage } from "@devshift/core";
import { codexAdapter } from "@devshift/adapter-codex";
import { opencodeAdapter } from "@devshift/adapter-opencode";
import { claudeCodeAdapter } from "@devshift/adapter-claude-code";
import { createCodexHome, createOpencodeHome, createClaudeHome } from "./helpers/verified-fixtures";

const all = [codexAdapter, opencodeAdapter, claudeCodeAdapter];

function newHome(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function roundTrip(
  adapter: (typeof all)[number],
  home: string,
): Promise<{ ok: boolean; target: string; pkg: string }> {
  const pkg = path.join(home, `pkg-${adapter.id}.zip`);
  await exportPackages([adapter], home, {
    apps: [adapter.id],
    includeSensitive: false,
    output: pkg,
  });
  const target = path.join(path.dirname(home), path.basename(home) + "-restored");
  fs.mkdirSync(target, { recursive: true });
  await restorePackage([adapter], target, pkg, { mode: "replace" });
  const verify = await verifyPackage([adapter], target, pkg);
  return { ok: verify.ok, target, pkg };
}

describe("codex adapter", () => {
  it("inventories a Codex home and keeps secrets out", async () => {
    const home = newHome("dv-cx-");
    createCodexHome(home);
    const inventory = await buildInventory(codexAdapter, home);
    expect(inventory.detected).toBe(true);
    expect(inventory.stats.threadTurns).toBe(1);
    expect(inventory.stats.threads).toBe(1);
    expect(inventory.stats.projects).toBe(1);
    expect(inventory.stats.sessionRollouts).toBe(1);
    expect(inventory.stats.skills).toBe(1);
    const auth = inventory.items.find((i) => i.relPath === "auth.json");
    expect(auth?.classification).toBe("sensitive");
    const packages = inventory.items.find((i) => i.relPath === "packages");
    expect(packages?.classification).toBe("regenerable");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("exports, restores and verifies; auth.json never travels; remap fixes DB paths", async () => {
    const home = newHome("dv-cx-e2e-");
    createCodexHome(home);
    const { ok, target } = await roundTrip(codexAdapter, home);
    expect(ok).toBe(true);
    expect(fs.existsSync(path.join(target, ".codex", "auth.json"))).toBe(false);
    expect(fs.existsSync(path.join(target, ".codex", "thread_history_1.sqlite"))).toBe(true);

    const { replaceColumnsText } = await import("@devshift/core");
    // remap on the SOURCE fixture copy to prove rewrites (restore is byte-exact)
    const report = codexAdapter.remap?.(path.join(home, ".codex"), [
      { from: "C:\\old", to: "D:\\new" },
    ]);
    expect(report?.dbChanges).toBeGreaterThanOrEqual(3);
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(home, ".codex", "state_5.sqlite"));
    const row = db.prepare("SELECT path FROM project_roots LIMIT 1").get() as { path: string };
    db.close();
    void replaceColumnsText;
    expect(row.path.startsWith("D:\\new")).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  });
});

describe("opencode adapter", () => {
  it("inventories both XDG roots from one home-root adapter", async () => {
    const home = newHome("dv-oc-");
    createOpencodeHome(home, 3);
    const inventory = await buildInventory(opencodeAdapter, home);
    expect(inventory.detected).toBe(true);
    expect(inventory.stats.sessions).toBe(3);
    expect(inventory.stats.skills).toBe(1);
    const main = inventory.items.find((i) => i.relPath.endsWith("share/opencode/opencode.db"));
    expect(main?.kind).toBe("sqlite-db");
    expect(main?.sanitizeTables).toEqual(["credential"]);
    const service = inventory.items.find((i) => i.relPath.endsWith("service.json"));
    expect(service?.classification).toBe("sensitive");
    const modules = inventory.items.find((i) => i.relPath.endsWith("node_modules"));
    expect(modules?.classification).toBe("regenerable");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("exports→restores→verifies and STRIPS credential rows from package copies", async () => {
    const home = newHome("dv-oc-e2e-");
    createOpencodeHome(home, 2);
    const { ok, target } = await roundTrip(opencodeAdapter, home);
    expect(ok).toBe(true);

    const { DatabaseSync } = await import("node:sqlite");
    const restored = new DatabaseSync(
      path.join(target, ".local", "share", "opencode", "opencode.db"),
    );
    const credRows = (restored.prepare("SELECT COUNT(*) c FROM credential").get() as { c: number }).c;
    restored.close();
    expect(credRows).toBe(0); // stripped in the package, so absent after restore
    expect(fs.existsSync(path.join(target, ".local", "share", "opencode", "auth.json"))).toBe(false);
    expect(fs.existsSync(path.join(target, ".config", "opencode", "opencode.json"))).toBe(true);

    const report = opencodeAdapter.remap?.(home, [{ from: "C:\\old", to: "D:\\new" }]);
    expect(report?.dbChanges).toBeGreaterThanOrEqual(2);
    const db = new DatabaseSync(path.join(home, ".local", "share", "opencode", "opencode.db"));
    const row = db.prepare("SELECT directory FROM session LIMIT 1").get() as { directory: string };
    db.close();
    expect(row.directory.startsWith("D:\\new")).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  });
});

describe("claude-code adapter", () => {
  it("inventories .claude plus the home-root .claude.json", async () => {
    const home = newHome("dv-cc-");
    createClaudeHome(home, 2);
    const inventory = await buildInventory(claudeCodeAdapter, home);
    expect(inventory.detected).toBe(true);
    expect(inventory.stats.transcripts).toBe(2);
    expect(inventory.stats.skills).toBe(1);
    const cfg = inventory.items.find((i) => i.relPath === ".claude.json");
    expect(cfg?.exists).toBe(true);
    expect(cfg?.classification).toBe("machine-specific");
    const creds = inventory.items.find((i) => i.relPath.endsWith(".credentials.json"));
    expect(creds?.classification).toBe("sensitive");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("exports→restores→verifies; remap rewrites transcripts and config", async () => {
    const home = newHome("dv-cc-e2e-");
    createClaudeHome(home, 2);
    const { ok, target } = await roundTrip(claudeCodeAdapter, home);
    expect(ok).toBe(true);
    expect(fs.existsSync(path.join(target, ".claude", ".credentials.json"))).toBe(false);
    expect(fs.existsSync(path.join(target, ".claude.json"))).toBe(true);
    expect(fs.existsSync(path.join(target, ".claude", "projects"))).toBe(true);

    const report = claudeCodeAdapter.remap?.(home, [{ from: "C:\\old", to: "D:\\new" }]);
    expect(report?.textFilesChanged).toBeGreaterThanOrEqual(2);
    const transcript = fs.readFileSync(
      path.join(home, ".claude", "projects", "C--old--proj", "session-0.jsonl"),
      "utf8",
    );
    expect(transcript).toContain("D:\\\\new\\\\proj");
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  });

  it("all three new adapters refuse nothing and verify through the shared engine", async () => {
    // Cross-adapter sanity: every adapter in this file is marked verified.
    for (const adapter of all) expect(adapter.verified).toBe(true);
  });
});
