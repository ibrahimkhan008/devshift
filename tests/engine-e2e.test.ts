import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DevshiftPackage,
  buildInventory,
  exportPackages,
  restorePackage,
  verifyPackage,
} from "@devshift/core";
import { zcodeAdapter } from "@devshift/adapter-zcode";
import { createZcodeHome } from "./helpers/zcode-fixture";

/**
 * Full export → transfer → restore → verify loop against a simulated
 * second machine. This is the test that makes DevShift's core promise
 * verifiable without owning two computers.
 */

function newDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "devshift-" + prefix));
}

describe("engine end-to-end (simulated second machine)", () => {
  it("exports from machine A and restores into machine B", async () => {
    const homeA = newDir("e2e-a-");
    const homeB = newDir("e2e-b-");
    const outDir = newDir("e2e-pkg-");
    createZcodeHome(homeA, 3);
    const pkgPath = path.join(outDir, "devshift-backup.zip");

    // ── Export on machine A (sensitive excluded by default) ──
    const result = await exportPackages([zcodeAdapter], homeA, {
      apps: ["zcode"],
      includeSensitive: false,
      output: pkgPath,
    });
    expect(fs.existsSync(pkgPath)).toBe(true);
    expect(result.manifest.applications[0]?.stats.sessions).toBe(3);

    const pkg = await DevshiftPackage.open(pkgPath);
    const entries = pkg.entryNamesFor("zcode");
    expect(entries.some((e) => e.includes("cli/db/db.sqlite"))).toBe(true);
    expect(entries.some((e) => e.includes("skills/demo/SKILL.md"))).toBe(true);
    expect(entries.some((e) => e.includes("credentials"))).toBe(false);
    await pkg.close();

    // ── Restore on machine B ──
    const restored = await restorePackage([zcodeAdapter], homeB, pkgPath, { mode: "replace" });
    expect(restored.restoredApps).toEqual(["zcode"]);
    const dbB = path.join(homeB, ".zcode", "cli", "db", "db.sqlite");
    expect(fs.existsSync(dbB)).toBe(true);
    expect(fs.existsSync(path.join(homeB, ".zcode", "skills", "demo", "SKILL.md"))).toBe(true);
    // Sensitive data must not appear on machine B.
    expect(fs.existsSync(path.join(homeB, ".zcode", "v2", "credentials.json"))).toBe(false);

    // ── Verify machine B against the manifest ──
    const verification = await verifyPackage([zcodeAdapter], homeB, pkgPath);
    expect(verification.ok).toBe(true);
    expect(verification.apps[0]?.dbResults.every((d) => d.integrity === "ok")).toBe(true);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("remaps absolute paths during restore", async () => {
    const homeA = newDir("rm-a-");
    const homeB = newDir("rm-b-");
    const outDir = newDir("rm-pkg-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "pkg.zip");

    await exportPackages([zcodeAdapter], homeA, { apps: ["zcode"], includeSensitive: false, output: pkgPath });
    await restorePackage([zcodeAdapter], homeB, pkgPath, {
      mode: "replace",
      remap: [`${homeA}=${homeB}`],
    });

    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(homeB, ".zcode", "cli", "db", "db.sqlite"));
    const row = db.prepare("SELECT directory FROM session WHERE id = ?").get("sess_0") as {
      directory: string;
    };
    db.close();
    expect(row.directory.startsWith(homeB)).toBe(true);
    expect(row.directory.includes("p0")).toBe(true);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("merge mode keeps existing files and never overwrites databases", async () => {
    const homeA = newDir("mg-a-");
    const homeB = newDir("mg-b-");
    const outDir = newDir("mg-pkg-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "pkg.zip");
    await exportPackages([zcodeAdapter], homeA, { apps: ["zcode"], includeSensitive: false, output: pkgPath });

    // Machine B already has its own skill file and its own database.
    const rootB = path.join(homeB, ".zcode");
    fs.mkdirSync(path.join(rootB, "skills", "demo"), { recursive: true });
    fs.mkdirSync(path.join(rootB, "cli", "db"), { recursive: true });
    fs.writeFileSync(path.join(rootB, "skills", "demo", "SKILL.md"), "# machine B version");
    fs.writeFileSync(path.join(rootB, "cli", "db", "db.sqlite"), "pretend-db");

    const restored = await restorePackage([zcodeAdapter], homeB, pkgPath, { mode: "merge" });
    expect(
      fs.readFileSync(path.join(rootB, "skills", "demo", "SKILL.md"), "utf8"),
    ).toBe("# machine B version");
    expect(restored.warnings.some((w) => w.includes("databases are never merged"))).toBe(true);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("replace mode moves overwritten files into a rollback directory", async () => {
    const homeA = newDir("rb-a-");
    const homeB = newDir("rb-b-");
    const outDir = newDir("rb-pkg-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "pkg.zip");
    await exportPackages([zcodeAdapter], homeA, { apps: ["zcode"], includeSensitive: false, output: pkgPath });

    const rootB = path.join(homeB, ".zcode");
    fs.mkdirSync(path.join(rootB, "skills", "demo"), { recursive: true });
    fs.writeFileSync(path.join(rootB, "skills", "demo", "SKILL.md"), "# old version");

    const restored = await restorePackage([zcodeAdapter], homeB, pkgPath, { mode: "replace" });
    expect(restored.rollbackDir).toBeDefined();
    expect(
      fs.readFileSync(path.join(restored.rollbackDir!, "zcode", "skills", "demo", "SKILL.md"), "utf8"),
    ).toBe("# old version");
    expect(fs.readFileSync(path.join(rootB, "skills", "demo", "SKILL.md"), "utf8")).toBe(
      "# demo skill\n",
    );

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("includes sensitive data only when explicitly requested", async () => {
    const homeA = newDir("sens-a-");
    const homeB = newDir("sens-b-");
    const outDir = newDir("sens-pkg-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "pkg-sensitive.zip");

    await exportPackages([zcodeAdapter], homeA, {
      apps: ["zcode"],
      includeSensitive: true,
      output: pkgPath,
    });
    const pkg = await DevshiftPackage.open(pkgPath);
    expect(pkg.entryNamesFor("zcode").some((e) => e.includes("credentials.json"))).toBe(true);
    await pkg.close();

    await restorePackage([zcodeAdapter], homeB, pkgPath, { mode: "replace" });
    expect(fs.existsSync(path.join(homeB, ".zcode", "v2", "credentials.json"))).toBe(true);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("refuses to export adapters that are not verified", async () => {
    const { claudeCodeAdapter } = await import("@devshift/adapter-claude-code");
    const home = newDir("ref-");
    await expect(
      exportPackages([claudeCodeAdapter], home, {
        apps: ["claude-code"],
        includeSensitive: false,
        output: path.join(home, "x.zip"),
      }),
    ).rejects.toThrow(/not verified/i);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("supports encrypted packages end-to-end", async () => {
    const homeA = newDir("enc-a-");
    const homeB = newDir("enc-b-");
    const outDir = newDir("enc-pkg-");
    createZcodeHome(homeA, 1);
    const pkgPath = path.join(outDir, "enc.dsm.zip");

    await exportPackages([zcodeAdapter], homeA, {
      apps: ["zcode"],
      includeSensitive: false,
      output: pkgPath,
      encrypt: true,
      password: "devshift-e2e",
    });

    // Wrong password must fail.
    await expect(
      restorePackage([zcodeAdapter], homeB, pkgPath, { mode: "replace", password: "nope" }),
    ).rejects.toThrow();

    // Correct password restores and verifies.
    await restorePackage([zcodeAdapter], homeB, pkgPath, {
      mode: "replace",
      password: "devshift-e2e",
    });
    const verification = await verifyPackage([zcodeAdapter], homeB, pkgPath, {
      password: "devshift-e2e",
    });
    expect(verification.ok).toBe(true);

    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });
});
