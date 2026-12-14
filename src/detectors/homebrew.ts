import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled } from "../utils/exec.ts";
import { assertSafePackageNames, extractVersion } from "../utils/validate.ts";
import { isVersionNewer } from "../utils/version.ts";
import { githubLatest } from "./ai-agents/latest.ts";

// Les lectures ne doivent jamais déclencher un `brew update` implicite, lent et réseau.
const READ_ENV = { HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ENV_HINTS: "1" };
const LIST_TIMEOUT = 60_000;
const CASK = " (cask)";
/** Ligne qui représente Homebrew lui-même, mis à jour par `brew update`. */
export const BREW_SELF = "Homebrew (self)";

/** Homebrew suit ses tags GitHub : `brew update` passe au dernier. */
async function selfOutdated(): Promise<OutdatedPackage | null> {
  const [installed, latest] = await Promise.all([
    exec(["brew", "--version"], { env: READ_ENV, timeout: LIST_TIMEOUT }),
    githubLatest("Homebrew/brew"),
  ]);
  const current = installed.exitCode === 0 ? extractVersion(installed.stdout) : null;
  if (!current || !latest || !isVersionNewer(latest, current)) return null;
  return { name: BREW_SELF, current, latest, detail: "brew update" };
}

function splitCasks(packages: string[]): { casks: string[]; formulae: string[] } {
  return {
    casks: packages.filter((name) => name.endsWith(CASK)).map((name) => name.slice(0, -CASK.length)),
    formulae: packages.filter((name) => !name.endsWith(CASK)),
  };
}

export const homebrew: PackageManager = {
  name: "Homebrew",
  command: "brew",
  icon: "🍺",
  category: "packages",

  async detect(): Promise<boolean> {
    return isInstalled("brew");
  },

  async listOutdated(): Promise<OutdatedPackage[]> {
    const [result, self] = await Promise.all([
      exec(["brew", "outdated", "--json=v2"], { env: READ_ENV, timeout: LIST_TIMEOUT }),
      selfOutdated(),
    ]);
    const outdated: OutdatedPackage[] = self ? [self] : [];
    if (result.exitCode !== 0 || !result.stdout) return outdated;
    try {
      const data = JSON.parse(result.stdout);
      if (data.formulae) {
        for (const f of data.formulae) {
          outdated.push({ name: f.name, current: f.installed_versions[0], latest: f.current_version });
        }
      }
      if (data.casks) {
        for (const c of data.casks) {
          outdated.push({ name: c.name + " (cask)", current: c.installed_versions[0], latest: c.current_version });
        }
      }
      return outdated;
    } catch { return self ? [self] : []; }
  },

  async listInstalled(): Promise<InstalledPackage[]> {
    const [formulae, casks] = await Promise.all([
      exec(["brew", "list", "--formula", "--versions"], { env: READ_ENV, timeout: LIST_TIMEOUT }),
      exec(["brew", "list", "--cask", "--versions"], { env: READ_ENV, timeout: LIST_TIMEOUT }),
    ]);
    const parse = (stdout: string, suffix: string): InstalledPackage[] =>
      stdout.split("\n").filter((line) => line.trim()).map((line) => {
        const [name = "?", version = "?"] = line.trim().split(/\s+/);
        return {
          name: `${name}${suffix}`,
          version,
          method: suffix ? "brew cask" : "brew",
          detail: `brew uninstall ${suffix ? "--cask " : ""}${name}`,
        };
      });
    return [
      ...(formulae.exitCode === 0 ? parse(formulae.stdout, "") : []),
      ...(casks.exitCode === 0 ? parse(casks.stdout, CASK) : []),
    ];
  },

  async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter): Promise<UpdateResult> {
    if (dryRun) return { manager: "Homebrew", success: true, updated: packages?.length ?? 0, output: "dry run" };
    onProgress?.("Refreshing Homebrew metadata…");
    const updateResult = await exec(["brew", "update"], { onLine: onProgress });
    if (updateResult.exitCode !== 0) {
      return { manager: "Homebrew", success: false, updated: 0, output: updateResult.stdout, error: updateResult.stderr || "brew update failed" };
    }

    // `brew update` vient de mettre Homebrew lui-même à jour.
    const selfSelected = packages?.includes(BREW_SELF) ?? false;
    packages = packages?.filter((name) => name !== BREW_SELF);
    if (selfSelected && !packages?.length) {
      return { manager: "Homebrew", success: true, updated: 1, output: updateResult.stdout };
    }

    if (!packages || packages.length === 0) {
      onProgress?.("Downloading and installing Homebrew updates…");
      const result = await exec(["brew", "upgrade"], { onLine: onProgress });
      return { manager: "Homebrew", success: result.exitCode === 0, updated: 0, output: result.stdout, error: result.exitCode !== 0 ? result.stderr : undefined };
    }

    const { casks, formulae } = splitCasks(packages);
    assertSafePackageNames("brew", [...casks, ...formulae]);

    let success = true;
    let output = "";
    let error = "";

    if (formulae.length > 0) {
      onProgress?.(`Downloading and installing ${formulae.length} Homebrew formula(e)…`);
      const result = await exec(["brew", "upgrade", ...formulae], { onLine: onProgress });
      success = success && result.exitCode === 0;
      if (result.stdout) output += (output ? "\n" : "") + result.stdout;
      if (result.exitCode !== 0 && result.stderr) error += (error ? "\n" : "") + result.stderr;
    }

    if (casks.length > 0) {
      onProgress?.(`Downloading and installing ${casks.length} Homebrew cask(s)…`);
      const result = await exec(["brew", "upgrade", "--cask", ...casks], { onLine: onProgress });
      success = success && result.exitCode === 0;
      if (result.stdout) output += (output ? "\n" : "") + result.stdout;
      if (result.exitCode !== 0 && result.stderr) error += (error ? "\n" : "") + result.stderr;
    }

    return { manager: "Homebrew", success, updated: formulae.length + casks.length + (selfSelected ? 1 : 0), output, error: error || undefined };
  },

  async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter): Promise<UpdateResult> {
    packages = packages?.filter((name) => name !== BREW_SELF);
    if (!packages?.length) return { manager: "Homebrew", success: true, updated: 0, output: "Nothing to uninstall" };
    // Les casks portent le suffixe « (cask) » à l'affichage : `brew uninstall` doit recevoir le vrai nom, avec --cask.
    const { casks, formulae } = splitCasks(packages);
    assertSafePackageNames("brew", [...casks, ...formulae]);
    if (dryRun) return { manager: "Homebrew", success: true, updated: packages.length, output: "dry run" };
    const outputs: string[] = [];
    const errors: string[] = [];
    const failed: string[] = [];
    for (const [names, args] of [[formulae, ["--formula"]], [casks, ["--cask"]]] as const) {
      if (!names.length) continue;
      onProgress?.(`Removing ${names.length} Homebrew ${args[0] === "--cask" ? "cask" : "formula"}(s)…`);
      const result = await exec(["brew", "uninstall", ...args, ...names], { onLine: onProgress, env: { HOMEBREW_NO_ENV_HINTS: "1" } });
      if (result.stdout) outputs.push(result.stdout);
      if (result.exitCode !== 0) {
        errors.push(result.stderr || result.stdout || `exit code ${result.exitCode}`);
        failed.push(...names.map((name) => args[0] === "--cask" ? `${name}${CASK}` : name));
      }
    }
    return {
      manager: "Homebrew",
      success: errors.length === 0,
      updated: packages.length - failed.length,
      output: outputs.join("\n"),
      error: errors.length ? errors.join("\n") : undefined,
      failedPackages: failed,
    };
  },
};
