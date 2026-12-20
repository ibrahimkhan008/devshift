import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yazl from "yazl";
import yauzl from "yauzl";
import { sha256File, toPosix } from "./checksums.js";
import { Checksums, Manifest, checksumsSchema, manifestSchema } from "./manifest.js";
import { decryptFile, encryptFile, isEncryptedPackage } from "./crypto.js";

export const MANIFEST_ENTRY = "manifest.json";
export const CHECKSUMS_ENTRY = "checksums.json";

/** Zip-slip guard: an entry name must resolve inside `destRoot`. */
function safeJoin(destRoot: string, entryName: string): string {
  if (path.isAbsolute(entryName) || entryName.includes("\0")) {
    throw new Error(`Unsafe archive entry: ${entryName}`);
  }
  const target = path.resolve(destRoot, entryName);
  const root = path.resolve(destRoot);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`Unsafe archive entry escapes destination: ${entryName}`);
  }
  return target;
}

export interface WritePackageInput {
  stagingDir: string;
  manifest: Manifest;
  outPath: string;
  encrypt?: boolean;
  password?: string;
  onProgress?: (message: string) => void;
}

async function walkFiles(dir: string, skip?: string): Promise<string[]> {
  const out: string[] = [];
  async function rec(current: string): Promise<void> {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await rec(full);
      else if (entry.isFile()) {
        const rel = toPosix(path.relative(dir, full));
        if (rel !== skip) out.push(rel);
      }
    }
  }
  await rec(dir);
  return out;
}

/**
 * Package a staging tree into a zip. `manifest.json` is written first and
 * included in the checksums; `checksums.json` cannot include itself and is
 * excluded (standard self-reference).
 */
export async function writePackage(input: WritePackageInput): Promise<void> {
  const { stagingDir, manifest, outPath, onProgress } = input;
  fs.writeFileSync(path.join(stagingDir, MANIFEST_ENTRY), JSON.stringify(manifest, null, 2));

  const checksumFiles: Record<string, string> = {};
  for (const rel of await walkFiles(stagingDir, CHECKSUMS_ENTRY)) {
    checksumFiles[rel] = await sha256File(path.join(stagingDir, rel));
  }
  const checksums: Checksums = { algorithm: "sha256", files: checksumFiles };
  fs.writeFileSync(path.join(stagingDir, CHECKSUMS_ENTRY), JSON.stringify(checksums, null, 2));

  onProgress?.("Compressing package…");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-zip-"));
  const plainZip = path.join(tempDir, "package.zip");
  try {
    await zipDirectory(stagingDir, plainZip);
    if (input.encrypt && input.password) {
      onProgress?.("Encrypting package…");
      await encryptFile(plainZip, outPath, input.password);
    } else {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.renameSync(plainZip, outPath);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function zipDirectory(sourceDir: string, outPath: string): Promise<void> {
  const zip = new yazl.ZipFile();
  const files = await walkFiles(sourceDir);
  files.sort();
  for (const rel of files) {
    zip.addFile(path.join(sourceDir, rel), rel);
  }
  zip.end();
  await new Promise<void>((resolve, reject) => {
    zip.outputStream
      .pipe(fs.createWriteStream(outPath))
      .on("close", () => resolve())
      .on("error", reject);
  });
}

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, zipfile) => {
      if (err || !zipfile) reject(err ?? new Error("Failed to open package"));
      else resolve(zipfile);
    });
  });
}

/**
 * yauzl's `close()` is synchronous and takes NO callback (it just unrefs the
 * reader) — awaiting a completion callback would hang forever.
 */
function closeZip(zip: yauzl.ZipFile): void {
  zip.close();
}

/**
 * Read `manifest.json` and `checksums.json` in a single pass. Entries are
 * captured as they stream by — a second pass would exhaust yauzl's lazy
 * entry cursor, so never read metadata in two scans.
 */
function readPackageMetadata(
  zip: yauzl.ZipFile,
): Promise<{ manifest: unknown; checksums: unknown }> {
  return new Promise((resolve, reject) => {
    const found: { manifest?: unknown; checksums?: unknown } = {};
    const onEntry = (entry: yauzl.Entry): void => {
      if (entry.fileName !== MANIFEST_ENTRY && entry.fileName !== CHECKSUMS_ENTRY) {
        zip.readEntry();
        return;
      }
      const which = entry.fileName === MANIFEST_ENTRY ? ("manifest" as const) : ("checksums" as const);
      zip.openReadStream(entry, (err, stream) => {
        if (err || !stream) {
          cleanup();
          reject(err ?? new Error(`Cannot read ${entry.fileName}`));
          return;
        }
        const chunks: Buffer[] = [];
        stream.on("data", (chunk: Buffer) => chunks.push(chunk));
        stream.on("error", (e) => {
          cleanup();
          reject(e);
        });
        stream.on("end", () => {
          found[which] = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (found.manifest !== undefined && found.checksums !== undefined) {
            cleanup();
            resolve({ manifest: found.manifest, checksums: found.checksums });
          } else {
            zip.readEntry();
          }
        });
      });
    };
    const onEnd = (): void => {
      cleanup();
      reject(
        new Error(
          `Package is missing ${found.manifest === undefined ? MANIFEST_ENTRY : CHECKSUMS_ENTRY}`,
        ),
      );
    };
    const onError = (e: Error): void => {
      cleanup();
      reject(e);
    };
    const cleanup = (): void => {
      zip.off("entry", onEntry);
      zip.off("end", onEnd);
      zip.off("error", onError);
    };
    zip.on("entry", onEntry);
    zip.on("end", onEnd);
    zip.on("error", onError);
    zip.readEntry();
  });
}

