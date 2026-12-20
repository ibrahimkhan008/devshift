/**
 * Pure state machine behind the interactive multi-select UI.
 *
 * Kept free of any terminal I/O so its semantics are unit-testable:
 *  - ↑/↓ move the cursor through the *visible* (filtered) items
 *  - space toggles the item under the cursor
 *  - ctrl+a selects ALL items — the whole registry, not just the
 *    currently filtered subset (a filter must never make select-all lossy)
 *  - ctrl+d deselects everything
 *  - typing filters the list without ever losing existing selections
 *  - enter confirms, esc cancels
 */

export interface SelectItem {
  id: string;
  label: string;
  hint?: string;
}

export interface MultiSelectOptions {
  /** Rows shown at once (viewport height). */
  pageSize?: number;
  /** Item ids selected before the prompt opens. */
  preselected?: string[];
}

export type KeyResult = "confirm" | "cancel" | "handled" | "ignored";

export class MultiSelectModel {
  readonly items: SelectItem[];
  readonly pageSize: number;
  private selected: Set<string>;
  private queryValue = "";
  private cursorValue = 0;

  constructor(items: SelectItem[], options: MultiSelectOptions = {}) {
    if (items.length === 0) throw new Error("multi-select needs at least one item");
    this.items = items;
    this.pageSize = options.pageSize ?? 12;
    this.selected = new Set(options.preselected ?? []);
    this.clampCursor();
  }

  get query(): string {
    return this.queryValue;
  }

  get cursor(): number {
    return this.cursorValue;
  }

  get selectedIds(): string[] {
    return this.items.filter((i) => this.selected.has(i.id)).map((i) => i.id);
  }

  isSelected(id: string): boolean {
    return this.selected.has(id);
  }

  /** Items matching the current search query, in registry order. */
  get visibleItems(): SelectItem[] {
    const q = this.queryValue.trim().toLowerCase();
    if (!q) return this.items;
    return this.items.filter(
      (i) => i.label.toLowerCase().includes(q) || i.id.toLowerCase().includes(q),
    );
  }

  /** First visible row currently on screen (scroll offset). */
  scrollOffset(visible: SelectItem[] = this.visibleItems): number {
    const max = Math.max(0, visible.length - this.pageSize);
    let offset = 0;
    const cursorItem = visible[this.cursorValue];
    if (!cursorItem) return Math.min(offset, max);
    // Simple windowed scroll: keep the cursor row inside [offset, offset+pageSize).
    const absoluteIndex = visible.indexOf(cursorItem);
    offset = Math.max(0, Math.min(absoluteIndex - this.pageSize + 1, absoluteIndex, max));
    return offset;
  }

  /**
   * Feed a readline keypress through the model.
   * `name` follows Node's readline key names ("up", "down", "space",
   * "return", "escape", "backspace", single characters, …).
   */
  handleKey(name: string, key: { ctrl?: boolean } = {}): KeyResult {
    if (key.ctrl && (name === "c" || name === "d")) {
      if (name === "c") return "cancel";
      this.selected.clear();
      return "handled";
    }
    switch (name) {
      case "up":
        this.cursorValue = Math.max(0, this.cursorValue - 1);
        return "handled";
      case "down":
        this.cursorValue = Math.min(this.visibleItems.length - 1, this.cursorValue + 1);
        return "handled";
      case "space": {
        const item = this.visibleItems[this.cursorValue];
        if (item) {
          if (this.selected.has(item.id)) this.selected.delete(item.id);
          else this.selected.add(item.id);
        }
        return "handled";
      }
      case "a":
        if (key.ctrl) {
          // Select everything in the registry — never just the filtered view.
          for (const item of this.items) this.selected.add(item.id);
          return "handled";
        }
        break;
      case "return":
      case "enter":
        return "confirm";
      case "escape":
        return "cancel";
      case "backspace":
        this.queryValue = this.queryValue.slice(0, -1);
        this.clampCursor();
        return "handled";
      default:
        break;
    }
    if (!key.ctrl && name.length === 1 && name >= " " && name <= "~") {
      this.queryValue += name;
      this.clampCursor();
      return "handled";
    }
    return "ignored";
  }

  /** Keep the cursor pointing at a real row after every state change. */
  clampCursor(): void {
    const visible = this.visibleItems.length;
    this.cursorValue = Math.max(0, Math.min(this.cursorValue, visible - 1));
  }
}
