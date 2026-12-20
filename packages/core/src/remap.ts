import fs from "node:fs";
import path from "node:path";
import { PathMapping } from "./types.js";

/** Parse repeated `--remap "OLD=NEW"` arguments. */
export function parseRemapArgs(args: string[]): PathMapping[] {
  return args.map((arg) => {
    const index = arg.indexOf("=");
    if (index <= 0 || index === arg.length - 1) {
      throw new Error(`Invalid --remap value "${arg}"; expected "OLD=NEW"`);
    }
    return { from: arg.slice(0, index), to: arg.slice(index + 1) };
  });
}

/**
 * JSON-embedded Windows paths are stored with escaped backslashes
 * (`C:\\Users\\…`), which a raw-text replace would miss. Each mapping is
 * applied in both raw and JSON-escaped form.
 */
function escaped(value: string): string {
  return value.replaceAll("\\", "\\\\");
}

const TEXT_EXTENSIONS = new Set([
  ".json",
  ".jsonc",
  ".jsonl",
  ".toml",
  ".md",
  ".txt",
  ".yml",
  ".yaml",
]);

/**
 * Rewrite absolute source-machine paths inside plain-text configuration and
 * transcript files. Binary content is left untouched. Returns the number of
 * files changed.
 */
export function applyTextRemap(
  root: string,
  mappings: PathMapping[],
  options: { includeExtensions?: Set<string>; excludeRelPaths?: string[] } = {},
): number {
  if (mappings.length === 0) return 0;
  const extensions = options.includeExtensions ?? TEXT_EXTENSIONS;
  const excluded = new Set((options.excludeRelPaths ?? []).map((p) => path.resolve(p)));
  let changed = 0;

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (excluded.has(path.resolve(full))) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        let content: string;
        try {
          content = fs.readFileSync(full, "utf8");
        } catch {
          continue; // not valid UTF-8 — leave untouched
        }
        let updated = content;
        for (const mapping of mappings) {
          if (!mapping.from) continue;
          updated = updated.replaceAll(mapping.from, mapping.to);
          const fromEscaped = escaped(mapping.from);
          if (fromEscaped !== mapping.from) {
            updated = updated.replaceAll(fromEscaped, escaped(mapping.to));
          }
        }
        if (updated !== content) {
          fs.writeFileSync(full, updated, "utf8");
          changed++;
        }
      }
    }
  };
  walk(root);
  return changed;
}

/**
 * Rewrite machine paths in an EXPLICIT list of files — for adapters whose
 * data spans several roots (e.g. OpenCode's `~/.local/share` +
 * `~/.config`) where walking a common ancestor would sweep unrelated data.
 * Same raw + JSON-escaped replacement rules as {@link applyTextRemap}.
 * Returns the number of files changed.
 */
export function remapTextFiles(files: string[], mappings: PathMapping[]): number {
  if (mappings.length === 0) return 0;
  let changed = 0;
  for (const file of files) {
    let content: string;
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue; // unreadable or not valid UTF-8 — leave untouched
    }
    let updated = content;
    for (const mapping of mappings) {
      if (!mapping.from) continue;
      updated = updated.replaceAll(mapping.from, mapping.to);
      const fromEscaped = escaped(mapping.from);
      if (fromEscaped !== mapping.from) {
        updated = updated.replaceAll(fromEscaped, escaped(mapping.to));
      }
    }
    if (updated !== content) {
      fs.writeFileSync(file, updated, "utf8");
      changed++;
    }
  }
  return changed;
}

/** Collect files under `dir` matching an extension (case-insensitive), recursively. */
export function collectFiles(dir: string, extensions: Set<string>): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (d: string): void => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) out.push(full);
    }
  };
  walk(dir);
  return out;
}
