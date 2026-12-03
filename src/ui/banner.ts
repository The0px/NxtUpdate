import chalk from "chalk";
import ora from "ora";
import { confirm } from "@inquirer/prompts";
import { VERSION } from "../utils/version.ts";
import type { UpdateInfo } from "../utils/version.ts";
import { describeSelfUpdate, runSelfUpdate, selfUpdatePlan } from "../utils/self-update.ts";
import { sanitizeLine } from "../utils/sanitize.ts";
import { glyphs, paint } from "./theme.ts";

export function showBanner() {
  console.log("");
  console.log(`  ${chalk.bold(paint.accent("nxtupdate"))} ${paint.muted(`v${VERSION} · AI agents, packages and macOS`)}\n`);
}

interface OfferOptions {
  /** `--yes` : la mise à jour est lancée sans question. */
  yes?: boolean;
  dryRun?: boolean;
  /** Faux quand l'utilisateur a demandé un mode sans question. */
  interactive?: boolean;
}

/** Signale une nouvelle version de NxtUpdate et propose de l'installer avec le gestionnaire qui l'a installé. */
export async function offerSelfUpdate(info: UpdateInfo | null, { yes = false, dryRun = false, interactive = Boolean(process.stdin.isTTY) }: OfferOptions = {}): Promise<void> {
  if (!info?.hasUpdate) return;
  console.log(
    paint.warning(`  ${glyphs().warn} NxtUpdate v${info.latest} is available `) +
    paint.muted(`(current: v${info.current})`)
  );

  const plan = selfUpdatePlan();
  if (!plan) {
    console.log(paint.muted("  Update it with the tool you installed it with, or download the latest release.\n"));
    return;
  }
  const command = describeSelfUpdate(plan);
  if (dryRun) {
    console.log(paint.muted("  Would run: ") + paint.accent(command) + "\n");
    return;
  }
  if (!yes) {
    if (!interactive) {
      console.log(paint.muted("  Run: ") + paint.accent(command) + "\n");
      return;
    }
    const ok = await confirm({ message: `Update NxtUpdate now with ${plan.method}? (${command})`, default: true });
    if (!ok) return;
  }

  const spinner = ora({ text: `Updating NxtUpdate with ${plan.method}…`, prefixText: " " }).start();
  const result = await runSelfUpdate(plan);
  if (result.success) spinner.succeed(paint.success(`NxtUpdate updated to v${info.latest}`) + paint.muted(" · restart it to use the new version"));
  else spinner.fail(paint.danger("NxtUpdate update failed") + paint.muted(` · ${sanitizeLine(result.error ?? "unknown")}`));
  console.log("");
}
