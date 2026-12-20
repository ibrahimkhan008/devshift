import os from "node:os";
import path from "node:path";

let homeOverride: string | null = null;

/**
 * Override the home directory used by every adapter. This is what makes
 * DevShift testable without a second computer: `--home <dir>` points the
 * entire engine at a simulated machine.
 */
export function setHomeOverride(home?: string): void {
  homeOverride = home ? path.resolve(home) : null;
}

export function getHome(): string {
  return homeOverride ?? os.homedir();
}

export function getSourceUsername(): string {
  if (homeOverride) return path.basename(homeOverride);
  try {
    return os.userInfo().username;
  } catch {
    return "unknown";
  }
}

/** Absolute path of an application's data root for the current home. */
export function appRoot(home: string, rootRelPath: string): string {
  return path.join(home, rootRelPath);
}
