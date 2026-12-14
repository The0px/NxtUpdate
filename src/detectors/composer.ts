import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled, type ExecOptions } from "../utils/exec.ts";
import { accessSync, constants, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { assertSafePackageNames, extractVersion, isSafeVersion } from "../utils/validate.ts";
import { isVersionNewer } from "../utils/version.ts";
import { fetchText } from "./ai-agents/latest.ts";

type CommandResult = { stdout: string; stderr: string; exitCode: number };
type Execute = (command: string[], options?: ExecOptions) => Promise<CommandResult>;

interface ComposerDependencies {
  execute?: Execute;
  hasComposer?: () => boolean;
  /** Chemin réel de `composer`, pour savoir s'il peut se mettre à jour lui-même. */
  composerPath?: () => string | null;
  /** Dernière version stable publiée. */
  latestComposer?: () => Promise<string | null>;
}

/** Ligne qui représente Composer lui-même, mis à jour par `composer self-update`. */
export const COMPOSER_SELF = "Composer (self)";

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

function realComposerPath(): string | null {
  const path = Bun.which("composer");
  if (!path) return null;
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

async function composerLatest(): Promise<string | null> {
  const text = await fetchText("https://getcomposer.org/versions");
  try {
    const version = (JSON.parse(text ?? "") as { stable?: { version?: unknown }[] }).stable?.[0]?.version;
    return typeof version === "string" && isSafeVersion(version) ? version : null;
  } catch {
    return null;
  }
}

/** Un Composer de Homebrew est mis à jour par Homebrew ; un phar dans un dossier système demanderait sudo. */
export function canSelfUpdate(realPath: string | null): boolean {
  if (!realPath || /\/(?:Cellar|Caskroom)\//.test(realPath)) return false;
  try {
    accessSync(realPath, constants.W_OK);
    accessSync(dirname(realPath), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function result(success: boolean, updated: number, output: string, error?: string): UpdateResult {
  return { manager: NAME, success, updated, output, error };
}

export function createComposerManager({
  execute = exec,
  hasComposer = () => isInstalled("composer"),
  composerPath = realComposerPath,
  latestComposer = composerLatest,
}: ComposerDependencies = {}): PackageManager {
  const run = (args: string[], options?: ExecOptions) => execute(["composer", "global", ...args, "--no-interaction", "--no-ansi"], { env: ENV, ...options });

  const selfOutdated = async (): Promise<OutdatedPackage | null> => {
    if (!canSelfUpdate(composerPath())) return null;
    const [installed, latest] = await Promise.all([
      execute(["composer", "--version", "--no-ansi"], { env: ENV, timeout: LIST_TIMEOUT }),
      latestComposer(),
    ]);
    const current = installed.exitCode === 0 ? extractVersion(installed.stdout) : null;
    if (!current || !latest || !isVersionNewer(latest, current)) return null;
    return { name: COMPOSER_SELF, current, latest, detail: "composer self-update" };
  };

  const manager: PackageManager = {
    name: NAME,
    command: "composer",
    icon: "🎼",
    category: "packages",

    async detect() {
      return hasComposer();
    },

    async listOutdated(): Promise<OutdatedPackage[]> {
      const [list, self] = await Promise.all([run(["outdated", "--direct", "--format=json"], { timeout: LIST_TIMEOUT }), selfOutdated()]);
      const selfRow = self ? [self] : [];
      if (list.exitCode !== 0) return selfRow;
      return [...selfRow, ...parseComposerJson(list.stdout).flatMap((pkg) =>
        typeof pkg.name === "string" && typeof pkg.version === "string" && typeof pkg.latest === "string"
          && pkg["latest-status"] !== "up-to-date" && pkg.version !== pkg.latest
          ? [{ name: pkg.name, current: pkg.version.replace(/^v/, ""), latest: pkg.latest.replace(/^v/, ""), method: "composer" }]
          : []
      )];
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
      const selected = packages?.length ? packages : (await manager.listOutdated()).map((pkg) => pkg.name);
      const self = selected.includes(COMPOSER_SELF);
      const names = selected.filter((name) => name !== COMPOSER_SELF);
      if (!self && !names.length) return result(true, 0, "Nothing to update");
      assertSafePackageNames("composer", names);
      if (dryRun) return result(true, selected.length, "dry run");

      const outputs: string[] = [];
      const errors: string[] = [];
      if (self) {
        onProgress?.("Updating Composer…");
        const update = await execute(["composer", "self-update", "--no-interaction", "--no-ansi"], { env: ENV, onLine: onProgress });
        outputs.push(update.stdout);
        if (update.exitCode !== 0) errors.push(update.stderr || update.stdout || `composer self-update: exit code ${update.exitCode}`);
      }
      if (names.length) {
        onProgress?.(`Updating ${names.length} Composer package(s)…`);
        // `require` sans contrainte passe à la dernière version stable, y compris une version majeure.
        const update = await run(["require", "--with-all-dependencies", ...names], { onLine: onProgress });
        outputs.push(update.stdout);
        if (update.exitCode !== 0) errors.push(update.stderr || update.stdout || `exit code ${update.exitCode}`);
      }
      return result(!errors.length, selected.length, outputs.filter(Boolean).join("\n"), errors.length ? errors.join("\n") : undefined);
    },

    async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      packages = packages?.filter((name) => name !== COMPOSER_SELF);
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
