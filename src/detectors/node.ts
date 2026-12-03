import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled, type ExecOptions } from "../utils/exec.ts";
import { assertSafePackageNames, isSafePackageName } from "../utils/validate.ts";
import { npmLatest } from "./ai-agents/latest.ts";
import { isVersionNewer } from "../utils/version.ts";

export type NodePM = "npm" | "pnpm" | "yarn" | "bun";

type CommandResult = { stdout: string; stderr: string; exitCode: number };
type Execute = (command: string[], options?: ExecOptions) => Promise<CommandResult>;

export interface GlobalPackage {
  pm: NodePM;
  name: string;
  version: string;
}

interface NodeManagerDependencies {
  execute?: Execute;
  has?: (pm: NodePM) => boolean;
  bunInstall?: string;
  /** Dossier des paquets globaux de bun, réglable par BUN_INSTALL_GLOBAL_DIR. */
  bunGlobalDir?: string;
  latest?: (name: string) => Promise<string | null>;
}

const ORDER: NodePM[] = ["npm", "pnpm", "yarn", "bun"];
const LIST_TIMEOUT = 30_000;
const REGISTRY_CONCURRENCY = 12;

function readVersion(dir: string): string | null {
  try {
    const data = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: unknown };
    return typeof data.version === "string" ? data.version : null;
  } catch {
    return null;
  }
}

/** Paquets de premier niveau d'un node_modules global, sans les dossiers internes (`.bin`, `.pnpm`…). */
export function readModules(root: string, { skipLinks = false } = {}): { name: string; version: string }[] {
  const entries = (() => {
    try {
      return readdirSync(root);
    } catch {
      return [];
    }
  })();
  const names = entries.flatMap((entry) => {
    if (entry.startsWith(".")) return [];
    if (!entry.startsWith("@")) return [entry];
    try {
      return readdirSync(join(root, entry)).filter((child) => !child.startsWith(".")).map((child) => `${entry}/${child}`);
    } catch {
      return [];
    }
  });
  return names.flatMap((name) => {
    const dir = join(root, name);
    // `npm link` pose un lien vers un dossier de travail : ce n'est pas un paquet du registre.
    if (skipLinks && lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return [];
    const version = readVersion(dir);
    return version && isSafePackageName("npm", name) ? [{ name, version }] : [];
  });
}

/** Dépendances déclarées dans le package.json global (bun, yarn), avec la version réellement installée. */
function readManifest(dir: string): { name: string; version: string }[] {
  try {
    const data = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, unknown> };
    return Object.keys(data.dependencies ?? {}).flatMap((name) => {
      const version = isSafePackageName("npm", name) ? readVersion(join(dir, "node_modules", name)) : null;
      return version ? [{ name, version }] : [];
    });
  } catch {
    return [];
  }
}

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]!);
    }
  }));
  return results;
}

