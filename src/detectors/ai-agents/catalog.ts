export type LatestSource =
  | { type: "npm"; package: string }
  | { type: "pypi"; package: string }
  | { type: "github"; repo: string }
  | { type: "packagist"; package: string }
  | { type: "cursor" }
  /** Fichier texte HTTPS qui ne contient que le numéro de la dernière version. */
  | { type: "text"; url: string }
  /** `cua-driver check-update --json` : la vérification officielle, qui suit le canal stable ou nightly choisi. */
  | { type: "cua-driver" };

export interface AgentDefinition {
  id: string;
  name: string;
  bins: string[];
  /** Exigé dans le chemin réel quand le nom de commande est générique (`agent`, `grok`). */
  pathHint?: RegExp;
  /** Noms de paquets qui prouvent l'identité quand un gestionnaire a installé l'agent. */
  packages?: { npm?: string[]; pypi?: string[]; brew?: string[]; composer?: string[] };
  /** Chemin qui prouve une installation native ; sinon l'agent est listé mais jamais coché. */
  nativeHint?: RegExp;
  /** Arguments de l'updater officiel, utilisés seulement pour une installation native. */
  selfUpdate?: string[];
  /** Variables passées à l'updater natif, pour qu'il tourne sans étape interactive. */
  selfUpdateEnv?: Record<string, string>;
  /**
   * Script d'installation officiel, relancé pour mettre à jour une installation native sans updater intégré.
   * Réservé aux installations trouvées à l'emplacement prouvé par `nativeHint`.
   */
  installer?: { url: string; env?: Record<string, string> };
  /** Source de la dernière version pour une installation native. */
  latest?: LatestSource;
  /** Conseil affiché quand aucune mise à jour sûre n'est possible. */
  manualHint?: string;
  /** Désinstallation native documentée : arguments du binaire, ou chemins à supprimer sous `~/`. */
  nativeUninstall?: { args: string[] } | { paths: string[] };
}

