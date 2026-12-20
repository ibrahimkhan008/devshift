import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  DevshiftPackage,
  GENERATOR_NAME,
  GENERATOR_VERSION,
  Manifest,
  decryptFile,
  encryptFile,
  isEncryptedPackage,
  writePackage,
} from "@devshift/core";

function makeManifest(): Manifest {
  return {
    formatVersion: 1,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    createdAt: new Date().toISOString(),
    source: { platform: "test", home: "/tmp/h1", username: "tester" },
    applications: [],
  };
}

function makeStaging(): string {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-stage-"));
  fs.mkdirSync(path.join(staging, "data", "demo", "nested"), { recursive: true });
  fs.writeFileSync(path.join(staging, "data", "demo", "a.txt"), "alpha");
  fs.writeFileSync(path.join(staging, "data", "demo", "nested", "b.txt"), "beta");
  return staging;
}

/** Hand-build a minimal stored (uncompressed) zip — yazl refuses unsafe names, so the reader test needs raw bytes. */
function makeStoredZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // method: stored
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0); // central directory signature
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8); // flags
    central.writeUInt16LE(0, 10); // method
    central.writeUInt16LE(0, 12); // mod time
    central.writeUInt16LE(0, 14); // mod date
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42); // relative offset of local header
    nameBuf.copy(central, 46);

    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(entries.length, 8); // entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralBuf.length, 12); // central directory size
  eocd.writeUInt32LE(offset, 16); // central directory offset
  return Buffer.concat([...locals, centralBuf, eocd]);
}

describe("writePackage + DevshiftPackage", () => {
  it("round-trips a package: open, verify checksums, extract", async () => {
    const staging = makeStaging();
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-out-"));
    const outPath = path.join(outDir, "pkg.zip");
    await writePackage({ stagingDir: staging, manifest: makeManifest(), outPath });

    expect(isEncryptedPackage(outPath)).toBe(false);
    const pkg = await DevshiftPackage.open(outPath);
    expect(pkg.manifest.formatVersion).toBe(1);
    expect(Object.keys(pkg.checksums.files).length).toBeGreaterThanOrEqual(3);

    const extractDir = path.join(outDir, "extracted");
    await pkg.extractAll(extractDir);
    const failures = await pkg.verifyExtracted(extractDir);
    expect(failures).toEqual([]);
    expect(fs.readFileSync(path.join(extractDir, "data", "demo", "nested", "b.txt"), "utf8")).toBe(
      "beta",
    );
    await pkg.close();
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("detects tampered files via checksums", async () => {
    const staging = makeStaging();
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-tamper-"));
    const outPath = path.join(outDir, "pkg.zip");
    await writePackage({ stagingDir: staging, manifest: makeManifest(), outPath });

    const extractDir = path.join(outDir, "extracted");
    const pkg = await DevshiftPackage.open(outPath);
    await pkg.extractAll(extractDir);
    fs.writeFileSync(path.join(extractDir, "data", "demo", "a.txt"), "TAMPERED");
    const failures = await pkg.verifyExtracted(extractDir);
    expect(failures.some((f) => f.includes("a.txt"))).toBe(true);
    await pkg.close();
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("rejects archive entries that escape the destination (zip-slip)", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-zipslip-"));
    // yazl (the writer) refuses "../" names — the reader must defend anyway,
    // so craft the malicious archive by hand as a stored (uncompressed) zip.
    // The evil entry is archived LAST so `open` (which reads only metadata)
    // succeeds and extraction is what hits the guard.
    const manifest = makeManifest();
    const evilZip = path.join(outDir, "evil.zip");
    fs.writeFileSync(
      evilZip,
      makeStoredZip([
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) },
        {
          name: "checksums.json",
          data: Buffer.from(JSON.stringify({ algorithm: "sha256", files: {} })),
        },
        { name: "../evil.txt", data: Buffer.from("evil") },
      ]),
    );

    const pkg = await DevshiftPackage.open(evilZip);
    const extractDir = path.join(outDir, "extracted");
    // The escape attempt is rejected — by yauzl's own entry validation
    // ("invalid relative path") and/or our zip-slip guard, whichever sees
    // it first. Both layers refuse; that is the security property.
    await expect(pkg.extractAll(extractDir)).rejects.toThrow(
      /invalid relative path|escapes destination/i,
    );
    await pkg.close();
    fs.rmSync(outDir, { recursive: true, force: true });
  });
});

describe("encryption", () => {
  it("round-trips and reports encryption", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-enc-"));
    const plain = path.join(dir, "plain.zip");
    const enc = path.join(dir, "enc.dsm.zip");
    const dec = path.join(dir, "dec.zip");
    fs.writeFileSync(plain, "devshift-package-payload");
    expect(isEncryptedPackage(plain)).toBe(false);

    await encryptFile(plain, enc, "hunter2");
    expect(isEncryptedPackage(enc)).toBe(true);

    await decryptFile(enc, dec, "hunter2");
    expect(fs.readFileSync(dec, "utf8")).toBe("devshift-package-payload");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("fails on a wrong password", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-enc-wrong-"));
    const plain = path.join(dir, "plain.zip");
    const enc = path.join(dir, "enc.dsm.zip");
    fs.writeFileSync(plain, "payload");
    await encryptFile(plain, enc, "correct");
    await expect(decryptFile(enc, path.join(dir, "out.zip"), "wrong")).rejects.toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
