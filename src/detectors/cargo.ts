import type { PackageManager, OutdatedPackage, InstalledPackage, UpdateResult, ProgressReporter } from "./types.ts";
import { exec, isInstalled } from "../utils/exec.ts";
import { assertSafePackageNames, isSafeVersion } from "../utils/validate.ts";

const NAME = "Rust (Cargo)";
/** Ligne qui représente rustup lui-même, distincte des toolchains. */
export const RUSTUP_SELF = "rustup (self)";
const TOOLCHAIN_SUFFIX = " (toolchain)";
const TOOLCHAIN = /^[a-z0-9][a-z0-9._-]*$/;
const CHECK_LINE = /^(\S+) - update available\s*:\s*(\S+).*->\s*(\S+)/i;

/** Lit `rustup check` : une ligne « nom - update available: X -> Y » par toolchain, et une pour rustup. */
export function parseRustupCheck(stdout: string): OutdatedPackage[] {
  return stdout.split("\n").flatMap((line) => {
    const match = line.trim().match(CHECK_LINE);
    if (!match) return [];
    const [, name, current, latest] = match as unknown as [string, string, string, string];
    if (!isSafeVersion(current) || !isSafeVersion(latest)) return [];
    if (name === "rustup") return [{ name: RUSTUP_SELF, current, latest, detail: "rustup self update" }];
    if (!TOOLCHAIN.test(name)) return [];
    return [{ name: `${name}${TOOLCHAIN_SUFFIX}`, current, latest, detail: `rustup update ${name}` }];
  });
}

/** `rustup check` sort avec le code 100 quand une mise à jour existe : seule sa sortie fait foi. */
async function rustupOutdated(): Promise<OutdatedPackage[]> {
  if (!isInstalled("rustup")) return [];
  const result = await exec(["rustup", "check"], { timeout: 60_000 });
  return parseRustupCheck(result.stdout);
}

async function crateOutdated(): Promise<OutdatedPackage[]> {
  if (!isInstalled("cargo-install-update")) return [];
  const result = await exec(["cargo", "install-update", "--list"], { timeout: 120_000 });
  if (result.exitCode !== 0 || !result.stdout) return [];
  return result.stdout.split("\n").filter(l => l.includes("->")).map(line => {
    const parts = line.trim().split(/\s+/);
    return { name: parts[0] ?? "?", current: parts[1] ?? "?", latest: parts[3] ?? "?" };
  });
}

function isRustup(name: string): boolean {
  return name === RUSTUP_SELF || name.endsWith(TOOLCHAIN_SUFFIX);
}

async function updateRustup(names: string[], onProgress?: ProgressReporter): Promise<{ output: string; errors: string[] }> {
  const outputs: string[] = [];
  const errors: string[] = [];
  const run = async (command: string[]) => {
    const result = await exec(command, { onLine: onProgress });
    outputs.push(result.stdout);
    if (result.exitCode !== 0) errors.push(result.stderr || result.stdout || `${command.join(" ")}: exit code ${result.exitCode}`);
  };
  if (names.includes(RUSTUP_SELF)) {
    onProgress?.("Updating rustup…");
    await run(["rustup", "self", "update"]);
  }
  const toolchains = names.filter((name) => name.endsWith(TOOLCHAIN_SUFFIX)).map((name) => name.slice(0, -TOOLCHAIN_SUFFIX.length));
  if (toolchains.some((name) => !TOOLCHAIN.test(name))) throw new Error("Refusing unsafe Rust toolchain name");
  if (toolchains.length) {
    onProgress?.(`Updating ${toolchains.length} Rust toolchain(s)…`);
    // `--no-self-update` : rustup n'est mis à jour que si sa ligne a été cochée.
    await run(["rustup", "update", "--no-self-update", ...toolchains]);
  }
  return { output: outputs.filter(Boolean).join("\n"), errors };
}

export const cargo: PackageManager = {
  name: "Rust (Cargo)",
  command: "cargo",
  icon: "🦀",
  category: "packages",

  async detect(): Promise<boolean> {
    return isInstalled("cargo");
  },

  async listOutdated(): Promise<OutdatedPackage[]> {
    const [rustup, crates] = await Promise.all([rustupOutdated(), crateOutdated()]);
    return [...rustup, ...crates];
  },

  async listInstalled(): Promise<InstalledPackage[]> {
    const result = await exec(["cargo", "install", "--list"], { timeout: 120_000 });
    if (result.exitCode !== 0 || !result.stdout) return [];
    return result.stdout.split("\n").filter(l => l.trim() && l.startsWith("  ")).map(line => {
      const match = line.trim().match(/^(\S+)\s+v([\d.]+)/);
      if (match) return { name: match[1]!, version: match[2]! };
      return { name: line.trim().split(" ")[0] ?? "?", version: "?" };
    });
  },

  async update(dryRun = false, packages?: string[], onProgress?: ProgressReporter): Promise<UpdateResult> {
    if (dryRun) return { manager: NAME, success: true, updated: packages?.length ?? 0, output: "dry run" };
    const all = !packages?.length;
    const rustupNames = all ? (await rustupOutdated()).map((pkg) => pkg.name) : packages!.filter(isRustup);
    const crates = all ? [] : packages!.filter((name) => !isRustup(name));
    assertSafePackageNames("cargo", crates);
    const hasUpdater = isInstalled("cargo-install-update");

    const outputs: string[] = [];
    const errors: string[] = [];
    if (rustupNames.length) {
      const rustup = await updateRustup(rustupNames, onProgress);
      outputs.push(rustup.output);
      errors.push(...rustup.errors);
    }
    if (crates.length && !hasUpdater) {
      errors.push("cargo-install-update not installed. Run: cargo install cargo-install-update");
    } else if (crates.length || (all && hasUpdater)) {
      onProgress?.(`Downloading and installing ${crates.length || "all"} Cargo package(s)…`);
      const result = await exec(crates.length ? ["cargo", "install-update", ...crates] : ["cargo", "install-update", "--all"], { onLine: onProgress });
      outputs.push(result.stdout);
      if (result.exitCode !== 0) errors.push(result.stderr || `cargo install-update: exit code ${result.exitCode}`);
    }
    return {
      manager: NAME,
      success: errors.length === 0,
      updated: rustupNames.length + crates.length,
      output: outputs.filter(Boolean).join("\n"),
      error: errors.join("\n") || undefined,
    };
  },

  async uninstall(dryRun = false, packages?: string[], onProgress?: ProgressReporter): Promise<UpdateResult> {
    packages = packages?.filter((name) => !isRustup(name));
    if (!packages?.length) return { manager: "Rust (Cargo)", success: true, updated: 0, output: "Nothing to uninstall" };
    if (dryRun) return { manager: "Rust (Cargo)", success: true, updated: packages.length, output: "dry run" };
    assertSafePackageNames("cargo", packages);
    onProgress?.(`Removing ${packages.length} Cargo package(s)…`);
    const result = await exec(["cargo", "uninstall", ...packages], { onLine: onProgress });
    return { manager: "Rust (Cargo)", success: result.exitCode === 0, updated: packages.length, output: result.stdout, error: result.exitCode !== 0 ? result.stderr : undefined };
  },
};
