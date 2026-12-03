import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled, type ExecOptions } from "../utils/exec.ts";
import { assertSafePackageNames, isSafeVersion } from "../utils/validate.ts";

type CommandResult = { stdout: string; stderr: string; exitCode: number };
type Execute = (command: string[], options?: ExecOptions) => Promise<CommandResult>;

interface UvManagerDependencies {
  execute?: Execute;
  hasUv?: () => boolean;
}

const NAME = "uv";
/** Ligne qui représente uv lui-même, distincte des outils installés avec `uv tool install`. */
export const UV_SELF = "uv (self)";
// Sans cette variable, l'installateur relancé par `uv self update` peut réécrire les profils du shell.
const SELF_UPDATE_ENV = { UV_NO_MODIFY_PATH: "1" };

const TOOL_LINE = /^(\S+)\s+v(\S+)(?:\s+\[latest:\s+v?([^\]\s]+)\])?/;
const SELF_DRY_RUN = /from\s+v?(\S+)\s+to\s+v?(\S+)/;

/** Lit `uv tool list` : une ligne « nom vX [latest: Y] » par outil, suivie de ses exécutables préfixés par « - ». */
export function parseToolList(stdout: string): { name: string; version: string; latest?: string }[] {
  return stdout.split("\n").flatMap((line) => {
    const match = line.trim().match(TOOL_LINE);
    if (!match || line.trimStart().startsWith("-")) return [];
    return [{ name: match[1]!, version: match[2]!, latest: match[3] }];
  });
}

function result(success: boolean, updated: number, output: string, error?: string): UpdateResult {
  return { manager: NAME, success, updated, output, error };
}

export function createUvManager({ execute = exec, hasUv = () => isInstalled("uv") }: UvManagerDependencies = {}): PackageManager {
  /** Version proposée par `uv self update --dry-run`, qui échoue quand uv vient de Homebrew ou de pip : ce gestionnaire-là s'en charge. */
  const selfOutdated = async (): Promise<OutdatedPackage | null> => {
    const check = await execute(["uv", "self", "update", "--dry-run"], { timeout: 30_000 });
    if (check.exitCode !== 0) return null;
    const match = `${check.stderr}\n${check.stdout}`.match(SELF_DRY_RUN);
    if (!match || !isSafeVersion(match[1]!) || !isSafeVersion(match[2]!) || match[1] === match[2]) return null;
    return { name: UV_SELF, current: match[1]!, latest: match[2]!, detail: "uv self update" };
  };

  const toolsOutdated = async (): Promise<OutdatedPackage[]> => {
    const list = await execute(["uv", "tool", "list", "--outdated"], { timeout: 60_000 });
    if (list.exitCode !== 0) return [];
    return parseToolList(list.stdout).flatMap((tool) => tool.latest ? [{ name: tool.name, current: tool.version, latest: tool.latest }] : []);
  };

  const manager: PackageManager = {
    name: NAME,
    command: "uv",
    icon: "⚡",
    category: "packages",

    async detect() {
      return hasUv();
    },

    async listOutdated() {
      const [self, tools] = await Promise.all([selfOutdated(), toolsOutdated()]);
      return self ? [self, ...tools] : tools;
    },

    async listInstalled(): Promise<InstalledPackage[]> {
      const list = await execute(["uv", "tool", "list"]);
      if (list.exitCode !== 0) return [];
      return parseToolList(list.stdout).map(({ name, version }) => ({ name, version }));
    },

    async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      const all = !packages?.length;
      const selected = all ? (await manager.listOutdated()).map((pkg) => pkg.name) : packages!;
      const self = selected.includes(UV_SELF);
      const tools = selected.filter((name) => name !== UV_SELF);
      if (!self && !tools.length) return result(true, 0, "Nothing to update");
      assertSafePackageNames("pypi", tools);
      if (dryRun) return result(true, selected.length, "dry run");

      const outputs: string[] = [];
      const errors: string[] = [];
      if (self) {
        onProgress?.("Updating uv…");
        const run = await execute(["uv", "self", "update"], { env: SELF_UPDATE_ENV, onLine: onProgress });
        outputs.push(run.stdout);
        if (run.exitCode !== 0) errors.push(run.stderr || run.stdout || `uv self update: exit code ${run.exitCode}`);
      }
      if (tools.length) {
        onProgress?.(`Upgrading ${tools.length} uv tool(s)…`);
        const run = await execute(["uv", "tool", "upgrade", ...tools], { onLine: onProgress });
        outputs.push(run.stdout);
        if (run.exitCode !== 0) errors.push(run.stderr || run.stdout || `uv tool upgrade: exit code ${run.exitCode}`);
      }
      return result(!errors.length, selected.length, outputs.filter(Boolean).join("\n"), errors.length ? errors.join("\n") : undefined);
    },

    async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter) {
      const tools = (packages ?? []).filter((name) => name !== UV_SELF);
      if (!tools.length) return result(true, 0, "Nothing to uninstall");
      assertSafePackageNames("pypi", tools);
      if (dryRun) return result(true, tools.length, "dry run");
      onProgress?.(`Removing ${tools.length} uv tool(s)…`);
      const run = await execute(["uv", "tool", "uninstall", ...tools], { onLine: onProgress });
      return result(run.exitCode === 0, tools.length, run.stdout, run.exitCode !== 0 ? run.stderr : undefined);
    },
  };
  return manager;
}

export const uv = createUvManager();
