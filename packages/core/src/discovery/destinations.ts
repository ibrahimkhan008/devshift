import fs from "node:fs";

import { ToolDefinition } from "../registry/schema.js";
import { resolveToolPaths } from "../registry/paths.js";
import { getTool } from "../registry/index.js";

export interface DestinationPlan {
  toolId: string;
  name: string;
  /** Standard directories this tool owns (config + conversations roots). */
  standardPaths: string[];
  existing: string[];
  missing: string[];
}

/**
 * Resolve the standard destination directories for a registered tool on the
 * current platform. Works whether or not the application is installed — the
 * registry *is* the knowledge of where its data belongs.
 */
export function resolveDestinations(toolId: string, home: string): DestinationPlan | null {
  const tool = getTool(toolId);
  if (!tool) return null;
  return planFor(tool, home);
}

function planFor(tool: ToolDefinition, home: string): DestinationPlan {
  const resolved = resolveToolPaths(tool, home);
  const standardPaths = [
    ...new Set(
      resolved
        .filter((p) => p.kind === "config" || p.kind === "conversations")
        .map((p) => p.path),
    ),
  ];
  const existing = standardPaths.filter((p) => fs.existsSync(p));
  const missing = standardPaths.filter((p) => !fs.existsSync(p));
  return { toolId: tool.id, name: tool.name, standardPaths, existing, missing };
}

export interface PreparedDestination {
  toolId: string;
  created: string[];
}

/**
 * Create missing standard destination directories for tools the user
 * explicitly selected for restoration. This is *provisioning*, not
 * installation: the result must be reported as "destination prepared",
 * never as "application installed". Only called after the user selected
 * the tool and confirmed the restore.
 */
export function prepareDestinations(toolIds: string[], home: string): PreparedDestination[] {
  const prepared: PreparedDestination[] = [];
  for (const id of toolIds) {
    const tool = getTool(id);
    if (!tool) continue;
    const plan = planFor(tool, home);
    const created: string[] = [];
    for (const dir of plan.missing) {
      fs.mkdirSync(dir, { recursive: true });
      created.push(dir);
    }
    if (created.length > 0) prepared.push({ toolId: id, created });
  }
  return prepared;
}
