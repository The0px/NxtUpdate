import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult } from "./types.ts";
import { exec } from "../utils/exec.ts";
import { assertSafePackageNames } from "../utils/validate.ts";
import { accessSync, constants } from "node:fs";

const SOFTWAREUPDATE = "/usr/sbin/softwareupdate";

/** Panneau Mise à jour de logiciels des Réglages Système. */
export const SOFTWARE_UPDATE_URL = "x-apple.systempreferences:com.apple.Software-Update-Settings.extension";
// Une mise à jour système peut redémarrer le Mac et demande le mot de passe : elle se fait depuis les Réglages, jamais d'ici.
export const SYSTEM_UPDATE_HINT = "Install it from System Settings > General > Software Update";

/** Lit `softwareupdate --list` : chaque mise à jour est listée mais jamais installable depuis NxtUpdate. */
export function parseSoftwareUpdates(output: string): OutdatedPackage[] {
  const notice = (name: string): OutdatedPackage => ({
    name,
    current: "installed",
    latest: "available",
    blocked: SYSTEM_UPDATE_HINT,
    detail: `open "${SOFTWARE_UPDATE_URL}"`,
    settingsUrl: SOFTWARE_UPDATE_URL,
  });
  const labels = [...output.matchAll(/\*\s+Label:\s*(.+)/g)].map((match) => match[1]!.trim());
  if (labels.length) return labels.map(notice);
  return [...output.matchAll(/-\s+(.+)/g)]
    .map((match) => match[1]!.trim())
    .filter((name) => !name.includes("No new software available"))
    .map(notice);
}

/** Seuls les panneaux des Réglages Système s'ouvrent : `open` lancerait n'importe quelle URL ou application. */
export async function openSettings(url: string): Promise<boolean> {
  if (!url.startsWith("x-apple.systempreferences:")) return false;
  assertSafePackageNames("softwareupdate", [url]);
  const result = await exec(["/usr/bin/open", url], { timeout: 10_000 });
  return result.exitCode === 0;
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
    const result = await exec([SOFTWAREUPDATE, "--list", "--no-scan"], { timeout: 60_000 });
    return parseSoftwareUpdates(`${result.stdout}\n${result.stderr}`);
  },

  async listInstalled(): Promise<InstalledPackage[]> {
    return [];
  },

  async update(): Promise<UpdateResult> {
    return { manager: "macOS System", success: false, updated: 0, output: "", error: SYSTEM_UPDATE_HINT };
  },

  async uninstall(): Promise<UpdateResult> {
    return { manager: "macOS System", success: false, updated: 0, output: "", error: "Cannot uninstall macOS system updates" };
  },
};
