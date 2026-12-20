#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import process from "node:process";
import path from "node:path";
import { createRequire } from "node:module";
import { Command } from "commander";
import pc from "picocolors";

import {
  AppInventory,
  DataClass,
  DevshiftPackage,
  DiscoveryReport,
  DiscoveredTool,
  ExportResult,
  GENERATOR_VERSION,
  RestoreMode,
  SelectItem,
  VerifyResult,
  buildInventory,
  discoverTools,
  exportPackages,
  getHome,
  restorePackage,
  setHomeOverride,
  verifyPackage,
} from "@devshift/core";
import { antigravityAdapter } from "@devshift/adapter-antigravity";
import { claudeCodeAdapter } from "@devshift/adapter-claude-code";
import { codexAdapter } from "@devshift/adapter-codex";
import { geminiCliAdapter } from "@devshift/adapter-gemini-cli";
import { opencodeAdapter } from "@devshift/adapter-opencode";
import { zcodeAdapter } from "@devshift/adapter-zcode";

import { multiSelect, NonInteractiveError } from "./tui.js";

// The CLI's own version, read from package.json at runtime so it can never drift
// from the published version. Works both in the esbuild bundle (resolves relative
// to dist/) and under tsx/vitest (relative to src/).
const cliRequire = createRequire(import.meta.url);
const CLI_VERSION: string = (() => {
  try {
    const v = cliRequire("../package.json")?.version;
    return typeof v === "string" && v.length > 0 ? v : GENERATOR_VERSION;
  } catch {
    return GENERATOR_VERSION;
  }
})();

// ---------------------------------------------------------------------------
// Update notification — tell the user when a newer devshift is on npm.
// Checked at most once per 24 h (cached in the OS temp dir), fails silently
// when offline, and is skipped for CI / NO_UPDATE_NOTIFIER / explicit opt-out.
// ---------------------------------------------------------------------------
const UPDATE_CHECK_URL = "https://registry.npmjs.org/devshift/latest";
const UPDATE_CHECK_CACHE = path.join(os.tmpdir(), "devshift-update-check.json");
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface UpdateCheckCache {
  checkedAt: number;
  latest?: string;
}

function readUpdateCache(): UpdateCheckCache | null {
  try {
    const raw = JSON.parse(fs.readFileSync(UPDATE_CHECK_CACHE, "utf8")) as UpdateCheckCache;
    return typeof raw.checkedAt === "number" ? raw : null;
  } catch {
    return null;
  }
}

function writeUpdateCache(latest: string): void {
  try {
    const cache: UpdateCheckCache = { checkedAt: Date.now(), latest };
    fs.writeFileSync(UPDATE_CHECK_CACHE, JSON.stringify(cache));
  } catch {
    // a read-only temp dir must never break the CLI
  }
}

/** True when `a` is semver-greater than `b` (numeric x.y.z comparison). */
function isNewerVersion(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

async function fetchLatestVersion(): Promise<string | null> {
  try {
    const res = await fetch(UPDATE_CHECK_URL, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: unknown };
    return typeof data.version === "string" && data.version.length > 0 ? data.version : null;
  } catch {
    return null; // offline, timeout, registry hiccup — never bother the user
  }
}

/** Print a one-line notice on stderr when a newer version is published. */
async function runUpdateCheck(): Promise<void> {
  try {
    if (
      process.env.NO_UPDATE_NOTIFIER ||
      process.env.DEVSHIFT_NO_UPDATE_CHECK ||
      process.env.CI
    ) {
      return;
    }
    const cache = readUpdateCache();
    let latest: string | null;
    if (cache?.latest && Date.now() - cache.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
      latest = cache.latest;
    } else {
      latest = await fetchLatestVersion();
      if (latest) writeUpdateCache(latest);
    }
    if (latest && isNewerVersion(latest, CLI_VERSION)) {
      console.error(
        pc.yellow(
          `\n↟ Update available: devshift ${latest} (you are on ${CLI_VERSION}) — update: npm install -g devshift`,
        ),
      );
    }
  } catch {
    // notification is best-effort; nothing here may ever fail a command
  }
}

const adapters = [
  zcodeAdapter,
  antigravityAdapter,
  claudeCodeAdapter,
  geminiCliAdapter,
  codexAdapter,
  opencodeAdapter,
];

// ─── output helpers ─────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function statusMark(tool: DiscoveredTool): string {
  if (tool.data.detected) return pc.green("●");
  if (tool.installation.detected) return pc.cyan("▲");
  return pc.dim("○");
}