export function createNodeManager({
  execute = exec,
  has = (pm) => isInstalled(pm),
  bunInstall = process.env.BUN_INSTALL || join(homedir(), ".bun"),
  bunGlobalDir = process.env.BUN_INSTALL_GLOBAL_DIR || join(bunInstall, "install", "global"),
  latest = npmLatest,
}: NodeManagerDependencies = {}): PackageManager {
  const available = () => ORDER.filter(has);
  const bunEnv = { BUN_INSTALL: bunInstall, BUN_INSTALL_GLOBAL_DIR: bunGlobalDir };

  const firstLine = async (command: string[]) => {
    const result = await execute(command, { timeout: LIST_TIMEOUT });
    return result.exitCode === 0 ? result.stdout.trim().split("\n")[0]?.trim() ?? "" : "";
  };

  const readGlobals = async (pm: NodePM): Promise<GlobalPackage[]> => {
    const tag = (list: { name: string; version: string }[]) =>
      list.map((pkg) => ({ pm, ...pkg })).sort((a, b) => a.name.localeCompare(b.name));
    switch (pm) {
      case "npm": {
        const root = await firstLine(["npm", "root", "-g"]);
        return root ? tag(readModules(root, { skipLinks: true })) : [];
      }
      case "pnpm": {
        const root = await firstLine(["pnpm", "root", "-g"]);
        return root ? tag(readModules(root)) : [];
      }
      case "yarn": {
        const dir = await firstLine(["yarn", "global", "dir"]);
        return dir ? tag(readManifest(dir)) : [];
      }
      case "bun": return tag(readManifest(bunGlobalDir));
    }
  };

  let snapshot: Promise<GlobalPackage[]> | undefined;
  /** Lecture locale des dossiers globaux : rapide, et partagée entre la liste et l'action qui suit. */
  const globals = (fresh = false): Promise<GlobalPackage[]> => {
    if (fresh || !snapshot) snapshot = Promise.all(available().map(readGlobals)).then((lists) => lists.flat());
    return snapshot;
  };

  /** Un même paquet peut exister pour deux gestionnaires : on suffixe alors le nom affiché. */
  const label = (pkg: GlobalPackage, all: GlobalPackage[]) =>
    all.some((other) => other.name === pkg.name && other.pm !== pkg.pm) ? `${pkg.name} (${pkg.pm})` : pkg.name;

  const resolve = async (names: string[]): Promise<GlobalPackage[]> => {
    const all = await globals();
    const wanted = new Set(names);
    return all.filter((pkg) => wanted.has(label(pkg, all)));
  };

  const commandFor = (pm: NodePM, action: "update" | "uninstall", names: string[]): string[] => {
    const specs = action === "update" ? names.map((name) => `${name}@latest`) : names;
    switch (pm) {
      case "npm": return action === "update" ? ["npm", "install", "-g", ...specs] : ["npm", "uninstall", "-g", ...specs];
      case "pnpm": return action === "update" ? ["pnpm", "add", "-g", ...specs] : ["pnpm", "remove", "-g", ...specs];
      case "yarn": return action === "update" ? ["yarn", "global", "add", ...specs] : ["yarn", "global", "remove", ...specs];
      case "bun": return action === "update" ? ["bun", "add", "-g", ...specs] : ["bun", "remove", "-g", ...specs];
    }
  };

  const runGrouped = async (targets: GlobalPackage[], action: "update" | "uninstall", dryRun: boolean, onProgress?: ProgressReporter): Promise<UpdateResult> => {
    assertSafePackageNames("npm", targets.map((pkg) => pkg.name));
    const all = await globals();
    if (dryRun) return { manager: manager.name, success: true, updated: targets.length, output: "dry run" };
    const outputs: string[] = [];
    const errors: string[] = [];
    const failed: string[] = [];
    let done = 0;
    for (const pm of ORDER) {
      const group = targets.filter((pkg) => pkg.pm === pm);
      if (!group.length) continue;
      onProgress?.(`${action === "update" ? "Installing" : "Removing"} ${group.length} package(s) with ${pm}…`);
      const result = await execute(commandFor(pm, action, group.map((pkg) => pkg.name)), {
        onLine: onProgress,
        env: pm === "bun" ? bunEnv : undefined,
      });
      if (result.stdout) outputs.push(result.stdout);
      if (result.exitCode === 0) done += group.length;
      else {
        errors.push(`${pm}: ${result.stderr || result.stdout || `exit code ${result.exitCode}`}`);
        failed.push(...group.map((pkg) => label(pkg, all)));
      }
    }
    snapshot = undefined;
    return {
      manager: manager.name,
      success: errors.length === 0,
      updated: done,
      output: outputs.join("\n"),
      error: errors.length ? errors.join("\n") : undefined,
      failedPackages: failed,
    };
  };

  const manager: PackageManager = {
    name: `Node (${available().join("/") || "npm"})`,
    command: "node",
    icon: "📦",
    category: "packages",

    async detect() {
      return available().length > 0;
    },

    async listOutdated(): Promise<OutdatedPackage[]> {
      const all = await globals(true);
      // Une requête par nom, même si deux gestionnaires ont le paquet.
      const names = [...new Set(all.map((pkg) => pkg.name))];
      const versions = new Map(await mapLimit(names, REGISTRY_CONCURRENCY, async (name) => [name, await latest(name)] as const));
      return all.flatMap((pkg) => {
        const newest = versions.get(pkg.name);
        return newest && isVersionNewer(newest, pkg.version)
          ? [{ name: label(pkg, all), current: pkg.version, latest: newest, method: pkg.pm }]
          : [];
      });
    },

    async listInstalled(): Promise<InstalledPackage[]> {
      const all = await globals(true);
      return all.map((pkg) => ({
        name: label(pkg, all),
        version: pkg.version,
        method: pkg.pm,
        detail: commandFor(pkg.pm, "uninstall", [pkg.name]).join(" "),
      }));
    },

    async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      const targets = packages?.length
        ? await resolve(packages)
        : await resolve((await manager.listOutdated()).map((pkg) => pkg.name));
      if (!targets.length) return { manager: manager.name, success: true, updated: 0, output: "Nothing to update" };
      return runGrouped(targets, "update", dryRun, onProgress);
    },

    async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      if (!packages?.length) return { manager: manager.name, success: true, updated: 0, output: "Nothing to uninstall" };
      const targets = await resolve(packages);
      if (!targets.length) return { manager: manager.name, success: false, updated: 0, output: "", error: "package not found in any global install" };
      return runGrouped(targets, "uninstall", dryRun, onProgress);
    },
  };
  return manager;
}

export const node = createNodeManager();
