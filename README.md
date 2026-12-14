# ⬆️ NxtUpdate

> Universal updater for macOS: AI agent CLIs, package managers and the system, from one command.

[![npm version](https://img.shields.io/npm/v/nxtupdate)](https://www.npmjs.com/package/nxtupdate)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/The0px/NxtUpdate/blob/main/LICENSE)
[![Requires Bun](https://img.shields.io/badge/runtime-bun-%23f9f1e1)](https://bun.sh)

NxtUpdate detects every package manager installed on your Mac and updates them all in one go — with an interactive TUI or simple CLI commands.

---

## Features

- **AI agents first** — detects Claude Code, Codex, Cursor CLI, Mistral Vibe, OpenCode, Copilot CLI and more, and updates each one the way it was installed
- **Interactive TUI** — full terminal UI to browse, select, and update packages, with mouse support
- **Auto-detection** — finds every package manager you have installed automatically
- **Selective updates** — choose which managers or packages to update
- **Dry-run mode** — preview what would change before touching anything
- **Uninstall support** — remove AI agent CLIs and packages from any manager via the TUI
- **macOS system updates** — tells you when one is available and opens System Settings > Software Update; it never installs them itself
- **Zero config** — just run `nxtupdate`

---

## AI Agent CLIs

AI agents get their own category, shown above every other manager. NxtUpdate resolves the real path of each binary to find how it was installed, then uses the matching official update path:

| Install method | Detected from | Update command |
|---|---|---|
| Native installer (curl) | vendor directory (`~/.local/share/claude`, `~/.grok`…) | the agent's own updater (`claude update`, `cursor-agent update`, `grok update`…) |
| Homebrew | `Caskroom/` or `Cellar/` | `brew upgrade [--cask] <name>` |
| npm / bun / pnpm / yarn | global `node_modules/` | `<pm> install -g <package>@latest`, with the npm or bun of the prefix that holds the package (nvm, Homebrew, custom prefix, `BUN_INSTALL`) |
| Volta | `~/.volta/tools/image/packages/` | `volta install <package>@latest` |
| uv / pipx | `uv/tools/` or `pipx/venvs/` | `uv tool upgrade <name>` / `pipx upgrade <name>` |
| Composer (global) | `~/.composer/vendor/` or `~/.config/composer/vendor/` | `composer global require <package>` |

| Agent | Command | Latest version from |
|---|---|---|
| Claude Code | `claude` | npm `@anthropic-ai/claude-code` |
| OpenAI Codex | `codex` | npm `@openai/codex` |
| Gemini CLI | `gemini` | npm `@google/gemini-cli` |
| Mistral Vibe | `vibe` | PyPI `mistral-vibe` |
| Cursor CLI | `cursor-agent` | Cursor install manifest (read as text, never executed) |
| OpenCode | `opencode` | npm `@opencode/cli` |
| GitHub Copilot CLI | `copilot` | npm `@github/copilot` |
| Amp | `amp` | npm `@ampcode/cli` (formerly `@sourcegraph/amp`) |
| Grok Build | `grok` | npm `@xai-official/grok` |
| Factory Droid | `droid` | npm `droid` |
| Goose | `goose` | GitHub releases |
| Qwen Code, Crush, Auggie, Cline, Kilo Code | `qwen`, `crush`, `auggie`, `cline`, `kilocode` | npm |
| Continue CLI, Letta Code, Jules, iFlow CLI, CodeBuddy Code, Pi, Forge Code | `cn`, `letta`, `jules`, `iflow`, `codebuddy`, `pi`, `forge` | npm |
| Aider, Kimi CLI, OpenHands CLI, gptme, LLM | `aider`, `kimi`, `openhands`, `gptme`, `llm` | PyPI |
| Cua Driver | `cua-driver` | `cua-driver check-update` (official check, follows the stable/nightly channel); updated with `cua-driver update --apply` |
| Lumo Code | `lumo` | `https://lumo.protondownload.com/code/latest/VERSION`; updated with `lumo update`, or `brew upgrade lumo` for the `protonlumo/tap` formula |
| Kiro CLI | `kiro-cli` | detected only (no documented updater) |

### Dev tools

| Tool | Command | Latest version from | Update |
|---|---|---|---|
| Bun | `bun` in `~/.bun/bin` | GitHub `oven-sh/bun` | `bun upgrade` (npm or Homebrew installs go through their manager) |
| Deno | `deno` in `~/.deno/bin` | GitHub `denoland/deno` | `deno upgrade` (npm or Homebrew installs go through their manager) |
| Laravel CLI (new, standalone) | `laravel` in `~/.laravel/bin` | GitHub `laravel/cli-releases` | reruns the official `https://laravel.com/install.sh` (what `laravel` itself does when it offers an update) |
| Laravel installer (Composer) | `laravel` from `laravel/installer` | Packagist | `composer global require laravel/installer` |
| Laravel Cloud CLI | `cloud` from `laravel/cloud-cli` | Packagist | `composer global require laravel/cloud-cli` |

A `laravel` binary anywhere else (Herd, custom folder) is listed but never updated by NxtUpdate.

Safety rules:

- NxtUpdate runs package managers or each vendor's own updater, by absolute path. The only downloaded script is the official Laravel CLI installer: fetched over HTTPS only (redirects to HTTP are refused), saved to a private temporary file, and run only for a Laravel CLI found in `~/.laravel/bin`. The script pins the release and checks its SHA-256 checksums.
- Commands shown in a shared name (`pi`, `forge`, `cn`, `llm`, `agent`) are attributed to an AI tool only when the install path proves it.
- A binary installed by a package manager is attributed to an agent only when the package name matches, so an unrelated `goose` or `droid` is left alone.
- An agent whose latest version or identity cannot be verified is listed but left unselected, and `nxtupdate update` skips it.
- A world-writable native binary is never executed.

Uninstall (TUI → **Uninstall**, AI agents listed first):

- Package-manager installs use that manager's own command (`npm uninstall -g`, `brew uninstall --cask`, `uv tool uninstall`, `pipx uninstall`…).
- Native installs are removed only when the vendor documents how: Claude Code removes `~/.local/bin/claude` and `~/.local/share/claude` (your `~/.claude` settings stay), Cursor removes `~/.local/share/cursor-agent` and its `cursor-agent`/`agent` links (a link that points to another tool is kept), the Laravel CLI removes `~/.laravel/bin/laravel` and its install receipt (`env.sh`, loaded by your shell profile, stays), OpenCode runs `opencode uninstall --force --keep-config --keep-data`.
- Other native installs (Copilot, Amp, Grok, Droid, Goose, Cua Driver, Kiro…) are shown but cannot be selected: remove them with the vendor's instructions.
- Homebrew casks are removed with `brew uninstall --cask`, Node packages with the manager that installed them (`bun remove -g` for bun globals), Composer packages with `composer global remove`.
- Removal paths must resolve inside your home folder and contain the detected binary; symlinked folders are never followed. The confirmation screen shows the exact command or paths, and `--dry-run` changes nothing.

## Supported Package Managers

| Manager | Icon | Command | Notes |
|---|---|---|---|
| Homebrew | 🍺 | `brew` | Formulae + Casks, and Homebrew itself (`brew update`) when a newer release is tagged |
| Node.js | 📦 | `npm` / `pnpm` / `yarn` / `bun` | Lists the globals of every installed manager and updates or removes each package with the manager that installed it; latest versions come from the npm registry in parallel |
| Python | 🐍 | `pip3` / `pip` | Skips virtualenvs and externally managed environments |
| uv | ⚡ | `uv` | Tools from `uv tool install` (`uv tool upgrade`), and uv itself with `uv self update` when installed with the standalone installer |
| Composer | 🎼 | `composer` | Global packages (`composer global`), upgraded to the latest stable version, and Composer itself with `composer self-update` when its phar is writable (a Homebrew Composer is updated by Homebrew) |
| Rust / Cargo | 🦀 | `cargo` | Toolchains (`rustup update <toolchain>`) and rustup itself (`rustup self update`) from `rustup check`; crates require `cargo-install-update` |
| macOS System | 🍎 | `softwareupdate` | Lists the result of macOS's own daily check (`--no-scan`, instant). Updates are shown but never installed: press `o` or click the row in the TUI to open System Settings > General > Software Update |

### Updating NxtUpdate itself

When a new NxtUpdate version is out, the TUI shows **Update NxtUpdate** (`n`) and the CLI commands ask before installing it. NxtUpdate updates itself with the manager that installed it (`bun add -g`, `npm install -g` from the same prefix, `pnpm`, `yarn`, `volta`, `brew`). `nxtupdate update --yes` installs it without asking; a source checkout or a compiled binary only gets a notice.

---

## Requirements

- **macOS** (this tool is macOS-only)
- **[Bun](https://bun.sh) ≥ 1.0.0** — used as the runtime

Install Bun if you don't have it:

```sh
curl -fsSL https://bun.sh/install | bash
```

---

## Installation

```sh
# Via npm (global)
npm install -g nxtupdate

# Via bun (global)
bun add -g nxtupdate
```

---

## Usage

### Interactive TUI (default)

```sh
nxtupdate
```

Launches a full-screen terminal UI. Use arrow keys (or `j`/`k`, `PgUp`/`PgDn`, `g`/`G`) to navigate, `Enter` to confirm, `Ctrl+C` to quit. Hover moves the focus and a click selects: menu entries, packages, group headers and key hints all respond to the mouse, and the wheel scrolls lists. Pass `--no-mouse` to keep your terminal's native text selection.

**TUI screens:**
- **Scan** — detects managers and checks for outdated packages
- **Main Menu** — choose to update, list packages, or uninstall
- **Select Packages** — pick exactly which packages to update or remove
- **Update** — live progress for each manager

### CLI Commands

```sh
# Detect all installed package managers
nxtupdate scan

# List outdated packages across all managers
nxtupdate list

# Update everything
nxtupdate update

# Update only the AI agent CLIs
nxtupdate update --only ai

# Update only one manager
nxtupdate update --only homebrew
nxtupdate update --only node

# Launch TUI explicitly
nxtupdate tui
```

### Options

| Flag | Description |
|---|---|
| `--only <manager>` | Target one manager: `ai`, `tools`, `brew`, `node`, `pip3`, `uv`, `composer`, `cargo`, `softwareupdate` |
| `-d, --dry-run` | Show what would be updated, make no changes |
| `-v, --verbose` | Show live updater output |
| `-y, --yes` | Skip all confirmation prompts |
| `--no-mouse` | Disable mouse support in the TUI |
| `--no-animation` | Disable TUI animations (also `NXTUPDATE_REDUCED_MOTION=1`) |
| `--icons <set>` | `emoji` (default), `nerd` for [Nerd Font](https://www.nerdfonts.com) glyphs, or `ascii` |

### Appearance

The TUI uses a quiet truecolor palette with a single accent colour, and short animations (list reveal, progress, focus) that turn off with `--no-animation` or `NXTUPDATE_REDUCED_MOTION=1`. Set `NXTUPDATE_THEME=light` for a light background (iTerm2 is detected automatically through `COLORFGBG`) and `NXTUPDATE_ICONS=nerd` if your terminal font is a Nerd Font.

---

## Rust / Cargo Notes

Cargo does not natively support listing outdated packages. NxtUpdate uses [`cargo-install-update`](https://github.com/nabijaczleweli/cargo-update) for this. Install it once:

```sh
cargo install cargo-install-update
```

---

## Repository

[https://github.com/The0px/NxtUpdate](https://github.com/The0px/NxtUpdate)

---

## License

MIT © [scorpion7slayer](https://github.com/scorpion7slayer)
