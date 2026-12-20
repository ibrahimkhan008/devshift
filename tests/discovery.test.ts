import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { discoverTools, resolveDestinations, prepareDestinations } from "@devshift/core";
import { zcodeAdapter } from "@devshift/adapter-zcode";
import { createZcodeHome } from "./helpers/zcode-fixture";

/**
 * Discovery must be hermetic: it runs against a simulated home and must
 * never create, move or delete anything it scans.
 */

function newHome(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "devshift-dsc-" + prefix));
}

/** A minimal fake executable dir used as PATH entry. */
function fakeBinDir(dir: string, names: string[]): string {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) {
    const file = process.platform === "win32" ? `${name}.cmd` : name;
    fs.writeFileSync(path.join(dir, file), "#!/bin/sh\ntrue\n");
    if (process.platform !== "win32") fs.chmodSync(path.join(dir, file), 0o755);
  }
  return dir;
}

describe("discovery engine", () => {
  it("finds data without an executable and reports DATA_FOUND", async () => {
    const home = newHome("a-");
    createZcodeHome(home, 2); // real ZCode layout, no zcode on PATH
    const report = await discoverTools({
      home,
      sizes: false,
      adapters: [zcodeAdapter],
      pathIndex: { byStem: new Map(), skipped: [] },
    });

    const zcode = report.tools.find((t) => t.definition.id === "zcode");
    expect(zcode?.data.detected).toBe(true);
    expect(zcode?.installation.detected).toBe(false);
    // Adapter exists and is verified → VERIFIED even though the binary is absent.
    expect(zcode?.migration.status).toBe("VERIFIED");

    const unknownTool = report.tools.find((t) => t.definition.id === "muse-code");
    expect(unknownTool?.migration.status).toBe("NOT_TESTED");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("finds an executable without data and reports NOT_TESTED for non-adapter tools", async () => {
    const home = newHome("b-");
    const binDir = fakeBinDir(path.join(home, "fakebin"), ["muse"]);
    const originalPath = process.env.PATH;
    process.env.PATH = binDir;
    try {
      const report = await discoverTools({
        home,
        sizes: false,
        adapters: [zcodeAdapter],
      });
      const muse = report.tools.find((t) => t.definition.id === "muse-code");
      expect(muse?.installation.detected).toBe(true);
      expect(muse?.installation.executablePaths.length).toBeGreaterThan(0);
      expect(muse?.data.detected).toBe(false);
      expect(muse?.migration.status).toBe("NOT_TESTED");
    } finally {
      if (originalPath !== undefined) process.env.PATH = originalPath;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("keeps installation and data detection independent", async () => {
    const home = newHome("c-");
    createZcodeHome(home, 1);
    const binDir = fakeBinDir(path.join(home, "fakebin"), ["zcode"]);
    const originalPath = process.env.PATH;
    process.env.PATH = binDir;
    try {
      const report = await discoverTools({ home, adapters: [zcodeAdapter] });
      const zcode = report.tools.find((t) => t.definition.id === "zcode");
      expect(zcode?.installation.detected).toBe(true);
      expect(zcode?.data.detected).toBe(true);
      expect(report.installed).toBeGreaterThan(0);
      expect(report.withData).toBeGreaterThan(0);
      expect(report.registered).toBe(report.tools.length);
    } finally {
      if (originalPath !== undefined) process.env.PATH = originalPath;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("honours environment overrides like CODEX_HOME", async () => {
    const home = newHome("d-");
    const codexRoot = path.join(home, "custom-codex-root");
    fs.mkdirSync(path.join(codexRoot, "sessions"), { recursive: true });
    fs.writeFileSync(path.join(codexRoot, "config.toml"), 'model = "test"\n');
    const original = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexRoot;
    try {
      const report = await discoverTools({
        home,
        sizes: false,
        adapters: [],
        pathIndex: { byStem: new Map(), skipped: [] },
      });
      const codex = report.tools.find((t) => t.definition.id === "codex");
      expect(codex?.installation.envRoot).toBe(codexRoot);
      expect(codex?.data.detected).toBe(true);
    } finally {
      if (original === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = original;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("measures sizes without counting beyond the cap", async () => {
    const home = newHome("e-");
    createZcodeHome(home, 2);
    const report = await discoverTools({ home, adapters: [zcodeAdapter] });
    const zcode = report.tools.find((t) => t.definition.id === "zcode");
    expect(zcode?.data.totalBytes).toBeGreaterThan(0);
    expect(zcode?.data.paths.every((p) => !p.truncated)).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("is read-only: scanning creates no directories", async () => {
    const home = newHome("f-");
    const before = fs.readdirSync(home);
    await discoverTools({ home, sizes: false, adapters: [zcodeAdapter] });
    const after = fs.readdirSync(home);
    expect(after).toEqual(before);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe("destination resolver + provisioning", () => {
  it("resolves standard destinations whether or not the app exists", () => {
    const home = newHome("g-");
    const plan = resolveDestinations("claude-code", home);
    expect(plan?.standardPaths.length).toBeGreaterThan(0);
    expect(plan?.existing.length).toBe(0); // nothing created yet
    expect(plan?.missing.length).toBeGreaterThan(0);
    expect(resolveDestinations("not-a-tool", home)).toBeNull();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("creates missing directories only when explicitly prepared", () => {
    const home = newHome("h-");
    const plan = resolveDestinations("claude-code", home);
    const missing = plan?.missing ?? [];
    expect(fs.existsSync(missing[0] ?? "")).toBe(false);

    const prepared = prepareDestinations(["claude-code"], home);
    expect(prepared[0]?.created.length).toBeGreaterThan(0);
    for (const dir of missing) {
      expect(fs.existsSync(dir)).toBe(true);
    }
    // Idempotent: a second pass creates nothing new.
    expect(prepareDestinations(["claude-code"], home)).toEqual([]);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("never touches existing destination content", () => {
    const home = newHome("i-");
    const existing = path.join(home, ".zcode");
    fs.mkdirSync(existing, { recursive: true });
    fs.writeFileSync(path.join(existing, "marker.txt"), "keep me");
    prepareDestinations(["zcode"], home);
    expect(fs.readFileSync(path.join(existing, "marker.txt"), "utf8")).toBe("keep me");
    fs.rmSync(home, { recursive: true, force: true });
  });
});
