import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  filterPluginRepos,
  needsUpdate,
  parseCliArgs,
  syncCompanionAssets,
  validateRepoName,
} from "../src/updater.mjs";

describe("kockers-updater core", () => {
  it("filters only public active plugin/hook/mcp repos and excludes .github and self", () => {
    const repos = [
      { name: ".github", private: false, archived: false, topics: [] },
      { name: "kockers-updater", private: false, archived: false, topics: ["cli", "antigravity"] },
      { name: "session-map", private: false, archived: false, topics: ["plugin", "mcp", "antigravity"], default_branch: "main" },
      { name: "material-guard", private: false, archived: false, topics: ["plugin", "hook", "rules"], default_branch: "main" },
      { name: "secret-plugin", private: true, archived: false, topics: ["plugin"] },
      { name: "old-plugin", private: false, archived: true, topics: ["plugin"] },
    ];
    assert.deepEqual(filterPluginRepos(repos), [
      { name: "material-guard", defaultBranch: "main" },
      { name: "session-map", defaultBranch: "main" },
    ]);
  });

  it("validates repository names against path traversal", () => {
    assert.equal(validateRepoName("session-map"), "session-map");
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
    const opts = parseCliArgs(["--force", "--dry-run", "--quiet", "--org", "my-org", "--plugins", "session-map, material-guard"]);
    assert.equal(opts.force, true);
    assert.equal(opts.dryRun, true);
    assert.equal(opts.quiet, true);
    assert.equal(opts.org, "my-org");
    assert.deepEqual(opts.plugins, ["session-map", "material-guard"]);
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
});