function primaryPathHint(tool: DiscoveredTool): string {
  const raw =
    tool.data.paths.find((p) => p.kind === "config") ??
    tool.data.paths.find((p) => p.kind === "conversations") ??
    tool.data.paths[0];
  return raw ? raw.raw : "—";
}

function parseAppsCsv(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function selectFromPrompt(
  title: string,
  items: SelectItem[],
  preselected?: string[],
): Promise<string[] | null> {
  return multiSelect(title, items, ...(preselected ? [{ preselected }] : []));
}

/** Interactive multi-select when possible; otherwise require --apps. */
async function requireSelection(
  title: string,
  items: SelectItem[],
  appsFlag: string | undefined,
  what: string,
): Promise<string[]> {
  if (appsFlag) {
    const wanted = parseAppsCsv(appsFlag);
    const known = new Set(items.map((i) => i.id));
    const unknown = wanted.filter((w) => !known.has(w));
    if (unknown.length > 0) {
      const available = items.map((i) => i.id);
      throw new Error(
        `unknown or unavailable ${what}: ${unknown.join(", ")}` +
          (available.length > 0
            ? ` — available: ${available.join(", ")}`
            : ` — nothing is migratable here; run \`devshift scan\``),
      );
    }
    return wanted;
  }
  const chosen = await selectFromPrompt(title, items);
  if (chosen === null) {
    throw new Error("cancelled");
  }
  if (chosen.length === 0) {
    throw new Error(`nothing selected — pick at least one ${what} (space to select, enter to confirm)`);
  }
  return chosen;
}

function classifyTotals(inventory: AppInventory): Record<DataClass, number> {
  const totals: Record<DataClass, number> = {
    portable: 0,
    "machine-specific": 0,
    sensitive: 0,
    unsupported: 0,
    regenerable: 0,
  };
  for (const item of inventory.items) {
    if (item.exists) totals[item.classification] += item.sizeBytes;
  }
  return totals;
}

function renderInventory(inventory: AppInventory): void {
  const status = inventory.detected
    ? inventory.verified
      ? pc.green("verified")
      : pc.yellow("detect-only (not yet verified)")
    : pc.dim("not detected");
  console.log("");
  console.log(`${pc.bold(inventory.appName)} ${pc.dim(`(${inventory.appId})`)} — ${status}`);
  if (!inventory.detected) return;

  console.log(`  Root: ${inventory.rootPath}`);
  const stats = Object.entries(inventory.stats);
  if (stats.length > 0) {
    console.log(`  Stats: ${stats.map(([k, v]) => `${k}=${v}`).join("  ")}`);
  }
  const totals = classifyTotals(inventory);
  const wouldPackage = totals.portable + totals["machine-specific"];
  console.log(`  Would package: ${pc.green(formatBytes(wouldPackage))}`);
  if (totals.sensitive > 0) {
    console.log(
      `  Sensitive (excluded; use --include-sensitive): ${pc.yellow(formatBytes(totals.sensitive))}`,
    );
  }
  for (const warning of inventory.warnings) {
    console.log(`  ${pc.yellow("⚠")} ${warning}`);
  }
}

function renderVerify(result: VerifyResult): void {
  for (const app of result.apps) {
    console.log("");
    console.log(`${pc.bold(app.appId)}:`);
    if (app.checksumFailures.length > 0) {
      console.log(pc.red(`  Checksum failures: ${app.checksumFailures.length}`));
      for (const f of app.checksumFailures.slice(0, 10)) console.log(pc.red(`    ${f}`));
    }
    if (app.missingPaths.length > 0) {
      console.log(pc.red(`  Missing files: ${app.missingPaths.length}`));
      for (const f of app.missingPaths.slice(0, 10)) console.log(pc.red(`    ${f}`));
    }
    for (const db of app.dbResults) {
      const ok = db.integrity === "ok";
      console.log(`  DB ${db.path}: ${ok ? pc.green("integrity ok") : pc.red(db.integrity)}`);
    }
    const mismatches = Object.entries(app.statMismatches);
    if (mismatches.length > 0) {
      for (const [key, m] of mismatches) {
        console.log(pc.red(`  Stat "${key}": expected ${m.expected}, found ${m.actual}`));
      }
    }
    const appOk =
      app.checksumFailures.length === 0 &&
      app.missingPaths.length === 0 &&
      app.dbResults.every((d) => d.integrity === "ok") &&
      mismatches.length === 0;
    console.log(`  Result: ${appOk ? pc.green("OK") : pc.red("FAILED")}`);
  }
  console.log("");
  console.log(result.ok ? pc.green("Verify: PASS") : pc.red("Verify: FAIL"));
}

// ─── password prompt (no echo) ──────────────────────────────────────

function promptPassword(label: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(label);
    const chars: string[] = [];
    const wasRaw = process.stdin.isRaw;
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    const onData = (chunk: Buffer): void => {
      const input = chunk.toString("utf8");
      if (input === "\r" || input === "\n") {
        process.stdin.off("data", onData);
        if (process.stdin.isTTY) process.stdin.setRawMode(wasRaw ?? false);
        process.stdout.write("\n");
        resolve(chars.join(""));
      } else if (input === "\u0003") {
        process.exit(130);
      } else if (input === "\u007f" || input === "\b") {
        chars.pop();
      } else {
        chars.push(input);
      }
    };
    process.stdin.on("data", onData);
  });
}

