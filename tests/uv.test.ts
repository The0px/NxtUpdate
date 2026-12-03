import { describe, expect, test } from "bun:test";
import { createUvManager, parseToolList, UV_SELF } from "../src/detectors/uv.ts";
import type { ExecOptions } from "../src/utils/exec.ts";

type CommandResult = { stdout: string; stderr: string; exitCode: number };

const OUTDATED = `black v23.12.1 [latest: 26.10.1]
- black
- blackd
ruff v0.5.0 [latest: 0.17.6]
- ruff`;

function fakeUv(selfUpdate: CommandResult) {
  const calls: { command: string[]; env?: Record<string, string> }[] = [];
  const execute = async (command: string[], options?: ExecOptions): Promise<CommandResult> => {
    calls.push({ command, env: options?.env });
    const args = command.slice(1).join(" ");
    if (args === "self update --dry-run") return selfUpdate;
    if (args === "tool list --outdated") return { stdout: OUTDATED, stderr: "", exitCode: 0 };
    if (args === "tool list") return { stdout: "black v23.12.1\n- black\nruff v0.5.0\n- ruff", stderr: "", exitCode: 0 };
    return { stdout: "ok", stderr: "", exitCode: 0 };
  };
  return { calls, manager: createUvManager({ execute, hasUv: () => true }) };
}

const HOMEBREW = { stdout: "", stderr: "error: uv was installed through an external package manager and cannot update itself.", exitCode: 2 };

describe("uv", () => {
  test("parses tools and ignores their executables", () => {
    expect(parseToolList(OUTDATED)).toEqual([
      { name: "black", version: "23.12.1", latest: "26.10.1" },
      { name: "ruff", version: "0.5.0", latest: "0.17.6" },
    ]);
  });

  test("lists outdated tools, and uv itself only when it can update itself", async () => {
    const brew = fakeUv(HOMEBREW);
    expect((await brew.manager.listOutdated()).map((pkg) => pkg.name)).toEqual(["black", "ruff"]);
    expect(await brew.manager.listInstalled()).toEqual([
      { name: "black", version: "23.12.1" },
      { name: "ruff", version: "0.5.0" },
    ]);

    const standalone = fakeUv({ stdout: "", stderr: "Would update uv from v0.13.9 to v0.13.10", exitCode: 0 });
    expect((await standalone.manager.listOutdated())[0]).toMatchObject({ name: UV_SELF, current: "0.13.9", latest: "0.13.10" });

    const latest = fakeUv({ stdout: "", stderr: "You're on the latest version of uv (v0.13.10)", exitCode: 0 });
    expect((await latest.manager.listOutdated()).map((pkg) => pkg.name)).toEqual(["black", "ruff"]);
  });

  test("upgrades selected tools and uv itself without touching shell profiles", async () => {
    const { calls, manager } = fakeUv(HOMEBREW);
    expect(await manager.update(true, ["ruff"])).toMatchObject({ success: true, updated: 1 });
    expect(calls).toEqual([]);

    expect(await manager.update(false, [UV_SELF, "ruff"])).toMatchObject({ success: true, updated: 2 });
    expect(calls).toEqual([
      { command: ["uv", "self", "update"], env: { UV_NO_MODIFY_PATH: "1" } },
      { command: ["uv", "tool", "upgrade", "ruff"], env: undefined },
    ]);

    await manager.uninstall(false, [UV_SELF, "black"]);
    expect(calls.at(-1)?.command).toEqual(["uv", "tool", "uninstall", "black"]);
  });

  test("refuses names read as options", async () => {
    const { calls, manager } = fakeUv(HOMEBREW);
    await expect(manager.update(false, ["--all"])).rejects.toThrow("unsafe");
    expect(calls).toEqual([]);
  });
});
