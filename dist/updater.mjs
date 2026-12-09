import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const DEFAULT_ORG = "kockers-development";
export const SELF_REPO = "kockers-updater";
export const FALLBACK_PLUGINS = [
  "codebase-memory-guard",
  "context-guard",
  "kockers-craft",
  "material-guard",
  "ru-text-guard",
];

const REPO_NAME_RE = /^[a-zA-Z0-9._-]+$/;

export function getDefaultPaths(homeDir = os.homedir()) {
  return {
    pluginsRoot: path.join(homeDir, ".gemini", "config", "plugins"),
    agentsSkillsDir: path.join(homeDir, ".agents", "skills"),
    agentsToolsDir: path.join(homeDir, ".agents", "tools"),
    configFile: path.join(homeDir, ".gemini", "config", "kockers-updater.json"),
    stateFile: path.join(homeDir, ".gemini", "config", "kockers-updater-state.json"),
    logFile: path.join(homeDir, ".gemini", "logs", "kockers-updater.log"),
  };
}

export function validateRepoName(name) {
  if (typeof name !== "string" || !REPO_NAME_RE.test(name) || name === "." || name === "..") {
    throw new Error(`Недопустимое имя репозитория: ${String(name)}`);
  }
  return name;
}

export function loadJsonFile(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function saveJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function appendLog(logFile, message) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const stamp = new Date().toISOString();
    const line = `[${stamp}] ${message}\n`;
    fs.appendFileSync(logFile, line, "utf8");
    // Keep log file compact (~200 KB max)
    const stat = fs.statSync(logFile);
    if (stat.size > 200_000) {
      const content = fs.readFileSync(logFile, "utf8");
      const trimmed = content.slice(-100_000);
      const nl = trimmed.indexOf("\n");
      fs.writeFileSync(logFile, nl >= 0 ? trimmed.slice(nl + 1) : trimmed, "utf8");
    }
  } catch {
    // Logging must never break updates
  }
}

let cachedGhToken;

