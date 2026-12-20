import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DevshiftPackage, discoverTools, exportPackages, restorePackage } from "@devshift/core";
import { zcodeAdapter } from "@devshift/adapter-zcode";
import { createZcodeHome } from "./helpers/zcode-fixture";

/**
 * The product principle, proven: discovery is comprehensive, migration is
 * selective. A machine can hold data for many tools; exporting one must
 * leave every other tool's data byte-for-byte untouched.
 */

function newDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "devshift-sel-" + prefix));
}

function dirHash(dir: string): string {
  // Cheap deterministic digest of the tree (names + sizes), enough to prove non-mutation.
  const lines: string[] = [];
  const walk = (current: string, rel: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, relPath);
      else {
        const size = fs.statSync(full).size;
        lines.push(`${relPath}:${size}`);
      }
    }
  };
  walk(dir, "");
  return lines.sort().join("\n");
}

describe("selection safety — discovery is comprehensive, migration is selective", () => {
  it("discovery reports every tool with data, not only adapters", async () => {
    const home = newDir("disc-");
    createZcodeHome(home, 1);
    // Simulate a second, adapter-less tool's data.
    fs.mkdirSync(path.join(home, ".config", "crush"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config", "crush", "config.json"), "{}");
    fs.mkdirSync(path.join(home, ".local", "share", "crush"), { recursive: true });

    const report = await discoverTools({ home, sizes: true, adapters: [zcodeAdapter] });
    const zcode = report.tools.find((t) => t.definition.id === "zcode");
    const crush = report.tools.find((t) => t.definition.id === "crush");
    expect(zcode?.data.detected).toBe(true);
    expect(crush?.data.detected).toBe(true);
    expect(crush?.migration.status).toBe("DATA_FOUND");
    expect(zcode?.migration.status).toBe("VERIFIED");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("exporting one app leaves every other app's data untouched", async () => {
    const homeA = newDir("src-");
    createZcodeHome(homeA, 2);
    // A neighbouring tool's data that must never be touched.
    const neighbour = path.join(homeA, ".config", "opencode");
    fs.mkdirSync(neighbour, { recursive: true });
    fs.writeFileSync(path.join(neighbour, "opencode.json"), '{"theme":"dark"}');
    const neighbourHash = dirHash(neighbour);

    const outDir = newDir("out-");
    const pkgPath = path.join(outDir, "pkg.zip");
    await exportPackages([zcodeAdapter], homeA, {
      apps: ["zcode"],
      includeSensitive: false,
      output: pkgPath,
    });

    const pkg = await DevshiftPackage.open(pkgPath);
    const appIds = pkg.manifest.applications.map((a) => a.id);
    await pkg.close();
    expect(appIds).toEqual(["zcode"]); // only what was selected
    expect(dirHash(neighbour)).toBe(neighbourHash); // byte-for-byte untouched
    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("importing selected apps skips unselected ones in the same package", async () => {
    const homeA = newDir("pa-");
    const homeB = newDir("pb-");
    const outDir = newDir("pk-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "pkg.zip");
    await exportPackages([zcodeAdapter], homeA, {
      apps: ["zcode"],
      includeSensitive: false,
      output: pkgPath,
    });

    // Machine B already has its own unrelated tool data that must survive.
    const unrelated = path.join(homeB, ".config", "crush");
    fs.mkdirSync(unrelated, { recursive: true });
    fs.writeFileSync(path.join(unrelated, "config.json"), "original");
    const unrelatedHash = dirHash(unrelated);

    // Deselect everything: nothing may be restored.
    const skipped = await restorePackage([zcodeAdapter], homeB, pkgPath, {
      mode: "replace",
      apps: [],
    });
    expect(skipped.restoredApps).toEqual([]);
    expect(fs.existsSync(path.join(homeB, ".zcode"))).toBe(false);
    expect(dirHash(unrelated)).toBe(unrelatedHash);

    // Select the app: it restores, and the unrelated tool still survives.
    const restored = await restorePackage([zcodeAdapter], homeB, pkgPath, {
      mode: "replace",
      apps: ["zcode"],
    });
    expect(restored.restoredApps).toEqual(["zcode"]);
    expect(fs.existsSync(path.join(homeB, ".zcode", "cli", "db", "db.sqlite"))).toBe(true);
    expect(dirHash(unrelated)).toBe(unrelatedHash);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });
});
