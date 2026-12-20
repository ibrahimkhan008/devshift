import process from "node:process";
import readline from "node:readline";

import pc from "picocolors";

import { MultiSelectModel, SelectItem } from "@devshift/core";

/**
 * Interactive terminal multi-select — the same interaction model as modern
 * skill installers: live search, ↑↓ to move, space to toggle, ctrl+a to
 * select everything, ctrl+d to clear, enter to confirm, esc to cancel.
 * Selected rows render a green filled circle, unselected a hollow one.
 *
 * Pure rendering only — selection semantics live in the core
 * {@link MultiSelectModel} where they can be tested headlessly.
 */

const HINT = pc.dim(
  "↑↓ move · space select · ctrl+a select all · ctrl+d select none · type to search · enter confirm · esc cancel",
);

interface KeypressKey {
  name?: string;
  ctrl?: boolean;
  sequence?: string;
}

export class NonInteractiveError extends Error {
  constructor() {
    super(
      "interactive selection needs a TTY. Re-run in a terminal or pass an explicit selection, e.g. --apps <id,id2>",
    );
    this.name = "NonInteractiveError";
  }
}

export async function multiSelect(
  title: string,
  items: SelectItem[],
  options: { pageSize?: number; preselected?: string[] } = {},
): Promise<string[] | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new NonInteractiveError();

  const model = new MultiSelectModel(items, {
    ...(options.pageSize ? { pageSize: options.pageSize } : {}),
    ...(options.preselected ? { preselected: options.preselected } : {}),
  });

  return new Promise<string[] | null>((resolve) => {
    const stdout = process.stdout;
    const stdin = process.stdin;

    readline.emitKeypressEvents(stdin);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let renderedLines = 0;
    let finished = false;

    const finish = (result: string[] | null): void => {
      if (finished) return;
      finished = true;
      stdin.setRawMode(wasRaw ?? false);
      stdin.pause();
      stdin.removeListener("keypress", onKeypress);
      resolve(result);
    };

    const render = (): void => {
      if (renderedLines > 0) {
        // Move back to the top of the previous frame and clear downward.
        stdout.write(`\x1b[${renderedLines}A\x1b[J`);
      }

      const visible = model.visibleItems;
      const lines: string[] = [];
      lines.push(pc.bold(`── ${title} ${"─".repeat(Math.max(0, 56 - title.length))}`));
      lines.push(`${pc.cyan("Search:")} ${model.query}\u2588`);
      lines.push(HINT);

      if (visible.length === 0) {
        lines.push(pc.dim("  (no matches)"));
      } else {
        const pageSize = Math.min(model.pageSize, Math.max(visible.length, 1));
        const offset = model.scrollOffset(visible);
        const end = Math.min(offset + pageSize, visible.length);
        if (offset > 0) lines.push(pc.dim(`  ↑ ${offset} more`));
        for (let i = offset; i < end; i++) {
          const item = visible[i];
          if (!item) continue;
          const isCursor = i === model.cursor;
          const circle = model.isSelected(item.id) ? pc.green("●") : pc.white("○");
          const label = isCursor ? pc.underline(item.label) : item.label;
          const hint = item.hint ? pc.dim(` (${item.hint})`) : "";
          const prefix = isCursor ? pc.cyan("❯ ") : "  ";
          lines.push(`${prefix}${circle} ${label}${hint}`);
        }
        if (end < visible.length) lines.push(pc.dim(`  ↓ ${visible.length - end} more`));
      }

      const count = model.selectedIds.length;
      lines.push("");
      lines.push(pc.dim(`Selected: ${count} · enter to continue · esc to cancel`));

      stdout.write(lines.join("\n") + "\n");
      renderedLines = lines.length + 1; // account for the trailing newline
    };

    const onKeypress = (_: string, key: KeypressKey): void => {
      if (!key) return;
      const name = key.name ?? "";
      const result = model.handleKey(name, { ...(key.ctrl ? { ctrl: true } : {}) });
      if (result === "confirm") {
        stdout.write("\n");
        finish(model.selectedIds);
      } else if (result === "cancel") {
        stdout.write(pc.dim("\nCancelled.\n"));
        finish(null);
      } else if (result === "handled") {
        render();
      }
    };

    stdin.on("keypress", onKeypress);
    render();
  });
}