function promptConfirm(label: string): Promise<boolean> {
  return new Promise((resolve) => {
    process.stdout.write(`${label} [y/N] `);
    const onData = (chunk: Buffer): void => {
      const answer = chunk.toString("utf8").trim().toLowerCase();
      process.stdin.off("data", onData);
      console.log("");
      resolve(answer === "y" || answer === "yes");
    };
    process.stdin.on("data", onData);
  });
}

// ─── discovery rendering ────────────────────────────────────────────

async function renderScanReport(report: DiscoveryReport): Promise<void> {
  console.log(`DevShift — Agent Discovery`);
  console.log(`Home: ${report.home}`);
  console.log("");
  console.log(
    `Registered ${report.registered} tools · ` +
      `${pc.cyan(`installed ${report.installed}`)} · ` +
      `${pc.green(`with data ${report.withData}`)} · ` +
      `${pc.bold(`verified adapters ${report.verifiedAdapters}`)}`,
  );

  const withData = report.tools.filter((t) => t.data.detected);
  const installedOnly = report.tools.filter(
    (t) => !t.data.detected && t.installation.detected,
  );
  const rest = report.tools.filter((t) => !t.data.detected && !t.installation.detected);

  if (withData.length > 0) {
    console.log("");
    console.log(pc.bold("Data found:"));
    for (const tool of withData) {
      console.log(`  ${statusMark(tool)} ${pc.bold(tool.definition.name)} ${pc.dim(`(${tool.definition.id})`)} — ${tool.definition.category} — ${labelFor(tool)}`);
      for (const p of tool.data.paths) {
        if (!p.exists) continue;
        const shared = p.shared ? pc.dim(" shared") : "";
        console.log(
          `      ${p.kind}: ${p.raw} ${pc.dim(formatBytes(p.sizeBytes))}${shared}${p.truncated ? pc.yellow(" (size truncated)") : ""}`,
        );
      }
      if (tool.installation.envRoot) {
        console.log(`      env override root: ${tool.installation.envRoot}`);
      }
      const adapter = tool.definition.adapterId
        ? adapters.find((a) => a.id === tool.definition.adapterId)
        : undefined;
      if (adapter?.verified) {
        try {
          const inventory = await buildInventory(adapter, getHome());
          const stats = Object.entries(inventory.stats);
          if (stats.length > 0) {
            console.log(`      ${pc.dim(stats.map(([k, v]) => `${k}=${v}`).join(" · "))}`);
          }
        } catch {
          /* stats are best-effort */
        }
      }
      if (tool.definition.note) console.log(`      ${pc.dim(tool.definition.note)}`);
    }
  }

  if (installedOnly.length > 0) {
    console.log("");
    console.log(pc.bold("Installed, no data found:"));
    for (const tool of installedOnly) {
      const where =
        tool.installation.executablePaths[0] ??
        tool.installation.appDirPaths[0] ??
        (tool.installation.npmGlobal ? "npm global" : "detected");
      console.log(
        `  ${statusMark(tool)} ${tool.definition.name} ${pc.dim(`(${tool.definition.id})`)} — ${pc.dim(where)}`,
      );
    }
  }

  console.log("");
  console.log(
    pc.dim(`${rest.length} registered tools not detected on this computer — run \`devshift list\` for the full registry.`),
  );
}

