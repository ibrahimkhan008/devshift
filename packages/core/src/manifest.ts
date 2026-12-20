import { z } from "zod";

/**
 * The migration manifest is the contract between `export` and `import`.
 * Version 1 stores native formats untouched; databases are packaged as
 * consistent snapshots (see core/sqlite.ts), never text dumps.
 */

export const manifestItemSchema = z.object({
  relPath: z.string(),
  kind: z.enum(["file", "dir", "sqlite-db"]),
  classification: z.string(),
  sizeBytes: z.number(),
  fileCount: z.number().optional(),
  packaged: z.boolean(),
});

export const manifestApplicationSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** False = detect/inspect only; restore is not yet verified for this app. */
  verified: z.boolean(),
  rootRelPath: z.string(),
  includeSensitive: z.boolean(),
  items: z.array(manifestItemSchema),
  stats: z.record(z.string(), z.number()),
  dbSnapshots: z.array(z.object({ sourceRelPath: z.string(), method: z.string() })),
});

export const manifestSchema = z.object({
  formatVersion: z.literal(1),
  generator: z.object({ name: z.string(), version: z.string() }),
  createdAt: z.string(),
  source: z.object({
    platform: z.string(),
    home: z.string(),
    username: z.string(),
  }),
  applications: z.array(manifestApplicationSchema),
});

export type Manifest = z.infer<typeof manifestSchema>;

export type ManifestApplication = z.infer<typeof manifestApplicationSchema>;

export const checksumsSchema = z.object({
  algorithm: z.literal("sha256"),
  /** Archive-relative paths (`data/<appId>/…`), POSIX separators. */
  files: z.record(z.string(), z.string()),
});

export type Checksums = z.infer<typeof checksumsSchema>;

export const PACKAGE_FORMAT_VERSION = 1;
export const GENERATOR_NAME = "devshift";
export const GENERATOR_VERSION = "0.1.0";