// Commandes relevées dans la documentation officielle de chaque outil (décembre 2026).
export const AGENTS: AgentDefinition[] = [
  {
    id: "claude", name: "Claude Code", bins: ["claude"],
    packages: { npm: ["@anthropic-ai/claude-code"], brew: ["claude-code"] },
    nativeHint: /\/\.?claude\//, selfUpdate: ["update"], latest: { type: "npm", package: "@anthropic-ai/claude-code" },
    nativeUninstall: { paths: ["~/.local/bin/claude", "~/.local/share/claude"] },
  },
  {
    id: "codex", name: "OpenAI Codex", bins: ["codex"],
    packages: { npm: ["@openai/codex"], brew: ["codex"] },
    latest: { type: "npm", package: "@openai/codex" }, manualHint: "standalone install: rerun the official Codex installer",
  },
  {
    id: "gemini", name: "Gemini CLI", bins: ["gemini"],
    packages: { npm: ["@google/gemini-cli"], brew: ["gemini-cli"] },
    latest: { type: "npm", package: "@google/gemini-cli" },
  },
  {
    id: "vibe", name: "Mistral Vibe", bins: ["vibe"],
    packages: { pypi: ["mistral-vibe"], brew: ["mistral-vibe"] },
    latest: { type: "pypi", package: "mistral-vibe" },
  },
  {
    id: "cursor", name: "Cursor CLI", bins: ["cursor-agent", "agent"], pathHint: /cursor-agent/,
    nativeHint: /cursor-agent/, selfUpdate: ["update"], latest: { type: "cursor" },
    // Les liens de ~/.local/bin ne sont supprimés que s'ils pointent vers ~/.local/share/cursor-agent.
    nativeUninstall: { paths: ["~/.local/bin/cursor-agent", "~/.local/bin/agent", "~/.local/share/cursor-agent"] },
  },
  {
    id: "opencode", name: "OpenCode", bins: ["opencode"],
    packages: { npm: ["@opencode/cli", "opencode-ai"], brew: ["opencode"] },
    nativeHint: /\/\.?opencode\//, selfUpdate: ["upgrade"], latest: { type: "npm", package: "@opencode/cli" },
    // On garde la configuration et les sessions, comme le ferait un `npm uninstall`.
    nativeUninstall: { args: ["uninstall", "--force", "--keep-config", "--keep-data"] },
  },
  {
    id: "copilot", name: "GitHub Copilot CLI", bins: ["copilot"],
    packages: { npm: ["@github/copilot"], brew: ["copilot-cli", "copilot-cli@prerelease"] },
    nativeHint: /copilot/i, selfUpdate: ["update"], latest: { type: "npm", package: "@github/copilot" },
  },
  {
    id: "amp", name: "Amp", bins: ["amp"],
    packages: { npm: ["@ampcode/cli", "@sourcegraph/amp"] },
    nativeHint: /\/\.?amp\//, selfUpdate: ["update"], latest: { type: "npm", package: "@ampcode/cli" },
  },
  {
    id: "grok", name: "Grok Build", bins: ["grok"], pathHint: /\/\.grok\/|@xai-official\/grok/,
    packages: { npm: ["@xai-official/grok"] },
    nativeHint: /\/\.grok\//, selfUpdate: ["update"], latest: { type: "npm", package: "@xai-official/grok" },
  },
  {
    id: "droid", name: "Factory Droid", bins: ["droid"],
    packages: { npm: ["droid", "@factory/cli"] },
    nativeHint: /\/\.factory\//, selfUpdate: ["update"], latest: { type: "npm", package: "droid" },
  },
  {
    id: "goose", name: "Goose", bins: ["goose"],
    packages: { brew: ["block-goose-cli"] },
    nativeHint: /\/\.?goose\/(?:bin|versions)\//, selfUpdate: ["update"], latest: { type: "github", repo: "aaif-goose/goose" },
  },
  { id: "qwen", name: "Qwen Code", bins: ["qwen"], packages: { npm: ["@qwen-code/qwen-code"] }, latest: { type: "npm", package: "@qwen-code/qwen-code" } },
  { id: "crush", name: "Crush", bins: ["crush"], packages: { npm: ["@charmland/crush"], brew: ["crush"] }, latest: { type: "npm", package: "@charmland/crush" } },
  { id: "auggie", name: "Auggie", bins: ["auggie"], packages: { npm: ["@augmentcode/auggie"] }, latest: { type: "npm", package: "@augmentcode/auggie" } },
  { id: "cline", name: "Cline CLI", bins: ["cline"], packages: { npm: ["cline"] }, latest: { type: "npm", package: "cline" } },
  { id: "kilo", name: "Kilo Code CLI", bins: ["kilocode", "kilo"], packages: { npm: ["@kilocode/cli"] }, latest: { type: "npm", package: "@kilocode/cli" } },
  { id: "aider", name: "Aider", bins: ["aider"], packages: { pypi: ["aider-chat"], brew: ["aider"] }, latest: { type: "pypi", package: "aider-chat" } },
  { id: "kimi", name: "Kimi CLI", bins: ["kimi"], packages: { pypi: ["kimi-cli"] }, latest: { type: "pypi", package: "kimi-cli" } },
  {
    id: "cua-driver", name: "Cua Driver", bins: ["cua-driver"],
    nativeHint: /\/CuaDriver\.app\//, selfUpdate: ["update", "--apply"], latest: { type: "cua-driver" },
    // L'installateur relancé par `update --apply` reconnecterait les agents et lancerait son self-test,
    // inutiles pour une mise à jour : les agents restent connectés et les permissions macOS sont conservées.
    selfUpdateEnv: { CUA_DRIVER_NO_CONNECT: "1", CUA_DRIVER_NO_TEST: "1" },
  },
  { id: "continue", name: "Continue CLI", bins: ["cn"], pathHint: /@continuedev\/cli/, packages: { npm: ["@continuedev/cli"] }, latest: { type: "npm", package: "@continuedev/cli" } },
  { id: "letta", name: "Letta Code", bins: ["letta"], packages: { npm: ["@letta-ai/letta-code"] }, latest: { type: "npm", package: "@letta-ai/letta-code" } },
  { id: "jules", name: "Jules CLI", bins: ["jules"], packages: { npm: ["@google/jules"] }, latest: { type: "npm", package: "@google/jules" } },
  { id: "iflow", name: "iFlow CLI", bins: ["iflow"], packages: { npm: ["@iflow-ai/iflow-cli"] }, latest: { type: "npm", package: "@iflow-ai/iflow-cli" } },
  { id: "codebuddy", name: "CodeBuddy Code", bins: ["codebuddy", "cbc"], packages: { npm: ["@tencent-ai/codebuddy-code"] }, latest: { type: "npm", package: "@tencent-ai/codebuddy-code" } },
  // Noms de commande partagés avec d'autres outils (`pi`, `forge` de Foundry) : seul le paquet prouve l'identité.
  { id: "pi", name: "Pi", bins: ["pi"], pathHint: /pi-coding-agent/, packages: { npm: ["@mariozechner/pi-coding-agent"] }, latest: { type: "npm", package: "@mariozechner/pi-coding-agent" } },
  { id: "forge", name: "Forge Code", bins: ["forge"], pathHint: /@antinomyhq\/forge/, packages: { npm: ["@antinomyhq/forge"] }, latest: { type: "npm", package: "@antinomyhq/forge" } },
  { id: "openhands", name: "OpenHands CLI", bins: ["openhands"], packages: { pypi: ["openhands"] }, latest: { type: "pypi", package: "openhands" } },
  { id: "gptme", name: "gptme", bins: ["gptme"], packages: { pypi: ["gptme"] }, latest: { type: "pypi", package: "gptme" } },
  { id: "llm", name: "LLM", bins: ["llm"], pathHint: /\/(?:uv\/tools|pipx\/venvs|Cellar)\/llm\//, packages: { pypi: ["llm"], brew: ["llm"] }, latest: { type: "pypi", package: "llm" } },
  {
    // Le cask Homebrew `lumo` est l'app de bureau : seule la formule du tap officiel est Lumo Code.
    id: "lumo", name: "Lumo Code", bins: ["lumo"], pathHint: /^(?!.*\/Caskroom\/)/,
    packages: { brew: ["lumo"] },
    nativeHint: /\/\.local\/bin\/lumo$/, selfUpdate: ["update"],
    latest: { type: "text", url: "https://lumo.protondownload.com/code/latest/VERSION" },
  },
  { id: "kiro", name: "Kiro CLI", bins: ["kiro-cli"], manualHint: "no documented updater: rerun the official Kiro installer" },
];

/** Outils de développement hors IA, gérés avec les mêmes règles que les agents. */
export const DEV_TOOLS: AgentDefinition[] = [
  {
    // Installé par bun.sh/install dans ~/.bun/bin ; ailleurs (npm, Homebrew), son gestionnaire s'en charge.
    id: "bun", name: "Bun", bins: ["bun"],
    packages: { npm: ["bun"], brew: ["bun"] },
    nativeHint: /\/\.bun\/bin\/bun$/, selfUpdate: ["upgrade"],
    latest: { type: "github", repo: "oven-sh/bun" },
  },
  {
    id: "deno", name: "Deno", bins: ["deno"],
    packages: { npm: ["deno"], brew: ["deno"] },
    nativeHint: /\/\.deno\/bin\/deno$/, selfUpdate: ["upgrade"],
    latest: { type: "github", repo: "denoland/deno" },
  },
  {
    // CLI Laravel en Rust, installé par laravel.com/install.sh (cargo-dist, sommes SHA-256 figées dans le script).
    // Son ancienne version Composer (laravel/installer) porte le même nom de commande.
    id: "laravel", name: "Laravel CLI", bins: ["laravel"],
    packages: { composer: ["laravel/installer"] },
    nativeHint: /\/\.laravel\/bin\/laravel$/,
    installer: { url: "https://laravel.com/install.sh", env: { LARAVEL_CLI_NO_MODIFY_PATH: "1" } },
    latest: { type: "github", repo: "laravel/cli-releases" },
    // Le fichier env.sh reste : les profils du shell le chargent encore.
    nativeUninstall: { paths: ["~/.laravel/bin/laravel", "~/.config/laravel-cli/laravel-cli-receipt.json"] },
    manualHint: "installed outside ~/.laravel/bin (Herd or another tool): update it from there",
  },
  {
    id: "laravel-cloud", name: "Laravel Cloud CLI", bins: ["cloud"], pathHint: /laravel\/cloud-cli/,
    packages: { composer: ["laravel/cloud-cli"] },
  },
];
