import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveInstallMethod } from "../src/detectors/ai-agents/install-method.ts";
import { createDevToolsManager, describePlan, uninstallPlan, updatePlan } from "../src/detectors/ai-agents/index.ts";
import { isHttpsUrl } from "../src/detectors/ai-agents/latest.ts";
import { createComposerManager, parseComposerJson } from "../src/detectors/composer.ts";
import { createNodeManager } from "../src/detectors/node.ts";
import { selfUpdatePlan } from "../src/utils/self-update.ts";
import { isSafePackageName } from "../src/utils/validate.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "nxtupdate-src-")));
  roots.push(root);
  return root;
}

function file(path: string, content = "#!/bin/sh\n", mode = 0o755) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
}

describe("install method resolution", () => {
  test.each([
    ["/Users/me/.volta/tools/image/packages/@google/gemini-cli/lib/node_modules/@google/gemini-cli/dist/index.js", { kind: "volta", name: "@google/gemini-cli" }],
    ["/Users/me/.composer/vendor/laravel/installer/bin/laravel", { kind: "composer", name: "laravel/installer" }],
    ["/Users/me/.config/composer/vendor/laravel/cloud-cli/bin/cloud", { kind: "composer", name: "laravel/cloud-cli" }],
    ["/Users/me/.laravel/bin/laravel", { kind: "native" }],
  ] as const)("%s", (path, expected) => {
    expect(resolveInstallMethod(path)).toEqual(expected);
  });

  test("accepts only Packagist-shaped Composer names", () => {
    expect(isSafePackageName("composer", "laravel/installer")).toBe(true);
    expect(isSafePackageName("composer", "--dev")).toBe(false);
    expect(isSafePackageName("composer", "laravel/installer --dev")).toBe(false);
    expect(isSafePackageName("composer", "Laravel/Installer")).toBe(false);
    expect(isSafePackageName("composer", "symfony/polyfill-php80")).toBe(true);
    expect(isSafePackageName("composer", "vendor/a--b")).toBe(true);
    expect(isSafePackageName("composer", "vendor/a---b")).toBe(false);
    // Entrée piégée pour l'ancienne regex : doit être rejetée immédiatement.
    const started = performance.now();
    expect(isSafePackageName("composer", `0/${"0".repeat(200)}!`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("Laravel CLI", () => {
  test("updates the official install with the official installer and removes only its own files", async () => {
    const home = tempRoot();
    const bin = join(home, ".laravel/bin/laravel");
    file(bin, "#!/bin/sh\necho 'Laravel CLI 0.3.0'\n");
    file(join(home, ".config/laravel-cli/laravel-cli-receipt.json"), "{}", 0o644);
    file(join(home, ".config/laravel-cli/env.sh"), "", 0o644);

    const manager = createDevToolsManager({ which: (name) => name === "laravel" ? bin : null, home });
    const [laravel] = await manager.agents();
    expect(laravel?.current).toBe("0.3.0");
    expect(laravel?.blocked).toBeUndefined();

    const plan = updatePlan(laravel!);
    expect(plan).toEqual({ kind: "script", url: "https://laravel.com/install.sh", env: { LARAVEL_CLI_NO_MODIFY_PATH: "1" } });
    expect(describePlan(laravel!, plan, home)).toBe("curl -fsSL https://laravel.com/install.sh | sh");

    // env.sh reste : les profils du shell le chargent toujours.
    expect(uninstallPlan(laravel!, home)).toEqual({
      kind: "remove",
      paths: [bin, join(home, ".config/laravel-cli/laravel-cli-receipt.json")],
    });
  });

  test("never runs the installer for a copy outside ~/.laravel/bin (Herd, custom folder)", async () => {
    const home = tempRoot();
    const bin = join(home, "Library/Application Support/Herd/bin/laravel");
    file(bin);
    const manager = createDevToolsManager({ which: (name) => name === "laravel" ? bin : null, home });
    const [laravel] = await manager.agents();
    expect(laravel?.blocked).toContain("outside ~/.laravel/bin");
    expect(() => updatePlan(laravel!)).toThrow();
  });

  test("updates the older Composer installer with Composer", async () => {
    const home = tempRoot();
    const bin = join(home, ".composer/vendor/laravel/installer/bin/laravel");
    file(bin);
    const manager = createDevToolsManager({ which: (name) => name === "laravel" ? bin : null, home });
    const [laravel] = await manager.agents();
    expect(updatePlan(laravel!)).toEqual({
      kind: "exec",
      command: ["composer", "global", "require", "--no-interaction", "laravel/installer"],
      env: undefined,
    });
    expect(manager.claimed?.()).toEqual([{ manager: "composer", name: "laravel/installer" }]);
  });
});

describe("Composer global packages", () => {
  test("parses JSON preceded by Composer's directory notice", () => {
    expect(parseComposerJson('Changed current directory to /x\n{"installed":[{"name":"laravel/lsp","version":"0.0.32"}]}'))
      .toEqual([{ name: "laravel/lsp", version: "0.0.32" }]);
  });

  test("lists outdated packages and upgrades them to the latest version", async () => {
    const calls: string[][] = [];
    const manager = createComposerManager({
      hasComposer: () => true,
      composerPath: () => null,
      execute: async (command) => {
        calls.push(command);
        return command.includes("outdated")
          ? { stdout: JSON.stringify({ installed: [
            { name: "laravel/installer", version: "v5.9.0", latest: "v5.10.0", "latest-status": "semver-safe-update" },
            { name: "laravel/lsp", version: "0.0.32", latest: "0.0.32", "latest-status": "up-to-date" },
          ] }), stderr: "", exitCode: 0 }
          : { stdout: "", stderr: "", exitCode: 0 };
      },
    });
    expect(await manager.listOutdated()).toEqual([{ name: "laravel/installer", current: "5.9.0", latest: "5.10.0", method: "composer" }]);
    await manager.update(false, ["laravel/installer"]);
    expect(calls.at(-1)).toEqual(["composer", "global", "require", "--with-all-dependencies", "laravel/installer", "--no-interaction", "--no-ansi"]);
    await expect(manager.uninstall(false, ["--dev"])).rejects.toThrow("unsafe");
  });
});

describe("Node global packages", () => {
  test("lists each package with the manager that installed it and updates it with that manager", async () => {
    const root = tempRoot();
    const npmRoot = join(root, "npm/lib/node_modules");
    file(join(npmRoot, "typescript/package.json"), JSON.stringify({ version: "5.0.0" }), 0o644);
    file(join(npmRoot, "@scope/tool/package.json"), JSON.stringify({ version: "1.0.0" }), 0o644);
    file(join(npmRoot, "sass/package.json"), JSON.stringify({ version: "1.0.0" }), 0o644);
    const bun = join(root, ".bun");
    file(join(bun, "install/global/package.json"), JSON.stringify({ dependencies: { sass: "^1", "agent-browser": "^0.1" } }), 0o644);
    file(join(bun, "install/global/node_modules/sass/package.json"), JSON.stringify({ version: "1.0.0" }), 0o644);
    file(join(bun, "install/global/node_modules/agent-browser/package.json"), JSON.stringify({ version: "0.1.0" }), 0o644);

    const calls: { command: string[]; env?: Record<string, string> }[] = [];
    const latest: Record<string, string> = { typescript: "5.1.0", "@scope/tool": "1.0.0", sass: "1.2.0", "agent-browser": "0.2.0" };
    const manager = createNodeManager({
      has: (pm) => pm === "npm" || pm === "bun",
      bunInstall: bun,
      latest: async (name) => latest[name] ?? null,
      execute: async (command, options) => {
        calls.push({ command, env: options?.env });
        return command.join(" ") === "npm root -g"
          ? { stdout: npmRoot, stderr: "", exitCode: 0 }
          : { stdout: "", stderr: "", exitCode: 0 };
      },
    });

    const outdated = await manager.listOutdated();
    expect(outdated.map((pkg) => [pkg.name, pkg.method])).toEqual([
      ["sass (npm)", "npm"],
      ["typescript", "npm"],
      ["agent-browser", "bun"],
      ["sass (bun)", "bun"],
    ]);

    const result = await manager.update(false, ["typescript", "agent-browser", "sass (bun)"]);
    expect(result.success).toBe(true);
    expect(calls.filter((call) => call.command[1] !== "root").map((call) => [call.command, call.env])).toEqual([
      [["npm", "install", "-g", "typescript@latest"], undefined],
      [["bun", "add", "-g", "agent-browser@latest", "sass@latest"], { BUN_INSTALL: bun, BUN_INSTALL_GLOBAL_DIR: join(bun, "install/global") }],
    ]);

    const installed = await manager.listInstalled();
    expect(installed.find((pkg) => pkg.name === "agent-browser")?.detail).toBe("bun remove -g agent-browser");
  });
});

describe("NxtUpdate self-update", () => {
  test("uses the package manager that installed NxtUpdate", () => {
    const root = tempRoot();
    file(join(root, ".bun/bin/bun"));
    expect(selfUpdatePlan(join(root, ".bun/install/global/node_modules/nxtupdate/src/cli.ts"))).toEqual({
      method: "bun",
      command: [join(root, ".bun/bin/bun"), "add", "-g", "nxtupdate@latest"],
      env: { BUN_INSTALL: join(root, ".bun"), BUN_INSTALL_GLOBAL_DIR: join(root, ".bun/install/global") },
    });
    file(join(root, "brew/bin/npm"));
    expect(selfUpdatePlan(join(root, "brew/lib/node_modules/nxtupdate/src/cli.ts"))?.command)
      .toEqual([join(root, "brew/bin/npm"), "install", "-g", "nxtupdate@latest"]);
  });

  test("offers nothing automatic for a source checkout or a compiled binary", () => {
    expect(selfUpdatePlan("/Users/me/dev/NxtUpdate/src/cli.ts")).toBeNull();
    expect(selfUpdatePlan(null)).toBeNull();
    expect(selfUpdatePlan("/Users/me/.bun/install/global/node_modules/other/cli.ts")).toBeNull();
  });
});

describe("network hardening", () => {
  test("accepts only HTTPS for downloads and redirects", () => {
    expect(isHttpsUrl("https://laravel.com/install.sh")).toBe(true);
    expect(isHttpsUrl("http://laravel.com/install.sh")).toBe(false);
    expect(isHttpsUrl("file:///etc/passwd")).toBe(false);
    expect(isHttpsUrl("not a url")).toBe(false);
  });
});
