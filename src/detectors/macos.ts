import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec } from "../utils/exec.ts";
import { runSudo } from "../utils/sudo.ts";
import { assertSafePackageNames } from "../utils/validate.ts";
import { accessSync, constants } from "node:fs";

const SOFTWAREUPDATE = "/usr/sbin/softwareupdate";

let noSudoGlobal = false;

export function setNoSudo(value: boolean) {
  noSudoGlobal = value;
}

export const macos: PackageManager = {
  name: "macOS System",
  command: "softwareupdate",
  icon: "🍎",
  category: "system",

  async detect(): Promise<boolean> {
    try {
      accessSync(SOFTWAREUPDATE, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },

  async listOutdated(): Promise<OutdatedPackage[]> {
    // `--no-scan` lit le dernier contrôle fait par macOS (quotidien) : quelques dixièmes de seconde au lieu d'un scan réseau.
    // L'installation, elle, refait un scan complet.
    const result = await exec([SOFTWAREUPDATE, "--list", "--no-scan"], { timeout: 60_000 });
    const output = result.stdout + "\n" + result.stderr;
    const updates: OutdatedPackage[] = [];
    const labelRegex = /\*\s+Label:\s*(.+)/g;
    let match: RegExpExecArray | null;
    while ((match = labelRegex.exec(output)) !== null) {
      updates.push({ name: match[1]!.trim(), current: "pending", latest: "available" });
    }
    if (updates.length === 0) {
      const titleRegex = /-\s+(.+)/g;
      while ((match = titleRegex.exec(output)) !== null) {
        const name = match[1]!.trim();
        if (!name.includes("No new software available")) {
          updates.push({ name, current: "pending", latest: "available" });
        }
      }
    }
    return updates;
  },

  async listInstalled(): Promise<InstalledPackage[]> {
    // macOS system updates don't have an "installed list" concept
    return [];
  },

  async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter): Promise<UpdateResult> {
    assertSafePackageNames("softwareupdate", packages ?? []);
    if (noSudoGlobal) {
      return { manager: "macOS System", success: false, updated: 0, output: "", error: "Skipped: macOS updates need sudo and --no-sudo is set" };
    }
    if (dryRun) return { manager: "macOS System", success: true, updated: packages?.length ?? 0, output: "dry run" };
    const cmd = packages && packages.length > 0
      ? [SOFTWAREUPDATE, "--install", ...packages]
      : [SOFTWAREUPDATE, "--install", "--all"];
    onProgress?.(`Downloading and installing ${packages?.length ?? "all"} macOS update(s)…`);
    const result = await runSudo(cmd, { onLine: onProgress });
    return { manager: "macOS System", success: result.exitCode === 0, updated: packages?.length ?? 0, output: result.stdout, error: result.exitCode !== 0 ? result.stderr : undefined };
  },

  async uninstall(): Promise<UpdateResult> {
    return { manager: "macOS System", success: false, updated: 0, output: "", error: "Cannot uninstall macOS system updates" };
  },
};