function labelFor(tool: DiscoveredTool): string {
  return tool.migration.status === "VERIFIED"
    ? pc.green(tool.migration.label)
    : pc.yellow(tool.migration.label);
}

// ─── CLI definition ─────────────────────────────────────────────────

const program = new Command();
program
  .name("devshift")
  .description(
    "Migrate your AI coding environment — conversations, sessions, skills and config — between computers.\n" +
      "Discover every AI CLI, IDE and agent on the machine; migrate only what you select.\n" +
      "Local-first: no account, no cloud, no telemetry.",
  )
  .version(CLI_VERSION)
  .option("--home <dir>", "override the home directory (simulate another machine)")
  .hook("preAction", (thisCommand: Command) => {
    const opts = thisCommand.opts() as { home?: string };
    setHomeOverride(opts.home);
  });

program
  .command("list")
  .description("Show the full tool registry (installed or not) with live status")
  .option("--installed", "only tools detected on this computer", false)
  .option("--category <category>", "filter by category (terminal-agent, ide, orchestrator, universal)")
  .option("--json", "machine-readable output")
  .action(async (opts: { installed?: boolean; category?: string; json?: boolean }) => {
    const report = await discoverTools({ sizes: false, adapters });
    let tools = report.tools;
    if (opts.installed) {
      tools = tools.filter((t) => t.installation.detected || t.data.detected);
    }
    if (opts.category) {
      tools = tools.filter((t) => t.definition.category === opts.category);
    }
    if (opts.json) {
      console.log(
        JSON.stringify(
          tools.map((t) => ({
            id: t.definition.id,
            name: t.definition.name,
            category: t.definition.category,
            installed: t.installation.detected,
            dataDetected: t.data.detected,
            migration: t.migration.status,
            paths: t.data.paths.map((p) => p.raw),
            docsUrl: t.definition.docsUrl,
          })),
          null,
          2,
        ),
      );
      return;
    }
    console.log(
      `DevShift registry — ${report.registered} tools (${report.withData} with data, ${report.installed} installed)\n`,
    );
    for (const tool of tools) {
      const docs = tool.definition.docsUrl ? pc.dim(`  ${tool.definition.docsUrl}`) : "";
      console.log(
        `${statusMark(tool)} ${tool.definition.name.padEnd(24)} ${pc.dim(tool.definition.category.padEnd(14))} ${labelFor(tool)}${docs}`,
      );
      console.log(`    ${pc.dim(primaryPathHint(tool))}`);
    }
    console.log(
      `\n${pc.dim("● data found · ▲ installed · ○ not detected — statuses reflect this computer right now")}`,
    );
  });

program
  .command("scan")
  .description("Discover installed AI tools and report what can be migrated (read-only)")
  .option("--deep", "also check npm global packages and Start Menu / Applications", false)
  .option("--no-sizes", "skip measuring directory sizes (faster)")
  .option("--json", "machine-readable output")
  .action(async (opts: { deep: boolean; sizes: boolean; json?: boolean }) => {
    const report = await discoverTools({
      deep: opts.deep,
      sizes: opts.sizes,
      adapters,
    });
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    await renderScanReport(report);
  });

