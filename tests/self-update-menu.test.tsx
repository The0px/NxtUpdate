import { describe, expect, test } from "bun:test";
import { renderToString } from "ink";
import { MainMenu } from "../src/tui/main-menu.tsx";

const base = {
  managers: [],
  options: {},
  updateInfo: { current: "1.1.0", latest: "1.2.0", hasUpdate: true },
  selected: 0,
  onSelectionChange: () => {},
  onStartUpdate: () => {},
  onUninstall: () => {},
  onViewList: () => {},
  onViewMoleTip: () => {},
};

describe("NxtUpdate update in the main menu", () => {
  test("offers to install the new version instead of printing a command", () => {
    const out = renderToString(<MainMenu {...base} onUpdateSelf={() => {}} selfUpdateCommand="bun add -g nxtupdate@latest" />, { columns: 120 });
    expect(out).toContain("Update NxtUpdate");
    expect(out).toContain("u i n x l m");
    expect(out).not.toContain("npm i -g nxtupdate");
  });

  test("hides the action when no automatic update is possible", () => {
    const out = renderToString(<MainMenu {...base} />, { columns: 120 });
    expect(out).not.toContain("Update NxtUpdate");
  });
});
