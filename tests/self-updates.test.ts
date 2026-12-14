import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRustupCheck, RUSTUP_SELF } from "../src/detectors/cargo.ts";
import { canSelfUpdate, COMPOSER_SELF, createComposerManager } from "../src/detectors/composer.ts";
import { AGENTS, DEV_TOOLS } from "../src/detectors/ai-agents/catalog.ts";
import { macos, openSettings, parseSoftwareUpdates, SOFTWARE_UPDATE_URL, SYSTEM_UPDATE_HINT } from "../src/detectors/macos.ts";
import { detectAgents, updatePlan } from "../src/detectors/ai-agents/index.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function binary(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

function tempRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "nxtupdate-self-")));
  roots.push(root);
  return root;
}

describe("rustup", () => {
  test("lists outdated toolchains and rustup itself from `rustup check`", () => {
    const output = [
      "stable-aarch64-apple-darwin - update available: 1.97.1 (8bab26f4f 2026-07-14) -> 1.100.1 (20ddd0171 2026-11-25)",
      "nightly-aarch64-apple-darwin - up to date: 1.101.0-nightly",
      "rustup - update available : 1.29.3 -> 1.30.0",
      "$(evil) - update available: 1.0.0 -> 2.0.0",
    ].join("\n");
    expect(parseRustupCheck(output)).toEqual([
      { name: "stable-aarch64-apple-darwin (toolchain)", current: "1.97.1", latest: "1.100.1", detail: "rustup update stable-aarch64-apple-darwin" },
      { name: RUSTUP_SELF, current: "1.29.3", latest: "1.30.0", detail: "rustup self update" },
    ]);
  });
});

describe("Composer self-update", () => {
  test("is offered only for a phar the user can write, and runs `composer self-update`", async () => {
    const root = tempRoot();
    const phar = binary(join(root, "bin/composer"));
    expect(canSelfUpdate(phar)).toBe(true);
    expect(canSelfUpdate("/opt/homebrew/Cellar/composer/2.11.4/bin/composer")).toBe(false);
    expect(canSelfUpdate(null)).toBe(false);

    const calls: string[][] = [];
    const manager = createComposerManager({
      hasComposer: () => true,
      composerPath: () => phar,
      latestComposer: async () => "2.11.4",
      execute: async (command) => {
        calls.push(command);
        if (command[1] === "--version") return { stdout: "Composer version 2.10.0 2026-10-01 10:00:00", stderr: "", exitCode: 0 };
        if (command.includes("outdated")) return { stdout: JSON.stringify({ installed: [] }), stderr: "", exitCode: 0 };
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });
    expect(await manager.listOutdated()).toEqual([{ name: COMPOSER_SELF, current: "2.10.0", latest: "2.11.4", detail: "composer self-update" }]);
    expect(await manager.update(false, [COMPOSER_SELF])).toMatchObject({ success: true, updated: 1 });
    expect(calls.at(-1)).toEqual(["composer", "self-update", "--no-interaction", "--no-ansi"]);
  });
});

describe("self-updating tools", () => {
  test("Bun and Deno use their own upgrade command when installed by their script", async () => {
    const root = tempRoot();
    const bins: Record<string, string> = {
      bun: binary(join(root, ".bun/bin/bun")),
      deno: binary(join(root, ".deno/bin/deno")),
    };
    const agents = await detectAgents({ which: (bin) => bins[bin] ?? null, definitions: DEV_TOOLS.filter((tool) => tool.id in bins) });
    expect(agents.map((agent) => updatePlan(agent))).toEqual([
      { kind: "exec", command: [bins.bun!, "upgrade"], env: undefined },
      { kind: "exec", command: [bins.deno!, "upgrade"], env: undefined },
    ]);
  });

  test("Lumo Code updates itself, and the Lumo desktop cask is not mistaken for it", async () => {
    const root = tempRoot();
    const lumo = AGENTS.filter((agent) => agent.id === "lumo");
    const native = binary(join(root, ".local/bin/lumo"));
    const [agent] = await detectAgents({ which: () => native, definitions: lumo });
    expect(updatePlan(agent!)).toEqual({ kind: "exec", command: [native, "update"], env: undefined });

    const cask = binary(join(root, "Caskroom/lumo/1.0.0/lumo"));
    expect(await detectAgents({ which: () => cask, definitions: lumo })).toEqual([]);
  });
});

describe("macOS system updates", () => {
  test("are listed as notices to install from System Settings, never installed here", async () => {
    const output = [
      "Software Update Tool",
      "Software Update found the following new or updated software:",
      "* Label: macOS Tahoe 26.3-25D100",
      "\tTitle: macOS Tahoe 26.3, Version: 26.3, Size: 7000000KiB, Recommended: YES, Action: restart,",
    ].join("\n");
    expect(parseSoftwareUpdates(output)).toEqual([{
      name: "macOS Tahoe 26.3-25D100",
      current: "installed",
      latest: "available",
      blocked: SYSTEM_UPDATE_HINT,
      detail: `open "${SOFTWARE_UPDATE_URL}"`,
      settingsUrl: SOFTWARE_UPDATE_URL,
    }]);
    expect(parseSoftwareUpdates("No new software available.")).toEqual([]);
    expect(await macos.update(false, ["macOS Tahoe 26.3-25D100"])).toMatchObject({ success: false, updated: 0 });
    expect(await openSettings("file:///Applications/Calculator.app")).toBe(false);
  });
});
