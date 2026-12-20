#!/usr/bin/env node
import process from "node:process";
import { Command } from "commander";
import pc from "picocolors";
import {
  AppInventory,
  DataClass,
  ExportResult,
  GENERATOR_VERSION,
  RestoreMode,
  VerifyResult,
  exportPackages,
  getHome,
  restorePackage,
  scanAll,
  setHomeOverride,
  verifyPackage,
} from "@devshift/core";
import { claudeCodeAdapter } from "@devshift/adapter-claude-code";
import { codexAdapter } from "@devshift/adapter-codex";
import { geminiCliAdapter } from "@devshift/adapter-gemini-cli";
import { opencodeAdapter } from "@devshift/adapter-opencode";
import { zcodeAdapter } from "@devshift/adapter-zcode";

const adapters = [
  zcodeAdapter,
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
    ? adapterStatus(inventory)
    : pc.dim("not detected");
  console.log("");
  console.log(
    `${pc.bold(inventory.appName)} ${pc.dim(`(${inventory.appId})`)} — ${status}`,
  );
  if (!inventory.detected) return;

  console.log(`  Root: ${inventory.rootPath}`);
  const stats = Object.entries(inventory.stats);
  if (stats.length > 0) {
    console.log(`  Stats: ${stats.map(([k, v]) => `${k}=${v}`).join("  ")}`);
  }

  const totals = classifyTotals(inventory);
  const wouldPackage = totals.portable + totals["machine-specific"];
  console.log(`  Would package: ${pc.green(formatBytes(wouldPackage))}`);
  const skipped = formatBytes(totals.regenerable);
  if (totals.regenerable > 0) console.log(`  Skipped caches: ${pc.dim(skipped)}`);
  if (totals.sensitive > 0) {
    console.log(
      `  Sensitive (excluded; use --include-sensitive): ${pc.yellow(formatBytes(totals.sensitive))}`,
    );
  }
  for (const warning of inventory.warnings) {
    console.log(`  ${pc.yellow("⚠")} ${warning}`);
  }
}

function adapterStatus(inventory: AppInventory): string {
  return inventory.verified ? pc.green("verified") : pc.yellow("detect-only (not yet verified)");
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

// ─── CLI definition ─────────────────────────────────────────────────

const program = new Command();
program
  .name("devshift")
  .description(
    "Migrate your AI coding assistant environment and conversation history between computers.\n" +
      "Local-first: no account, no cloud, no telemetry.",
  )
  .version(GENERATOR_VERSION)
  .option("--home <dir>", "override the home directory (simulate another machine)")
  .hook("preAction", (thisCommand: Command) => {
    const opts = thisCommand.opts() as { home?: string };
    setHomeOverride(opts.home);
  });

program
  .command("list")
  .description("List supported applications and their verification status")
  .action(() => {
    console.log("Supported applications:\n");
    for (const adapter of adapters) {
      const status = adapter.verified ? pc.green("verified") : pc.yellow("detect-only");
      console.log(
        `  ${adapter.id.padEnd(14)} ${adapter.name.padEnd(20)} ${status}  ${pc.dim("~/" + adapter.rootRelPath.replaceAll("\\", "/"))}`,
      );
    }
    console.log(
      `\n${pc.dim("detect-only adapters can scan and report but export/restore is refused until verified.")}`,
    );
  });

program
  .command("scan")
  .description("Detect installed applications and report what can be migrated")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const inventories = await scanAll(adapters, getHome());
    if (opts.json) {
      console.log(JSON.stringify(inventories, null, 2));
      return;
    }
    console.log(`Scanning home: ${getHome()}\n`);
    for (const inventory of inventories) renderInventory(inventory);
  });

program
  .command("preview")
  .description("Show exactly what an export would include")
  .option("--apps <ids>", "comma-separated application ids", "zcode")
  .option("--include-sensitive", "include sensitive data (credentials, keys)", false)
  .option("--json", "machine-readable output")
  .action(async (opts: { apps: string; includeSensitive: boolean; json?: boolean }) => {
    const wanted = opts.apps.split(",").map((s) => s.trim());
    const inventories = await scanAll(adapters, getHome());
    const selected = inventories.filter((i) => wanted.includes(i.appId));
    if (opts.json) {
      console.log(JSON.stringify(selected, null, 2));
      return;
    }
    for (const inventory of selected) {
      renderInventory(inventory);
      console.log(`  Planned items:`);
      for (const item of inventory.items) {
        if (!item.exists) continue;
        const excluded =
          item.classification === "regenerable" ||
          item.classification === "unsupported" ||
          (item.classification === "sensitive" && !opts.includeSensitive);
        const mark = excluded ? pc.dim("✗") : pc.green("✓");
        const note = excluded
          ? item.classification === "sensitive" && opts.includeSensitive
            ? ""
            : pc.dim(` (${item.classification})`)
          : "";
        console.log(
          `    ${mark} ${item.relPath}${item.kind === "dir" ? "/" : ""} ${pc.dim(formatBytes(item.sizeBytes))}${note}`,
        );
      }
    }
  });

program
  .command("export")
  .description("Create a self-contained migration package")
  .option("--apps <ids>", "comma-separated application ids", "zcode")
  .option("-o, --output <path>", "output package path")
  .option("--include-sensitive", "include sensitive data (credentials, keys)", false)
  .option("--encrypt", "encrypt the package with a password", false)
  .option("--password <pw>", "encryption password (avoid; prefer the interactive prompt)")
  .option("--json", "machine-readable output")
  .action(
    async (opts: {
      apps: string;
      output?: string;
      includeSensitive: boolean;
      encrypt: boolean;
      password?: string;
      json?: boolean;
    }) => {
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
        apps: opts.apps.split(",").map((s) => s.trim()),
        ...(opts.output ? { output: opts.output } : {}),
        includeSensitive: opts.includeSensitive,
        encrypt: opts.encrypt,
        ...(password ? { password } : {}),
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
  .description("Restore a migration package on this computer")
  .argument("<package>", "path to a devshift package (.zip)")
  .option("--mode <mode>", "replace (overwrite, with rollback) or merge (keep existing files)", "replace")
  .option("--remap <old=new>", "rewrite an absolute source path to a new one (repeatable)", (v: string, prev: string[]) => [...prev, v], [] as string[])
  .option("--yes", "do not ask for confirmation", false)
  .option("--password <pw>", "password for an encrypted package")
  .action(
    async (
      packagePath: string,
      opts: { mode: string; remap: string[]; yes: boolean; password?: string },
    ) => {
      const mode = opts.mode as RestoreMode;
      if (mode !== "replace" && mode !== "merge") {
        console.error(pc.red(`Invalid --mode "${opts.mode}" (expected replace or merge)`));
        process.exitCode = 1;
        return;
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
      const result = await restorePackage(adapters, getHome(), packagePath, {
        mode,
        remap: opts.remap,
        ...(opts.password ? { password: opts.password } : {}),
        onProgress: (message) => console.log(pc.dim(message)),
      });
      console.log("");
      console.log(pc.green(`Restored: ${result.restoredApps.join(", ") || "nothing"}`));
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

program.parseAsync(process.argv).catch((error: unknown) => {
  console.error(pc.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
