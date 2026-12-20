import fs from "node:fs";
import path from "node:path";

/**
 * Executable discovery. Instead of spawning `where`/`which` once per tool
 * (slow, platform-fragile), we index every filename in the PATH directories
 * plus well-known package-manager bin dirs *once*, then match all tools
 * against that index.
 */

const WINDOWS_EXE_EXTS = [".exe", ".cmd", ".bat", ".ps1", ".com", ".msi"];

export interface PathIndex {
  /** Lowercase file stem → absolute file paths. */
  byStem: Map<string, string[]>;
  /** Directories that were unreadable or missing (for diagnostics). */
  skipped: string[];
}

function extraBinDirs(home: string): string[] {
  const dirs = [
    // npm / pnpm / yarn / bun / cargo / pipx / volta / scoop
    path.join(home, "AppData", "Roaming", "npm"),
    path.join(home, ".local", "bin"),
    path.join(home, ".local", "share", "pnpm"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, ".yarn", "bin"),
    path.join(home, "scoop", "shims"),
    "/usr/local/bin",
    "/usr/bin",
    "/opt/homebrew/bin",
    "/home/linuxbrew/.linuxbrew/bin",
  ];
  return dirs;
}

export function buildPathIndex(home: string, extraDirs: string[] = []): PathIndex {
  const seen = new Set<string>();
  const dirs: string[] = [];

  const push = (dir: string): void => {
    const resolved = path.resolve(dir);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(resolved);
  };

  const envPath = process.env.PATH ?? "";
  for (const dir of envPath.split(path.delimiter)) {
    if (dir.trim()) push(dir);
  }
  for (const dir of [...extraBinDirs(home), ...extraDirs]) push(dir);

  const byStem = new Map<string, string[]>();
  const skipped: string[] = [];
  for (const dir of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      skipped.push(dir);
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const stem = executableStem(entry.name);
      const list = byStem.get(stem);
      if (list) list.push(full);
      else byStem.set(stem, [full]);
    }
  }
  return { byStem, skipped };
}

/** Filename → matchable stem ("claude.cmd" → "claude"; "codex" → "codex"). */
export function executableStem(fileName: string): string {
  const lower = fileName.toLowerCase();
  for (const ext of WINDOWS_EXE_EXTS) {
    if (lower.endsWith(ext) && lower.length > ext.length) return lower.slice(0, -ext.length);
  }
  return lower;
}

export function findExecutables(names: string[], index: PathIndex): string[] {
  const found: string[] = [];
  for (const name of names) {
    const stem = executableStem(name);
    const candidates = index.byStem.get(stem) ?? [];
    for (const candidate of candidates) {
      if (isExecutable(candidate)) found.push(candidate);
    }
  }
  return found;
}

function isExecutable(fullPath: string): boolean {
  if (process.platform === "win32") return true; // presence in PATH dir is enough
  try {
    fs.accessSync(fullPath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
