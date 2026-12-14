import type { LatestSource } from "./catalog.ts";
import type { InstallMethod } from "./install-method.ts";
import { exec } from "../../utils/exec.ts";
import { VERSION } from "../../utils/version.ts";
import { extractVersion, isSafePackageName, isSafeVersion } from "../../utils/validate.ts";

const FETCH_TIMEOUT = 5_000;
const MAX_BODY = 8 * 1024 * 1024;

/** Seul HTTPS est accepté : une réponse en clair pourrait être modifiée en chemin. */
export function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export async function fetchText(url: string, accept = "application/json"): Promise<string | null> {
  if (!isHttpsUrl(url)) return null;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
      redirect: "follow",
      headers: { "User-Agent": `nxtupdate/${VERSION}`, Accept: accept },
    });
    // Une redirection vers http:// rendrait la réponse modifiable en chemin.
    if (!response.ok || !isHttpsUrl(response.url)) return null;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_BODY) return null;
    const text = await response.text();
    return text.length > MAX_BODY ? null : text;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const text = await fetchText(url);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function safe(version: unknown): string | null {
  if (typeof version !== "string") return null;
  const trimmed = version.trim().replace(/^v/, "");
  return isSafeVersion(trimmed) ? trimmed : null;
}

export async function npmLatest(name: string): Promise<string | null> {
  if (!isSafePackageName("npm", name)) return null;
  const encoded = name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
  const data = await fetchJson<{ version?: unknown }>(`https://registry.npmjs.org/${encoded}/latest`);
  return safe(data?.version);
}

export async function pypiLatest(name: string): Promise<string | null> {
  if (!isSafePackageName("pypi", name)) return null;
  const data = await fetchJson<{ info?: { version?: unknown } }>(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  return safe(data?.info?.version);
}

export async function githubLatest(repo: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return null;
  const data = await fetchJson<{ tag_name?: unknown }>(`https://api.github.com/repos/${repo}/releases/latest`);
  return typeof data?.tag_name === "string" ? extractVersion(data.tag_name) : null;
}

const CURSOR_BUILD = /downloads\.cursor\.com\/lab\/(\d{4}\.\d{2}\.\d{2}-[0-9a-f]{6,40})\//;

/** Lit la version publiée dans le script d'installation de Cursor, comme du texte : il n'est jamais exécuté. */
export async function cursorLatest(): Promise<string | null> {
  const script = await fetchText("https://cursor.com/install", "text/plain");
  return script?.match(CURSOR_BUILD)?.[1] ?? null;
}

/** Version proposée par la vérification officielle de Cua Driver ; `--no-cache` évite son cache de 20 h. */
export async function cuaDriverLatest(binPath: string | undefined): Promise<string | null> {
  if (!binPath) return null;
  const result = await exec([binPath, "check-update", "--json", "--no-cache"], { timeout: 30_000 });
  // Le code de sortie n'est pas documenté quand une mise à jour existe : seul le JSON fait foi.
  try {
    const data = JSON.parse(result.stdout) as { latest_version?: unknown; error?: unknown };
    return data.error ? null : safe(data.latest_version);
  } catch {
    return null;
  }
}

const STABLE = /^v?\d+(?:\.\d+){1,3}$/;

/** Dernière version stable publiée sur Packagist (le fichier p2 ne liste que les versions taguées, la plus récente d'abord). */
export async function packagistLatest(name: string): Promise<string | null> {
  if (!isSafePackageName("composer", name)) return null;
  const data = await fetchJson<{ packages?: Record<string, { version?: unknown }[]> }>(`https://repo.packagist.org/p2/${name}.json`);
  const versions = data?.packages?.[name] ?? [];
  const stable = versions.find((entry) => typeof entry.version === "string" && STABLE.test(entry.version));
  return safe(stable?.version);
}

const BREW_ENV = { HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ENV_HINTS: "1" };
const brewBatches = new Map<boolean, Map<string, ((version: string | null) => void)[]>>();

/** Regroupe les demandes faites dans le même tour en un seul `brew info` : chaque appel coûte environ une seconde. */
function brewLatest(name: string, cask: boolean): Promise<string | null> {
  if (!isSafePackageName("brew", name)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let batch = brewBatches.get(cask);
    if (!batch) {
      batch = new Map();
      brewBatches.set(cask, batch);
      setTimeout(() => {
        brewBatches.delete(cask);
        void flushBrew([...batch!.entries()], cask);
      }, 0);
    }
    batch.set(name, [...(batch.get(name) ?? []), resolve]);
  });
}

async function flushBrew(entries: [string, ((version: string | null) => void)[]][], cask: boolean): Promise<void> {
  const versions = new Map<string, string | null>();
  try {
    const names = entries.map(([name]) => name);
    const result = await exec(["brew", "info", "--json=v2", cask ? "--cask" : "--formula", ...names], { timeout: 30_000, env: BREW_ENV });
    if (result.exitCode === 0) {
      const data = JSON.parse(result.stdout) as {
        formulae?: { name?: unknown; versions?: { stable?: unknown } }[];
        casks?: { token?: unknown; version?: unknown }[];
      };
      const rows = cask
        ? (data.casks ?? []).map((item) => [item.token, item.version] as const)
        : (data.formulae ?? []).map((item) => [item.name, item.versions?.stable] as const);
      for (const [name, raw] of rows) {
        if (typeof name === "string" && typeof raw === "string") versions.set(name, extractVersion(raw.split(",")[0] ?? ""));
      }
    }
  } catch {
    // Version inconnue : l'agent reste listé comme non vérifié.
  }
  for (const [name, resolvers] of entries) for (const resolve of resolvers) resolve(versions.get(name) ?? null);
}

/** `binPath` n'est exécuté que pour une installation native dont la source est le binaire lui-même. */
export async function fetchLatestVersion(method: InstallMethod, source?: LatestSource, binPath?: string): Promise<string | null> {
  switch (method.kind) {
    case "brew-cask": return brewLatest(method.name, true);
    case "brew-formula": return brewLatest(method.name, false);
    case "npm":
    case "bun":
    case "pnpm":
    case "yarn":
    case "volta": return npmLatest(method.name);
    case "composer": return packagistLatest(method.name);
    case "uv":
    case "pipx": return pypiLatest(method.name);
    case "native": break;
  }
  switch (source?.type) {
    case "npm": return npmLatest(source.package);
    case "pypi": return pypiLatest(source.package);
    case "github": return githubLatest(source.repo);
    case "packagist": return packagistLatest(source.package);
    case "cursor": return cursorLatest();
    case "text": return safe((await fetchText(source.url, "text/plain"))?.trim());
    case "cua-driver": return cuaDriverLatest(binPath);
    default: return null;
  }
}
