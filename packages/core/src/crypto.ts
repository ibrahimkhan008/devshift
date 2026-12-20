import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pipeline } from "node:stream/promises";

/**
 * Optional at-rest encryption for migration packages.
 *
 * Layout of an encrypted package:
 *   MAGIC ("DSF1") | u32le header-length | header JSON | ciphertext | 16-byte GCM tag
 *
 * The header carries the scrypt parameters, salt and IV; the GCM tag is
 * appended after the ciphertext. Passwords never touch disk and are not
 * stored in the package. Key derivation: scrypt (N=2^14, r=8, p=1), which
 * stays inside Node's default 32 MB maxmem.
 */

const MAGIC = Buffer.from("DSF1");
const VERSION = 1;
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const SCRYPT = { N: 2 ** 14, r: 8, p: 1 };

interface EncryptedHeader {
  v: number;
  kdf: "scrypt";
  scrypt: { N: number; r: number; p: number };
  salt: string;
  iv: string;
}

function deriveKey(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT);
}

function readHeader(fd: number): { header: EncryptedHeader; headerEnd: number } {
  const prefix = Buffer.alloc(4 + 4);
  fs.readSync(fd, prefix, 0, prefix.length, 0);
  if (!prefix.subarray(0, 4).equals(MAGIC)) {
    throw new Error("Not an encrypted DevShift package (bad magic)");
  }
  const headerLength = prefix.readUInt32LE(4);
  const headerBuf = Buffer.alloc(headerLength);
  fs.readSync(fd, headerBuf, 0, headerLength, 8);
  const header = JSON.parse(headerBuf.toString("utf8")) as EncryptedHeader;
  if (header.v !== VERSION || header.kdf !== "scrypt") {
    throw new Error(`Unsupported encryption header (v=${header.v}, kdf=${header.kdf})`);
  }
  return { header, headerEnd: 8 + headerLength };
}

export function isEncryptedPackage(filePath: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, "r");
    const magic = Buffer.alloc(4);
    const read = fs.readSync(fd, magic, 0, 4, 0);
    return read === 4 && magic.equals(MAGIC);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Encrypt `inPath` into `outPath` using a password-derived AES-256-GCM key. */
export async function encryptFile(inPath: string, outPath: string, password: string): Promise<void> {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = deriveKey(password, salt);
  const header: EncryptedHeader = {
    v: VERSION,
    kdf: "scrypt",
    scrypt: SCRYPT,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
  };
  const headerBuf = Buffer.concat([
    MAGIC,
    (() => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(Buffer.byteLength(JSON.stringify(header)), 0);
      return b;
    })(),
    Buffer.from(JSON.stringify(header), "utf8"),
  ]);

  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const output = fs.createWriteStream(outPath);
  output.write(headerBuf);
  await pipeline(fs.createReadStream(inPath), cipher, output);
  // pipeline() finalized the stream; the auth tag exists after final() —
  // append it to the file rather than writing through the finished stream.
  fs.appendFileSync(outPath, cipher.getAuthTag());
}

/** Decrypt a package produced by {@link encryptFile}. Fails on a wrong password. */
export async function decryptFile(inPath: string, outPath: string, password: string): Promise<void> {
  const fd = fs.openSync(inPath, "r");
  let header: EncryptedHeader;
  let headerEnd: number;
  let size: number;
  try {
    ({ header, headerEnd } = readHeader(fd));
    size = fs.fstatSync(fd).size;
  } finally {
    fs.closeSync(fd);
  }
  const cipherEnd = size - TAG_LENGTH;
  if (cipherEnd <= headerEnd) throw new Error("Encrypted package is truncated");

  const tag = Buffer.alloc(TAG_LENGTH);
  const tagFd = fs.openSync(inPath, "r");
  try {
    fs.readSync(tagFd, tag, 0, TAG_LENGTH, cipherEnd);
  } finally {
    fs.closeSync(tagFd);
  }

  const key = deriveKey(password, Buffer.from(header.salt, "base64"));
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(header.iv, "base64"),
  );
  decipher.setAuthTag(tag);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await pipeline(
    fs.createReadStream(inPath, { start: headerEnd, end: cipherEnd - 1 }),
    decipher,
    fs.createWriteStream(outPath),
  );
}
