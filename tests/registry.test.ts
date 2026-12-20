import { describe, expect, it } from "vitest";
import {
  MigrationAdapter,
  ToolCategory,
  allTools,
  getTool,
  migrationStatusLabel,
  resolvePathEntry,
  searchTools,
  toolsByCategory,
} from "@devshift/core";
import { zcodeAdapter } from "@devshift/adapter-zcode";
import { claudeCodeAdapter } from "@devshift/adapter-claude-code";
import { codexAdapter } from "@devshift/adapter-codex";
import { geminiCliAdapter } from "@devshift/adapter-gemini-cli";
import { opencodeAdapter } from "@devshift/adapter-opencode";
import { antigravityAdapter } from "@devshift/adapter-antigravity";

const adapters: MigrationAdapter[] = [
  zcodeAdapter,
  claudeCodeAdapter,
  codexAdapter,
  geminiCliAdapter,
  opencodeAdapter,
  antigravityAdapter,
];
const adapterIds = new Set(adapters.map((a) => a.id));
const categories: ToolCategory[] = ["terminal-agent", "ide", "orchestrator", "universal"];

describe("tool registry", () => {
  const tools = allTools();

  it("registers a broad catalogue of tools", () => {
    expect(tools.length).toBeGreaterThanOrEqual(80);
    for (const category of categories) {
      expect(toolsByCategory(category).length, category).toBeGreaterThan(0);
    }
  });

  it("has structurally valid, unique entries", () => {
    const seen = new Set<string>();
    for (const tool of tools) {
      expect(seen.has(tool.id), `duplicate id ${tool.id}`).toBe(false);
      seen.add(tool.id);
      expect(tool.id).toMatch(/^[a-z0-9-]+$/);
      expect(tool.name.length).toBeGreaterThan(0);
      expect(categories, `${tool.id} category`).toContain(tool.category);
      // Universal hubs have no executable; everything else must be findable.
      if (tool.category !== "universal") {
        expect(tool.detection.executables.length, `${tool.id} executables`).toBeGreaterThan(0);
      }
      expect(tool.detection.executables.every((e) => e.length > 0)).toBe(true);
    }
  });

  it("only uses anchored, home-relative path entries", () => {
    for (const tool of tools) {
      const blocks = [
        tool.storage.config,
        tool.storage.conversations,
        tool.storage.skills,
        tool.storage.agents,
        tool.storage.mcp,
        tool.detection.appDirs,
      ];
      for (const block of blocks) {
        for (const raw of [
          ...(block?.all ?? []),
          ...(block?.win32 ?? []),
          ...(block?.darwin ?? []),
          ...(block?.linux ?? []),
        ]) {
          expect(
            /^(~\/|%([A-Z_]+)%\/?|\/)/.test(raw),
            `${tool.id}: ${raw}`,
          ).toBe(true);
        }
      }
    }
  });

  it("never claims native restore without a verified adapter", () => {
    for (const tool of tools) {
      if (!tool.adapterId) {
        expect(
          tool.capabilities.nativeRestore === true,
          `${tool.id} claims nativeRestore without an adapter`,
        ).toBe(false);
      }
    }
    // And the honest inverse: the verified reference adapter IS claimed.
    const zcode = getTool("zcode");
    expect(zcode?.adapterId).toBe("zcode");
    expect(zcode?.capabilities.nativeRestore).toBe(true);
  });

  it("references adapters that actually exist", () => {
    for (const tool of tools) {
      if (tool.adapterId) {
        expect(adapterIds.has(tool.adapterId), tool.adapterId).toBe(true);
      }
    }
  });

  it("resolves %VAR% paths under the (simulated) home", () => {
    const home = "C:\\Users\\demo";
    // Separator-tolerant: path.join uses the host's separator.
    const appData = resolvePathEntry("%APPDATA%/Code", home).replaceAll("\\", "/");
    expect(appData.startsWith("C:/Users/demo/AppData/Roaming")).toBe(true);
    expect(resolvePathEntry("~/.claude", home).includes("demo")).toBe(true);
    expect(() => resolvePathEntry("relative/path", home)).toThrow(/must start with/);
  });

  it("searches by id, name and alias", () => {
    expect(searchTools("claude").map((t) => t.id)).toContain("claude-code");
    expect(searchTools("Visual Studio Code").map((t) => t.id)).toContain("vscode");
    expect(searchTools("no-such-tool-xyz")).toEqual([]);
  });

  it("labels every migration status", () => {
    for (const label of ["verified", "detection only", "data found (no adapter)", "not tested"]) {
      const statuses = ["VERIFIED", "DETECTION_ONLY", "DATA_FOUND", "NOT_TESTED"] as const;
      expect(statuses.map(migrationStatusLabel)).toContain(label);
    }
  });
});
