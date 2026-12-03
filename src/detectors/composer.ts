import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled, type ExecOptions } from "../utils/exec.ts";
import { assertSafePackageNames } from "../utils/validate.ts";

type CommandResult = { stdout: string; stderr: string; exitCode: number };
type Execute = (command: string[], options?: ExecOptions) => Promise<CommandResult>;

interface ComposerDependencies {
  execute?: Execute;
  hasComposer?: () => boolean;
}

const NAME = "Composer (global)";
const LIST_TIMEOUT = 60_000;
// Sans terminal, Composer ne doit jamais attendre une réponse ni ajouter de couleurs.
const ENV = { COMPOSER_NO_INTERACTION: "1", COMPOSER_NO_AUDIT: "1" };

interface ComposerEntry {
  name?: unknown;
  version?: unknown;
  latest?: unknown;
  "latest-status"?: unknown;
}

/** Lit la sortie JSON de `composer global show|outdated --format=json`, précédée parfois de lignes d'information. */
export function parseComposerJson(stdout: string): ComposerEntry[] {
  const start = stdout.indexOf("{");
  if (start < 0) return [];
  try {
    const data = JSON.parse(stdout.slice(start)) as { installed?: ComposerEntry[] };
    return Array.isArray(data.installed) ? data.installed : [];
  } catch {
    return [];
  }
}

function result(success: boolean, updated: number, output: string, error?: string): UpdateResult {
  return { manager: NAME, success, updated, output, error };
}

export function createComposerManager({ execute = exec, hasComposer = () => isInstalled("composer") }: ComposerDependencies = {}): PackageManager {
  const run = (args: string[], options?: ExecOptions) => execute(["composer", "global", ...args, "--no-interaction", "--no-ansi"], { env: ENV, ...options });

  const manager: PackageManager = {
    name: NAME,
    command: "composer",
    icon: "🎼",
    category: "packages",

    async detect() {
      return hasComposer();
    },

    async listOutdated(): Promise<OutdatedPackage[]> {
      const list = await run(["outdated", "--direct", "--format=json"], { timeout: LIST_TIMEOUT });
      if (list.exitCode !== 0) return [];
      return parseComposerJson(list.stdout).flatMap((pkg) =>
        typeof pkg.name === "string" && typeof pkg.version === "string" && typeof pkg.latest === "string"
          && pkg["latest-status"] !== "up-to-date" && pkg.version !== pkg.latest
          ? [{ name: pkg.name, current: pkg.version.replace(/^v/, ""), latest: pkg.latest.replace(/^v/, ""), method: "composer" }]
          : []
      );
    },

    async listInstalled(): Promise<InstalledPackage[]> {
      const list = await run(["show", "--direct", "--format=json"], { timeout: LIST_TIMEOUT });
      if (list.exitCode !== 0) return [];
      return parseComposerJson(list.stdout).flatMap((pkg) =>
        typeof pkg.name === "string"
          ? [{ name: pkg.name, version: typeof pkg.version === "string" ? pkg.version.replace(/^v/, "") : "?", detail: `composer global remove ${pkg.name}` }]
          : []
      );
    },

    async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      const names = packages?.length ? packages : (await manager.listOutdated()).map((pkg) => pkg.name);
      if (!names.length) return result(true, 0, "Nothing to update");
      assertSafePackageNames("composer", names);
      if (dryRun) return result(true, names.length, "dry run");
      onProgress?.(`Updating ${names.length} Composer package(s)…`);
      // `require` sans contrainte passe à la dernière version stable, y compris une version majeure.
      const update = await run(["require", "--with-all-dependencies", ...names], { onLine: onProgress });
      return result(update.exitCode === 0, names.length, update.stdout, update.exitCode !== 0 ? update.stderr || update.stdout : undefined);
    },

    async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      if (!packages?.length) return result(true, 0, "Nothing to uninstall");
      assertSafePackageNames("composer", packages);
      if (dryRun) return result(true, packages.length, "dry run");
      onProgress?.(`Removing ${packages.length} Composer package(s)…`);
      const removal = await run(["remove", ...packages], { onLine: onProgress });
      return result(removal.exitCode === 0, packages.length, removal.stdout, removal.exitCode !== 0 ? removal.stderr || removal.stdout : undefined);
    },
  };
  return manager;
}

export const composer = createComposerManager();
