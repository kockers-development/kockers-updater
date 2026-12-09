import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  fetchBranchHeadViaGit,
  fetchJsonWithRetry,
  fetchLatestReleaseViaRedirect,
  fetchLatestTarget,
  filterPluginRepos,
  needsUpdate,
  parseCliArgs,
  resolveGitHubToken,
  syncCompanionAssets,
  validateRepoName,
} from "../src/updater.mjs";

describe("kockers-updater core", () => {
  it("filters only public active plugin/hook/mcp repos and excludes .github and self", () => {
    const repos = [
      { name: ".github", private: false, archived: false, topics: [] },
      { name: "kockers-updater", private: false, archived: false, topics: ["cli", "antigravity"] },
      { name: "kockers-craft", private: false, archived: false, topics: ["plugin", "mcp", "antigravity"], default_branch: "main" },
      { name: "material-guard", private: false, archived: false, topics: ["plugin", "hook", "rules"], default_branch: "main" },
      { name: "secret-plugin", private: true, archived: false, topics: ["plugin"] },
      { name: "old-plugin", private: false, archived: true, topics: ["plugin"] },
    ];
    assert.deepEqual(filterPluginRepos(repos), [
      { name: "kockers-craft", defaultBranch: "main" },
      { name: "material-guard", defaultBranch: "main" },
    ]);
  });

  it("validates repository names against path traversal", () => {
    assert.equal(validateRepoName("kockers-craft"), "kockers-craft");
    assert.throws(() => validateRepoName("../evil"));
    assert.throws(() => validateRepoName("a/b"));
    assert.throws(() => validateRepoName(""));
  });

  it("decides accurately when update is required", () => {
    assert.equal(
      needsUpdate({ installedVersion: "v1.0.0", latestVersion: "v1.0.0", pluginDirExists: true, hasGitDir: true, force: false }),
      false,
    );
    assert.equal(
      needsUpdate({ installedVersion: "v1.0.0", latestVersion: "v1.1.0", pluginDirExists: true, hasGitDir: true, force: false }),
      true,
    );
    assert.equal(
      needsUpdate({ installedVersion: "v1.0.0", latestVersion: "v1.0.0", pluginDirExists: true, hasGitDir: false, force: false }),
      true,
    );
    assert.equal(
      needsUpdate({ installedVersion: "v1.0.0", latestVersion: "v1.0.0", pluginDirExists: false, hasGitDir: false, force: false }),
      true,
    );
    assert.equal(
      needsUpdate({ installedVersion: "v1.0.0", latestVersion: "v1.0.0", pluginDirExists: true, hasGitDir: true, force: true }),
      true,
    );
  });

  it("parses CLI arguments cleanly", () => {
    const opts = parseCliArgs(["--force", "--dry-run", "--quiet", "--main", "--org", "my-org", "--plugins", "kockers-craft, material-guard"]);
    assert.equal(opts.force, true);
    assert.equal(opts.dryRun, true);
    assert.equal(opts.quiet, true);
    assert.equal(opts.trackBranch, true);
    assert.equal(opts.org, "my-org");
    assert.deepEqual(opts.plugins, ["kockers-craft", "material-guard"]);
  });

  it("mirrors skills and ru-text-guard tools into companion directories", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kockers-updater-test-"));
    try {
      const pluginDir = path.join(tmp, "ru-text-guard");
      const agentsSkillsDir = path.join(tmp, "agents", "skills");
      const agentsToolsDir = path.join(tmp, "agents", "tools");

      fs.mkdirSync(path.join(pluginDir, "skills", "ru-text"), { recursive: true });
      fs.writeFileSync(path.join(pluginDir, "skills", "ru-text", "SKILL.md"), "# ru-text\n", "utf8");
      fs.mkdirSync(path.join(pluginDir, "dist"), { recursive: true });
      fs.writeFileSync(path.join(pluginDir, "dist", "check.cjs"), "// check\n", "utf8");
      fs.writeFileSync(path.join(pluginDir, "dist", "lib.cjs"), "// lib\n", "utf8");

      syncCompanionAssets(pluginDir, { agentsSkillsDir, agentsToolsDir });

      assert.equal(fs.existsSync(path.join(agentsSkillsDir, "ru-text", "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(agentsToolsDir, "ru-text", "check.cjs")), true);
      assert.equal(fs.existsSync(path.join(agentsToolsDir, "ru-text", "lib.cjs")), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("resolves GitHub token from env or gh CLI fallback", () => {
    assert.equal(
      resolveGitHubToken({ env: { GITHUB_TOKEN: "tok-1", GH_TOKEN: "tok-2" }, useCache: false }),
      "tok-1",
    );
    assert.equal(
      resolveGitHubToken({ env: { GH_TOKEN: "tok-2" }, useCache: false }),
      "tok-2",
    );
    assert.equal(
      resolveGitHubToken({
        env: {},
        execFileImpl: () => "gho_from_cli\n",
        useCache: false,
      }),
      "gho_from_cli",
    );
    assert.equal(
      resolveGitHubToken({
        env: {},
        execFileImpl: () => {
          throw new Error("gh not found");
        },
        useCache: false,
      }),
      null,
    );
  });

  it("stops retrying immediately on GitHub API 403 rate limit and retries once without token on 401", async () => {
    let rateLimitCalls = 0;
    await assert.rejects(
      () =>
        fetchJsonWithRetry("https://api.github.com/orgs/kockers-development/repos", {
          retries: 3,
          token: null,
          fetchImpl: async () => {
            rateLimitCalls += 1;
            return {
              ok: false,
              status: 403,
              headers: new Headers({ "x-ratelimit-remaining": "0" }),
            };
          },
        }),
      (err) => err.isRateLimit === true && err.status === 403,
    );
    assert.equal(rateLimitCalls, 1);

    const seenAuth = [];
    const res = await fetchJsonWithRetry("https://api.github.com/orgs/kockers-development/repos", {
      retries: 3,
      token: "stale-token",
      fetchImpl: async (_url, { headers }) => {
        seenAuth.push(headers.Authorization || null);
        if (headers.Authorization) {
          return { ok: false, status: 401, headers: new Headers() };
        }
        return { ok: true, status: 200, headers: new Headers(), json: async () => [{ name: "kockers-craft" }] };
      },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(seenAuth, ["Bearer stale-token", null]);
  });

  it("resolves latest release via web redirect without hitting GitHub REST API", async () => {
    const rel = await fetchLatestReleaseViaRedirect("kockers-development", "kockers-craft", {
      fetchImpl: async () => ({
        status: 302,
        headers: new Headers({
          location: "https://github.com/kockers-development/kockers-craft/releases/tag/v1.2.3",
        }),
      }),
    });
    assert.deepEqual(rel, { kind: "release", ref: "v1.2.3", version: "v1.2.3" });

    const noRel = await fetchLatestReleaseViaRedirect("kockers-development", "kockers-craft", {
      fetchImpl: async () => ({
        status: 302,
        headers: new Headers({
          location: "https://github.com/kockers-development/kockers-craft/releases",
        }),
      }),
    });
    assert.equal(noRel, null);
  });

  it("resolves branch HEAD via git ls-remote when repository has no releases", async () => {
    const head = fetchBranchHeadViaGit("kockers-development", "kockers-craft", "main", {
      runGitImpl: () => "c55926b21e50fc6ef2cd230cad15fdb0f6b8e846\trefs/heads/main\n",
    });
    assert.deepEqual(head, { kind: "branch", ref: "main", version: "main@c55926b21e50" });

    const target = await fetchLatestTarget("kockers-development", "kockers-craft", "main", {
      fetchImpl: async (url) => {
        if (url.startsWith("https://api.github.com/")) {
          throw new Error("Should not call api.github.com when redirect/git succeeds");
        }
        return {
          status: 302,
          headers: new Headers({
            location: "https://github.com/kockers-development/kockers-craft/releases",
          }),
        };
      },
      runGitImpl: () => "abcdef1234567890abcdef1234567890abcdef12\trefs/heads/main\n",
    });
    assert.deepEqual(target, { kind: "branch", ref: "main", version: "main@abcdef123456" });
  });
});
