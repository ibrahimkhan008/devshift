import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyTextRemap, parseRemapArgs } from "@devshift/core";

describe("parseRemapArgs", () => {
  it("parses OLD=NEW pairs", () => {
    expect(parseRemapArgs(["C:\\A=C:\\B", "/home/old=/home/new"])).toEqual([
      { from: "C:\\A", to: "C:\\B" },
      { from: "/home/old", to: "/home/new" },
    ]);
  });
  it("rejects malformed pairs", () => {
    expect(() => parseRemapArgs(["nodelimiter"])).toThrow(/--remap/);
    expect(() => parseRemapArgs(["=empty-left"])).toThrow(/--remap/);
  });
});

describe("applyTextRemap", () => {
  it("rewrites only text files with known extensions", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "devshift-remap-"));
    fs.mkdirSync(path.join(root, "sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "config.json"), JSON.stringify({ dir: "C:\\OLD\\proj" }));
    fs.writeFileSync(path.join(root, "history.jsonl"), '{"workspace":"C:\\\\OLD\\\\proj"}\n');
    fs.writeFileSync(path.join(root, "sub", "notes.md"), "worked at C:\\OLD\\proj");
    fs.writeFileSync(path.join(root, "binary.bin"), Buffer.from([0, 1, 2]));

    const changed = applyTextRemap(root, [{ from: "C:\\OLD", to: "C:\\NEW" }]);
    expect(changed).toBe(3);
    // JSON-embedded paths are stored escaped (C:\\NEW) — both forms rewrite.
    expect(fs.readFileSync(path.join(root, "config.json"), "utf8")).toContain("C:\\\\NEW");
    expect(fs.readFileSync(path.join(root, "history.jsonl"), "utf8")).toContain("C:\\\\NEW");
    expect(fs.readFileSync(path.join(root, "sub", "notes.md"), "utf8")).toContain("C:\\NEW");
    expect(fs.readFileSync(path.join(root, "binary.bin"))).toEqual(Buffer.from([0, 1, 2]));
    fs.rmSync(root, { recursive: true, force: true });
  });
});
