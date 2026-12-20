import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** Streamed sha256 so multi-GB databases never sit in memory. */
export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export function toPosix(p: string): string {
  return p.replaceAll("\\", "/");
}

async function walk(dir: string, base: string, out: string[]): Promise<void> {
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, base, out);
    } else if (entry.isFile()) {
      out.push(toPosix(path.relative(base, full)));
    }
  }
}

/** Recursively hash every file under `root`; keys are POSIX relative paths. */
export async function hashTree(root: string): Promise<Map<string, string>> {
  const files: string[] = [];
  await walk(root, root, files);
  files.sort();
  const hashes = new Map<string, string>();
  for (const rel of files) {
    hashes.set(rel, await sha256File(path.join(root, rel)));
  }
  return hashes;
}