/** A DevShift migration package opened for reading. */
export class DevshiftPackage {
  manifest!: Manifest;
  checksums!: Checksums;
  /** Archive path — a decrypted temp copy for encrypted packages. */
  private zipPath!: string;
  private decryptedTempDir?: string;

  private constructor() {}

  static async open(packagePath: string, password?: string): Promise<DevshiftPackage> {
    const pkg = new DevshiftPackage();
    pkg.zipPath = packagePath;
    if (isEncryptedPackage(packagePath)) {
      if (!password) {
        throw new Error("Package is encrypted; a password is required");
      }
      pkg.decryptedTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-decrypt-"));
      pkg.zipPath = path.join(pkg.decryptedTempDir, "decrypted.zip");
      await decryptFile(packagePath, pkg.zipPath, password);
    }
    // One fresh archive handle per pass keeps yauzl's lazy cursor simple.
    const zip = await openZip(pkg.zipPath);
    try {
      const metadata = await readPackageMetadata(zip);
      pkg.manifest = manifestSchema.parse(metadata.manifest);
      pkg.checksums = checksumsSchema.parse(metadata.checksums);
    } finally {
      closeZip(zip);
    }
    return pkg;
  }

  /** Archive-relative paths (`data/<appId>/…`) belonging to one application. */
  entryNamesFor(appId: string): string[] {
    const prefix = `data/${appId}/`;
    return Object.keys(this.checksums.files).filter((name) => name.startsWith(prefix));
  }

  /** Recompute checksums of files extracted to `destDir`; returns failures. */
  async verifyExtracted(destDir: string): Promise<string[]> {
    const failures: string[] = [];
    for (const [name, expected] of Object.entries(this.checksums.files)) {
      const target = safeJoin(destDir, name);
      if (!fs.existsSync(target)) {
        failures.push(`${name}: missing`);
        continue;
      }
      const actual = await sha256File(target);
      if (actual !== expected) failures.push(`${name}: checksum mismatch`);
    }
    return failures;
  }

  /**
   * Extract the entire package (manifest, checksums, data/) to `destDir`
   * with zip-slip protection. Call {@link verifyExtracted} afterwards or
   * before placing files into a live home.
   */
  async extractAll(destDir: string): Promise<void> {
    fs.mkdirSync(destDir, { recursive: true });
    const zip = await openZip(this.zipPath);
    try {
      await new Promise<void>((resolve, reject) => {
        const onEntry = (entry: yauzl.Entry): void => {
          try {
            const fileName = entry.fileName;
            if (/\/$/.test(fileName)) {
              fs.mkdirSync(safeJoin(destDir, fileName), { recursive: true });
              zip.readEntry();
              return;
            }
            const target = safeJoin(destDir, fileName);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            zip.openReadStream(entry, (err, stream) => {
              if (err || !stream) {
                cleanup();
                reject(err ?? new Error(`Cannot read entry ${fileName}`));
                return;
              }
              const out = fs.createWriteStream(target);
              stream.pipe(out);
              out.on("close", () => zip.readEntry());
              out.on("error", (e) => {
                cleanup();
                reject(e);
              });
            });
          } catch (e) {
            cleanup();
            reject(e as Error);
          }
        };
        const onEnd = (): void => {
          cleanup();
          resolve();
        };
        const onError = (e: Error): void => {
          cleanup();
          reject(e);
        };
        const cleanup = (): void => {
          zip.off("entry", onEntry);
          zip.off("end", onEnd);
          zip.off("error", onError);
        };
        zip.on("entry", onEntry);
        zip.on("end", onEnd);
        zip.on("error", onError);
        zip.readEntry();
      });
    } finally {
      closeZip(zip);
    }
  }

  async close(): Promise<void> {
    if (this.decryptedTempDir) {
      fs.rmSync(this.decryptedTempDir, { recursive: true, force: true });
    }
  }
}