export function resolveGitHubToken({ env = process.env, execFileImpl = execFileSync, useCache = true } = {}) {
  const fromEnv = (env.GITHUB_TOKEN || env.GH_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  if (useCache && cachedGhToken !== undefined) return cachedGhToken;

  let token = null;
  try {
    const out = execFileImpl("gh", ["auth", "token"], {
      encoding: "utf8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const trimmed = String(out || "").trim();
    if (trimmed) token = trimmed;
  } catch {
    // gh CLI is optional — ignore if missing or unauthenticated
  }

  if (useCache) cachedGhToken = token;
  return token;
}

export async function fetchJsonWithRetry(
  url,
  { retries = 3, timeoutMs = 12_000, fetchImpl = fetch, token = undefined } = {},
) {
  let activeToken = token !== undefined ? token : resolveGitHubToken();
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        Accept: "application/vnd.github+json",
        "User-Agent": "kockers-updater/1.0",
      };
      if (activeToken) {
        headers.Authorization = `Bearer ${activeToken}`;
      }
      const res = await fetchImpl(url, { headers, signal: controller.signal });
      if (res.status === 401 && activeToken) {
        // Stale or revoked token — retry once without Authorization
        activeToken = null;
        continue;
      }
      if (res.status === 404) {
        return { status: 404, data: null };
      }
      if (res.status === 403 || res.status === 429) {
        const remaining = res.headers?.get?.("x-ratelimit-remaining");
        const isRateLimit = res.status === 429 || remaining === "0";
        const err = new Error(
          isRateLimit
            ? `HTTP ${res.status} (превышен лимит GitHub API): ${url}`
            : `HTTP ${res.status} for ${url}`,
        );
        err.status = res.status;
        err.isRateLimit = isRateLimit;
        throw err;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        throw err;
      }
      return { status: res.status, data: await res.json() };
    } catch (err) {
      lastErr = err;
      if (err?.isRateLimit || attempt >= retries) {
        break;
      }
      await new Promise((r) => setTimeout(r, attempt * 1200));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export function filterPluginRepos(repos) {
  if (!Array.isArray(repos)) return [];
  return repos
    .filter((r) => {
      if (!r || r.private || r.archived || r.disabled) return false;
      const name = String(r.name || "");
      if (!name || name === ".github" || name === SELF_REPO) return false;
      const topics = Array.isArray(r.topics) ? r.topics.map((t) => String(t).toLowerCase()) : [];
      return topics.includes("plugin") || topics.includes("hook") || topics.includes("mcp");
    })
    .map((r) => ({
      name: validateRepoName(r.name),
      defaultBranch: r.default_branch || "main",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function discoverOrgPlugins(org = DEFAULT_ORG, opts = {}) {
  const url = `https://api.github.com/orgs/${org}/repos?type=public&per_page=100`;
  const { data } = await fetchJsonWithRetry(url, opts);
  return filterPluginRepos(data);
}

export async function fetchLatestReleaseViaRedirect(
  org,
  repoName,
  { timeoutMs = 12_000, fetchImpl = fetch } = {},
) {
  validateRepoName(repoName);
  const url = `https://github.com/${org}/${repoName}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      redirect: "manual",
      headers: { "User-Agent": "kockers-updater/1.0" },
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location") || "";
      const match = location.match(/\/releases\/tag\/([^/?#]+)/);
      if (match && match[1]) {
        const tag = decodeURIComponent(match[1]);
        return { kind: "release", ref: tag, version: tag };
      }
      if (/\/releases\/?($|[?#])/.test(location)) {
        return null;
      }
    }
    if (res.status === 404) {
      return null;
    }
    throw new Error(`HTTP ${res.status} for ${url}`);
  } finally {
    clearTimeout(timer);
  }
}

export function fetchBranchHeadViaGit(org, repoName, defaultBranch = "main", { runGitImpl = runGit } = {}) {
  validateRepoName(repoName);
  const repoUrl = `https://github.com/${org}/${repoName}.git`;
  const out = runGitImpl(["ls-remote", "--heads", repoUrl, `refs/heads/${defaultBranch}`]);
  const line = String(out || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  if (!line) return null;
  const sha = line.split(/\s+/)[0];
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return {
    kind: "branch",
    ref: defaultBranch,
    version: `${defaultBranch}@${sha.slice(0, 12)}`,
  };
}

export async function fetchLatestTarget(org, repoName, defaultBranch = "main", opts = {}) {
  validateRepoName(repoName);

  if (opts.trackBranch) {
    try {
      const viaGit = fetchBranchHeadViaGit(org, repoName, defaultBranch, opts);
      if (viaGit) return viaGit;
    } catch {
      // Fallback to REST API commits endpoint below
    }
    const commitUrl = `https://api.github.com/repos/${org}/${repoName}/commits/${defaultBranch}`;
    const commit = await fetchJsonWithRetry(commitUrl, opts);
    const sha = commit.data && commit.data.sha ? String(commit.data.sha).slice(0, 12) : defaultBranch;
    return {
      kind: "branch",
      ref: defaultBranch,
      version: `${defaultBranch}@${sha}`,
    };
  }

  // Prefer rate-limit-free GitHub web redirect + git ls-remote over REST API
  let redirectError = null;
  try {
    const viaRedirect = await fetchLatestReleaseViaRedirect(org, repoName, opts);
    if (viaRedirect) return viaRedirect;
    const viaGit = fetchBranchHeadViaGit(org, repoName, defaultBranch, opts);
    if (viaGit) return viaGit;
  } catch (err) {
    redirectError = err;
  }

  // Fallback to GitHub REST API (supports GITHUB_TOKEN / GH_TOKEN / gh auth token)
  try {
    const relUrl = `https://api.github.com/repos/${org}/${repoName}/releases/latest`;
    const rel = await fetchJsonWithRetry(relUrl, opts);
    if (rel.status === 200 && rel.data && rel.data.tag_name) {
      return {
        kind: "release",
        ref: String(rel.data.tag_name),
        version: String(rel.data.tag_name),
      };
    }
    const commitUrl = `https://api.github.com/repos/${org}/${repoName}/commits/${defaultBranch}`;
    const commit = await fetchJsonWithRetry(commitUrl, opts);
    const sha = commit.data && commit.data.sha ? String(commit.data.sha).slice(0, 12) : defaultBranch;
    return {
      kind: "branch",
      ref: defaultBranch,
      version: `${defaultBranch}@${sha}`,
    };
  } catch (apiErr) {
    // Last resort: resolve branch HEAD via git ls-remote if redirect also failed
    if (redirectError) {
      try {
        const viaGit = fetchBranchHeadViaGit(org, repoName, defaultBranch, opts);
        if (viaGit) return viaGit;
      } catch {
        // Ignore git fallback error and surface API error below
      }
    }
    throw apiErr;
  }
}

export function needsUpdate({ installedVersion, latestVersion, pluginDirExists, hasGitDir, force }) {
  if (force) return true;
  if (!pluginDirExists) return true;
  if (!hasGitDir) return true;
  if (!installedVersion) return true;
  return installedVersion !== latestVersion;
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function syncCompanionAssets(pluginDir, { agentsSkillsDir, agentsToolsDir }) {
  // Mirror plugin skills into ~/.agents/skills so cross-agent tools pick them up
  const skillsDir = path.join(pluginDir, "skills");
  if (fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory()) {
    fs.mkdirSync(agentsSkillsDir, { recursive: true });
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcSkill = path.join(skillsDir, entry.name);
      const destSkill = path.join(agentsSkillsDir, entry.name);
      if (fs.existsSync(destSkill)) {
        fs.rmSync(destSkill, { recursive: true, force: true });
      }
      copyDirRecursive(srcSkill, destSkill);
    }
  }

  // ru-text-guard companion CLI in ~/.agents/tools/ru-text
  const pluginName = path.basename(pluginDir);
  if (pluginName === "ru-text-guard") {
    const checkCjs = path.join(pluginDir, "dist", "check.cjs");
    const libCjs = path.join(pluginDir, "dist", "lib.cjs");
    if (fs.existsSync(checkCjs) && fs.existsSync(libCjs)) {
      const ruToolsDir = path.join(agentsToolsDir, "ru-text");
      fs.mkdirSync(ruToolsDir, { recursive: true });
      fs.copyFileSync(checkCjs, path.join(ruToolsDir, "check.cjs"));
      fs.copyFileSync(libCjs, path.join(ruToolsDir, "lib.cjs"));
    }
  }
}

function runGit(args, { retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return execFileSync("git", args, {
        encoding: "utf8",
        timeout: 45_000,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 1500);
      }
    }
  }
  throw lastErr;
}

export function installOrUpdatePluginRepo({ org, name, target, pluginsRoot, agentsSkillsDir, agentsToolsDir }) {
  validateRepoName(name);
  fs.mkdirSync(pluginsRoot, { recursive: true });
  const pluginDir = path.join(pluginsRoot, name);
  const gitDir = path.join(pluginDir, ".git");
  const repoUrl = `https://github.com/${org}/${name}.git`;

  if (fs.existsSync(gitDir)) {
    if (target.kind === "release") {
      runGit(["-C", pluginDir, "fetch", "--depth", "1", "--tags", "--force", "origin", `refs/tags/${target.ref}:refs/tags/${target.ref}`]);
      runGit(["-C", pluginDir, "checkout", "--force", `tags/${target.ref}`]);
    } else {
      runGit(["-C", pluginDir, "fetch", "--depth", "1", "--force", "origin", `+refs/heads/${target.ref}:refs/remotes/origin/${target.ref}`]);
      runGit(["-C", pluginDir, "checkout", "--force", "-B", target.ref, `origin/${target.ref}`]);
    }
  } else {
    let removed = true;
    if (fs.existsSync(pluginDir)) {
      try {
        fs.rmSync(pluginDir, { recursive: true, force: true });
      } catch {
        // Directory is in use (e.g. running MCP server on Windows) — convert in place
        removed = false;
      }
    }
    if (removed) {
      if (target.kind === "release") {
        runGit(["clone", "--depth", "1", "--branch", target.ref, repoUrl, pluginDir]);
      } else {
        runGit(["clone", "--depth", "1", repoUrl, pluginDir]);
      }
    } else {
      runGit(["-C", pluginDir, "init"]);
      try {
        runGit(["-C", pluginDir, "remote", "add", "origin", repoUrl]);
      } catch {
        runGit(["-C", pluginDir, "remote", "set-url", "origin", repoUrl]);
      }
      runGit(["-C", pluginDir, "fetch", "--depth", "1", "--tags", "--force", "origin", target.ref]);
      runGit(["-C", pluginDir, "checkout", "--force", "FETCH_HEAD"]);
    }
  }

  syncCompanionAssets(pluginDir, { agentsSkillsDir, agentsToolsDir });
  return pluginDir;
}

export function parseCliArgs(argv) {
  const opts = {
    force: false,
    dryRun: false,
    quiet: false,
    trackBranch: false,
    org: DEFAULT_ORG,
    plugins: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--force" || a === "-f") opts.force = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--quiet" || a === "-q") opts.quiet = true;
    else if (a === "--main" || a === "--branch") opts.trackBranch = true;
    else if (a === "--org" && argv[i + 1]) opts.org = argv[++i];
    else if (a === "--plugins" && argv[i + 1]) {
      opts.plugins = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return opts;
}

export async function runUpdate(rawOpts = {}) {
  const paths = rawOpts.paths || getDefaultPaths();
  const config = loadJsonFile(paths.configFile, {});
  const org = rawOpts.org || config.org || DEFAULT_ORG;
  const force = Boolean(rawOpts.force);
  const dryRun = Boolean(rawOpts.dryRun);
  const quiet = Boolean(rawOpts.quiet);
  const trackBranch = Boolean(rawOpts.trackBranch || config.trackBranch);
  const state = loadJsonFile(paths.stateFile, { plugins: {} });
  if (!state.plugins || typeof state.plugins !== "object") {
    state.plugins = {};
  }

  if (!state.discoveredRepos || typeof state.discoveredRepos !== "object") {
    state.discoveredRepos = {};
  }

  const log = (msg) => {
    appendLog(paths.logFile, msg);
    if (!quiet) console.log(msg);
  };

  let repoList;
  const explicit = rawOpts.plugins || (Array.isArray(config.plugins) && config.plugins.length ? config.plugins : null);
  if (explicit) {
    repoList = explicit.map((name) => ({ name: validateRepoName(name), defaultBranch: "main" }));
  } else {
    try {
      repoList = await discoverOrgPlugins(org);
      if (repoList.length > 0) {
        state.discoveredRepos[org] = repoList;
      } else {
        repoList = FALLBACK_PLUGINS.map((name) => ({ name, defaultBranch: "main" }));
      }
    } catch (err) {
      const cached = Array.isArray(state.discoveredRepos[org])
        ? state.discoveredRepos[org].filter((r) => r && typeof r.name === "string")
        : [];
      if (cached.length > 0) {
        log(`Предупреждение: не удалось получить список репозиториев ${org} (${err.message}), использую сохранённый список.`);
        repoList = cached.map((r) => ({
          name: validateRepoName(r.name),
          defaultBranch: r.defaultBranch || "main",
        }));
      } else {
        log(`Предупреждение: не удалось получить список репозиториев ${org} (${err.message}), использую резервный список.`);
        repoList = FALLBACK_PLUGINS.map((name) => ({ name, defaultBranch: "main" }));
      }
    }
  }

  const summary = { updated: [], skipped: [], failed: [] };

  for (const repo of repoList) {
    try {
      const target = await fetchLatestTarget(org, repo.name, repo.defaultBranch, { trackBranch });
      const pluginDir = path.join(paths.pluginsRoot, repo.name);
      const installedVersion = state.plugins[repo.name]?.version || null;
      const shouldUpdate = needsUpdate({
        installedVersion,
        latestVersion: target.version,
        pluginDirExists: fs.existsSync(pluginDir),
        hasGitDir: fs.existsSync(path.join(pluginDir, ".git")),
        force,
      });

      if (!shouldUpdate) {
        summary.skipped.push(`${repo.name}@${target.version}`);
        continue;
      }

      if (dryRun) {
        log(`[dry-run] Требуется обновление: ${repo.name} (${installedVersion || "не установлен"} → ${target.version})`);
        summary.updated.push(`${repo.name}@${target.version}`);
        continue;
      }

      log(`Обновляю ${repo.name}: ${installedVersion || "установка"} → ${target.version}...`);
      installOrUpdatePluginRepo({
        org,
        name: repo.name,
        target,
        pluginsRoot: paths.pluginsRoot,
        agentsSkillsDir: paths.agentsSkillsDir,
        agentsToolsDir: paths.agentsToolsDir,
      });

      state.plugins[repo.name] = {
        version: target.version,
        ref: target.ref,
        kind: target.kind,
        updatedAt: new Date().toISOString(),
      };
      summary.updated.push(`${repo.name}@${target.version}`);
    } catch (err) {
      log(`Ошибка обновления ${repo.name}: ${err.message}`);
      summary.failed.push({ name: repo.name, error: err.message });
    }
  }

  if (!dryRun) {
    state.lastRunAt = new Date().toISOString();
    saveJsonFile(paths.stateFile, state);
  }

  if (summary.updated.length > 0) {
    log(`Готово. Обновлены: ${summary.updated.join(", ")}.`);
  } else if (summary.failed.length === 0) {
    log(`Все плагины актуальны (${summary.skipped.join(", ")}).`);
  }

  return summary;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("updater.mjs")) {
  const opts = parseCliArgs(process.argv.slice(2));
  runUpdate(opts)
    .then((res) => {
      if (res.failed.length > 0 && res.updated.length === 0) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(`kockers-updater: ${err.message}`);
      process.exitCode = 1;
    });
}