program
  .command("preview")
  .description("Show exactly what an export would include for the selected apps")
  .option("--apps <ids>", "comma-separated application ids (interactive selection when omitted)")
  .option("--include-sensitive", "include sensitive data (credentials, keys)", false)
  .option("--json", "machine-readable output")
  .action(async (opts: { apps?: string; includeSensitive: boolean; json?: boolean }) => {
    const report = await discoverTools({ adapters });
    const candidates = selectableAdapters(report);
    const items: SelectItem[] = candidates.map(([tool, adapter]) => ({
      id: adapter.id,
      label: tool.definition.name,
      hint: `${formatBytes(tool.data.totalBytes)} · ${tool.migration.label}`,
    }));
    const selectedIds = await requireSelection(
      "Preview which applications?",
      items,
      opts.apps,
      "application",
    );

    const inventories: AppInventory[] = [];
    for (const id of selectedIds) {
      const adapter = adapters.find((a) => a.id === id);
      if (adapter) inventories.push(await buildInventory(adapter, getHome()));
    }
    if (opts.json) {
      console.log(JSON.stringify(inventories, null, 2));
      return;
    }
    for (const inventory of inventories) {
      renderInventory(inventory);
      console.log(`  Planned items:`);
      for (const item of inventory.items) {
        if (!item.exists) continue;
        const excluded =
          item.classification === "regenerable" ||
          item.classification === "unsupported" ||
          (item.classification === "sensitive" && !opts.includeSensitive);
        const mark = excluded ? pc.dim("✗") : pc.green("✓");
        const note = excluded ? pc.dim(` (${item.classification})`) : "";
        console.log(
          `    ${mark} ${item.relPath}${item.kind === "dir" ? "/" : ""} ${pc.dim(formatBytes(item.sizeBytes))}${note}`,
        );
      }
    }
  });

/** Adapter-backed tools that actually hold data — the only exportable sources. */
function selectableAdapters(report: DiscoveryReport): Array<[DiscoveredTool, (typeof adapters)[number]]> {
  const out: Array<[DiscoveredTool, (typeof adapters)[number]]> = [];
  const seenAdapters = new Set<string>();
  for (const tool of report.tools) {
    if (!tool.definition.adapterId || !tool.data.detected) continue;
    // Several registry entries can share one adapter (e.g. Antigravity CLI
    // and the Antigravity IDE both live under ~/.gemini) — offer it once.
    if (seenAdapters.has(tool.definition.adapterId)) continue;
    const adapter = adapters.find((a) => a.id === tool.definition.adapterId);
    if (adapter?.verified) {
      seenAdapters.add(tool.definition.adapterId);
      out.push([tool, adapter]);
    }
  }
  return out;
}

/** Detected tools DevShift cannot migrate yet: unverified adapters or no adapter at all. */
function nonMigratableDetected(report: DiscoveryReport): string[] {
  return report.tools
    .filter(
      (t) =>
        (t.data.detected || t.installation.detected) &&
        (t.migration.status === "DETECTION_ONLY" || t.migration.status === "DATA_FOUND"),
    )
    .map((t) => `${t.definition.name} (${t.definition.id})`);
}

