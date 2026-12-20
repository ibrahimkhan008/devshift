/**
 * Bundle the CLI into a single self-contained file for npm publishing.
 * Workspace packages (@devshift/core, adapters) are inlined; Node builtins
 * (node:sqlite, node:fs, …) stay external. The published package therefore
 * has zero @devshift/* runtime dependencies.
 */
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outfile = path.join(root, "packages", "cli", "dist", "devshift.js");
mkdirSync(path.dirname(outfile), { recursive: true });

await build({
  entryPoints: [path.join(root, "packages", "cli", "src", "index.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // CJS deps (commander, yauzl) `require()` Node builtins; ESM output needs a
  // require bridge. The entry shebang is preserved above this banner.
  banner: {
    js: "import { createRequire as __devshiftCreateRequire } from 'node:module';\nconst require = __devshiftCreateRequire(import.meta.url);",
  },
  packages: "bundle",
  sourcemap: false,
  minify: false,
  legalComments: "inline",
  logLevel: "info",
});
