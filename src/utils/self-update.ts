import { accessSync, constants, realpathSync } from "node:fs";
import { join } from "node:path";
import type { PackageManager, ProgressReporter, UpdateResult } from "../detectors/types.ts";
import { METHOD_LABEL, resolveInstallMethod, type InstallMethod } from "../detectors/ai-agents/install-method.ts";
import { exec } from "./exec.ts";
import type { UpdateInfo } from "./version.ts";

const PACKAGE = "nxtupdate";

export interface SelfUpdatePlan {
  /** Méthode affichée à l'utilisateur (bun, npm, brew…). */
  method: string;
  command: string[];
  env?: Record<string, string>;
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Fichier réellement lancé, symlinks résolus : c'est lui qui dit quel gestionnaire a installé NxtUpdate. */
function entryPath(): string | null {
  const entry = Bun.main || process.argv[1];
  // Un binaire compilé (`bun build --compile`) tourne depuis un système de fichiers virtuel.
  if (!entry || entry.startsWith("/$bunfs/") || entry.startsWith("B:/~BUN/")) return null;
  try {
    return realpathSync(entry);
  } catch {
    return null;
  }
}

/** Commande qui met NxtUpdate à jour avec le gestionnaire qui l'a installé, ou null s'il faut le faire à la main. */
export function selfUpdatePlan(realPath: string | null = entryPath()): SelfUpdatePlan | null {
  if (!realPath) return null;
  const method: InstallMethod = resolveInstallMethod(realPath);
  // Le nom doit être exactement le nôtre : un dossier de travail cloné ne se met pas à jour par un registre.
  if ("name" in method && method.name !== PACKAGE) return null;
  const spec = `${PACKAGE}@latest`;
  const label = METHOD_LABEL[method.kind];

  switch (method.kind) {
    case "bun": {
      const home = realPath.slice(0, realPath.lastIndexOf("/install/global/"));
      const bun = join(home, "bin", "bun");
      return { method: label, command: [executable(bun) ? bun : "bun", "add", "-g", spec], env: { BUN_INSTALL: home, BUN_INSTALL_GLOBAL_DIR: join(home, "install", "global") } };
    }
    case "npm": {
      const prefix = realPath.slice(0, realPath.lastIndexOf("/lib/node_modules/"));
      const npm = join(prefix, "bin", "npm");
      return executable(npm)
        ? { method: label, command: [npm, "install", "-g", spec] }
        : { method: label, command: ["npm", "install", "-g", "--prefix", prefix, spec] };
    }
    case "pnpm": return { method: label, command: ["pnpm", "add", "-g", spec] };
    case "yarn": return { method: label, command: ["yarn", "global", "add", spec] };
    case "volta": return { method: label, command: ["volta", "install", spec] };
    case "brew-formula": return { method: label, command: ["brew", "upgrade", PACKAGE] };
    default: return null;
  }
}

export function describeSelfUpdate(plan: SelfUpdatePlan): string {
  const [bin = "", ...args] = plan.command;
  return [bin.includes("/") ? bin.split("/").at(-1) : bin, ...args].join(" ");
}

export async function runSelfUpdate(plan: SelfUpdatePlan, onProgress?: ProgressReporter): Promise<UpdateResult> {
  onProgress?.(`Updating NxtUpdate with ${plan.method}…`);
  const result = await exec(plan.command, { env: plan.env, onLine: onProgress, timeout: 300_000 });
  return {
    manager: "NxtUpdate",
    success: result.exitCode === 0,
    updated: result.exitCode === 0 ? 1 : 0,
    output: result.stdout,
    error: result.exitCode !== 0 ? result.stderr || result.stdout || `exit code ${result.exitCode}` : undefined,
    failedPackages: result.exitCode === 0 ? [] : ["nxtupdate"],
  };
}

/** NxtUpdate présenté comme un gestionnaire d'une seule ligne, pour réutiliser l'écran de mise à jour du TUI. */
export function selfUpdateManager(info: UpdateInfo, plan: SelfUpdatePlan): PackageManager {
  const fail = async (): Promise<UpdateResult> => ({ manager: "NxtUpdate", success: false, updated: 0, output: "", error: "not supported" });
  return {
    name: "NxtUpdate",
    command: "nxtupdate",
    icon: "◇",
    category: "packages",
    detect: async () => true,
    listOutdated: async () => [{ name: PACKAGE, current: info.current, latest: info.latest, method: plan.method, detail: describeSelfUpdate(plan) }],
    listInstalled: async () => [],
    update: async (dryRun = false, _packages, onProgress) => dryRun
      ? { manager: "NxtUpdate", success: true, updated: 1, output: "dry run" }
      : runSelfUpdate(plan, onProgress),
    uninstall: fail,
  };
}
