import { describe, expect, it } from "vitest";
import { MultiSelectModel } from "@devshift/core";

function demoItems() {
  return [
    { id: "zcode", label: "ZCode" },
    { id: "opencode", label: "OpenCode" },
    { id: "codex", label: "OpenAI Codex CLI" },
    { id: "claude-code", label: "Claude Code" },
  ];
}

describe("MultiSelectModel", () => {
  it("toggles the item under the cursor with space", () => {
    const model = new MultiSelectModel(demoItems());
    expect(model.selectedIds).toEqual([]);
    model.handleKey("space");
    expect(model.selectedIds).toEqual(["zcode"]);
    model.handleKey("down");
    model.handleKey("space");
    expect(model.selectedIds).toEqual(["zcode", "opencode"]);
    model.handleKey("space"); // toggle off
    expect(model.selectedIds).toEqual(["zcode"]);
  });

  it("ctrl+a selects the whole registry, not just filtered rows", () => {
    const model = new MultiSelectModel(demoItems());
    for (const ch of "zcode") model.handleKey(ch); // only ZCode matches
    expect(model.visibleItems.map((i) => i.id)).toEqual(["zcode"]);
    model.handleKey("a", { ctrl: true });
    // All four — including the three the filter hides.
    expect(model.selectedIds).toEqual(["zcode", "opencode", "codex", "claude-code"]);
  });

  it("ctrl+d deselects everything", () => {
    const model = new MultiSelectModel(demoItems());
    model.handleKey("a", { ctrl: true });
    expect(model.selectedIds.length).toBe(4);
    model.handleKey("d", { ctrl: true });
    expect(model.selectedIds).toEqual([]);
  });

  it("filtering never loses existing selections", () => {
    const model = new MultiSelectModel(demoItems());
    model.handleKey("space"); // select zcode
    model.handleKey("c"); // filter → codex, claude-code
    expect(model.isSelected("zcode")).toBe(true);
    model.handleKey("backspace");
    expect(model.selectedIds).toEqual(["zcode"]);
  });

  it("search matches id or label and clamps the cursor", () => {
    const model = new MultiSelectModel(demoItems());
    model.handleKey("down");
    model.handleKey("down"); // cursor at index 2
    for (const ch of "kimi") model.handleKey(ch); // no match at all
    expect(model.visibleItems).toEqual([]);
    expect(model.cursor).toBe(0); // clamped into the (empty) visible window
    for (let i = 0; i < 4; i++) model.handleKey("backspace");
    for (const ch of "codex") model.handleKey(ch); // only Codex matches
    expect(model.visibleItems.map((i) => i.id)).toEqual(["codex"]);
    expect(model.cursor).toBe(0);
  });

  it("confirms with enter and cancels with escape or ctrl+c", () => {
    const confirmModel = new MultiSelectModel(demoItems());
    confirmModel.handleKey("space");
    expect(confirmModel.handleKey("return")).toBe("confirm");
    expect(confirmModel.handleKey("enter")).toBe("confirm");

    const cancelModel = new MultiSelectModel(demoItems());
    expect(cancelModel.handleKey("escape")).toBe("cancel");

    const ctrlCModel = new MultiSelectModel(demoItems());
    expect(ctrlCModel.handleKey("c", { ctrl: true })).toBe("cancel");
  });

  it("scrolls a long list inside the page window", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: `tool-${i}`, label: `Tool ${i}` }));
    const model = new MultiSelectModel(items, { pageSize: 10 });
    for (let i = 0; i < 14; i++) model.handleKey("down");
    expect(model.cursor).toBe(14);
    const visible = model.visibleItems;
    const offset = model.scrollOffset(visible);
    expect(offset).toBe(5); // cursor row (14) is the last visible row
    expect(visible[offset].id).toBe("tool-5");
  });

  it("supports preselection", () => {
    const model = new MultiSelectModel(demoItems(), { preselected: ["codex"] });
    expect(model.selectedIds).toEqual(["codex"]);
  });
});