program
  .command("export")
  .description("Create a self-contained migration package for the selected applications")
  .option("-a, --apps <ids>", "comma-separated application ids (interactive selection when omitted)")
  .option("-o, --output <path>", "output package path")
  .option("--include-sensitive", "include sensitive data (credentials, keys)", false)
  .option("--encrypt", "encrypt the package with a password", false)
  .option("--password <pw>", "encryption password (avoid; prefer the interactive prompt)")
  .option("--yes", "skip the confirmation prompt", false)
  .option("--json", "machine-readable output")
  .action(
    async (opts: {
      apps?: string;
      output?: string;
      includeSensitive: boolean;
      encrypt: boolean;
      password?: string;
      yes: boolean;
      json?: boolean;
    }) => {
      const report = await discoverTools({ adapters });
      const candidates = selectableAdapters(report);
      if (candidates.length === 0) {
        throw new Error(
          "nothing to export — no verified adapter found data on this computer. Run `devshift scan` first.",
        );
      }
      const items: SelectItem[] = candidates.map(([tool, adapter]) => ({
        id: adapter.id,
        label: tool.definition.name,
        hint: `${formatBytes(tool.data.totalBytes)} · ${tool.migration.label}`,
      }));
      const selectedIds = await requireSelection(
        "Which applications do you want to migrate?",
        items,
        opts.apps,
        "application",
      );

      const chosen = candidates.filter(([, adapter]) => selectedIds.includes(adapter.id));
      // Estimate what will actually be PACKAGED (same classification rules the
      // engine applies) — not the raw discovered size, which includes caches,
      // logs and other regenerable data that never travels.
      let totalBytes = 0;
      for (const [, adapter] of chosen) {
        const inventory = await buildInventory(adapter, getHome());
        for (const item of inventory.items) {
          const packaged =
            item.exists &&
            item.classification !== "regenerable" &&
            item.classification !== "unsupported" &&
            !(item.classification === "sensitive" && !opts.includeSensitive);
          if (packaged) totalBytes += item.sizeBytes ?? 0;
        }
      }

      // Nothing has been touched yet — show the exact scope and confirm.
      console.log("");
      console.log(pc.bold("Migration preview"));
      console.log(`  Selected:   ${chosen.map(([t]) => t.definition.name).join(", ")}`);
      const excludedNames = report.tools
        .filter((t) => !selectedIds.includes(t.definition.adapterId ?? ""))
        .filter((t) => t.data.detected)
        .map((t) => t.definition.name);
      if (excludedNames.length > 0) {
        console.log(pc.dim(`  Excluded:   ${excludedNames.join(", ")}`));
      }
      const notMigratable = nonMigratableDetected(report);
      if (notMigratable.length > 0) {
        console.log(pc.dim(`  Detected but not migratable yet: ${notMigratable.join(", ")} — adapters unverified or pending`));
      }
      console.log(`  Estimated:  ${formatBytes(totalBytes)} to be packaged`);
      console.log(
        opts.includeSensitive
          ? pc.yellow("  Sensitive:  INCLUDED (credentials travel in the package)")
          : `  Sensitive:  excluded (use --include-sensitive to override)`,
      );
      console.log(pc.dim("  Nothing has been modified yet."));

      if (!opts.yes) {
        const confirmed = await promptConfirm("Start export?");
        if (!confirmed) {
          console.log("Aborted.");
          return;
        }
      }

      let password: string | undefined;
      if (opts.encrypt) {
        password = opts.password ?? (await promptPassword("Package password: "));
        const confirm = await promptPassword("Confirm password: ");
        if (password !== confirm) {
          console.error(pc.red("Passwords do not match"));
          process.exitCode = 1;
          return;
        }
      }
      const result: ExportResult = await exportPackages(adapters, getHome(), {
        apps: selectedIds,
        ...(opts.output ? { output: opts.output } : {}),
        includeSensitive: opts.includeSensitive,
        encrypt: opts.encrypt,
        ...(password ? { password } : {}),
        generatorVersion: CLI_VERSION,
        onProgress: (message) => console.log(pc.dim(message)),
      });
      if (opts.json) {
        console.log(JSON.stringify({ packagePath: result.packagePath, bytes: result.bytes }));
        return;
      }
      console.log("");
      console.log(pc.green(`Package created: ${result.packagePath}`));
      console.log(`  Size: ${formatBytes(result.bytes)}`);
      console.log(
        `  Applications: ${result.manifest.applications.map((a) => a.id).join(", ") || "none"}`,
      );
      if (opts.includeSensitive) {
        console.log(
          pc.yellow("  This package contains credentials — keep it private and delete it after restore."),
        );
      }
    },
  );

program
  .command("import")
  .description("Restore selected applications from a migration package")
  .argument("<package>", "path to a devshift package (.zip)")
  .option("-a, --apps <ids>", "comma-separated application ids (interactive selection when omitted)")
  .option("--mode <mode>", "replace (overwrite, with rollback) or merge (keep existing files)", "replace")
  .option("--remap <old=new>", "rewrite an absolute source path to a new one (repeatable)", (v: string, prev: string[]) => [...prev, v], [] as string[])
  .option("--yes", "do not ask for confirmation", false)
  .option("--password <pw>", "password for an encrypted package")
  .action(
    async (
      packagePath: string,
      opts: { apps?: string; mode: string; remap: string[]; yes: boolean; password?: string },
    ) => {
      const mode = opts.mode as RestoreMode;
      if (mode !== "replace" && mode !== "merge") {
        throw new Error(`Invalid --mode "${opts.mode}" (expected replace or merge)`);
      }

      // Inspect the package first so the user chooses from real contents.
      const pkg = await DevshiftPackage.open(packagePath, opts.password);
      const contained = pkg.manifest.applications.map((app) => {
        const bytes = app.items
          .filter((i) => i.packaged)
          .reduce((sum, i) => sum + i.sizeBytes, 0);
        return {
          id: app.id,
          name: app.name,
          verified: app.verified,
          rootRelPath: app.rootRelPath,
          bytes,
          stats: app.stats,
        };
      });
      await pkg.close();
      if (contained.length === 0) {
        throw new Error("this package contains no applications");
      }

      const items: SelectItem[] = contained.map((app) => {
        const statLine = Object.entries(app.stats)
          .map(([k, v]) => `${k}=${v}`)
          .join(" · ");
        return {
          id: app.id,
          label: app.name,
          hint: `${formatBytes(app.bytes)}${statLine ? ` · ${statLine}` : ""}${app.verified ? "" : " · unverified"}`,
        };
      });
      const selectedIds = await requireSelection(
        "Which applications do you want to restore?",
        items,
        opts.apps,
        "application",
      );

      // Destination report: what exists here, what will be created.
      const home = getHome();
      console.log("");
      console.log(pc.bold("Restore plan"));
      const existedBefore = new Map<string, boolean>();
      for (const id of selectedIds) {
        const inPackage = contained.find((c) => c.id === id);
        const rootRel = adapters.find((a) => a.id === id)?.rootRelPath ?? inPackage?.rootRelPath ?? id;
        const rootPath = path.join(home, rootRel);
        const exists = fs.existsSync(rootPath);
        existedBefore.set(id, exists);
        if (exists) {
          console.log(
            `  ${pc.bold(inPackage?.name ?? id)}: existing data at ${pc.dim(rootRel)} — ` +
              (mode === "replace"
                ? pc.yellow("will be backed up and replaced")
                : pc.cyan("kept (merge; databases never merged)")),
          );
        } else {
          console.log(
            `  ${pc.bold(inPackage?.name ?? id)}: destination ${pc.dim(rootRel)} will be created — ` +
              pc.dim("the application itself is not installed here"),
          );
        }
      }

      if (mode === "replace" && !opts.yes) {
        const confirmed = await promptConfirm(
          "Existing files will be backed up to a rollback directory and replaced. Continue?",
        );
        if (!confirmed) {
          console.log("Aborted.");
          return;
        }
      }

      const result = await restorePackage(adapters, home, packagePath, {
        mode,
        remap: opts.remap,
        apps: selectedIds,
        ...(opts.password ? { password: opts.password } : {}),
        onProgress: (message) => console.log(pc.dim(message)),
      });
      console.log("");
      console.log(pc.green(`Restored: ${result.restoredApps.join(", ") || "nothing"}`));

      // Destination-prepared ≠ installed — say so explicitly.
      for (const id of result.restoredApps) {
        if (!existedBefore.get(id)) {
          console.log(
            pc.yellow(
              `  ${id}: destination prepared — install the application itself to use the restored data.`,
            ),
          );
        }
      }
      if (result.rollbackDir) {
        console.log(`  Rollback of overwritten files: ${result.rollbackDir}`);
      }
      for (const remap of result.remaps) {
        console.log(
          `  Remap (${remap.appId}): ${remap.textFilesChanged} text file(s), ${remap.dbChanges} DB row(s)`,
        );
      }
      for (const warning of result.warnings) console.log(pc.yellow(`  ⚠ ${warning}`));
    },
  );

program
  .command("verify")
  .description("Verify a restored environment against the package manifest")
  .argument("<package>", "path to a devshift package (.zip)")
  .option("--password <pw>", "password for an encrypted package")
  .option("--json", "machine-readable output")
  .action(async (packagePath: string, opts: { password?: string; json?: boolean }) => {
    const result = await verifyPackage(adapters, getHome(), packagePath, {
      ...(opts.password ? { password: opts.password } : {}),
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      renderVerify(result);
    }
    if (!result.ok) process.exitCode = 1;
  });

program
  .parseAsync(process.argv)
  .then(() => runUpdateCheck())
  .catch((error: unknown) => {
  if (error instanceof NonInteractiveError) {
    console.error(pc.yellow(error.message));
  } else {
    console.error(pc.red(error instanceof Error ? error.message : String(error)));
  }
  process.exitCode = 1;
});
