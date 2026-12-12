/* oxlint-disable effecttsgo/node-builtin-import -- tests exercise real git/fs fixture directories */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { saveAgent } from "../agents/store.ts";
import {
  assertValidSourceUrl,
  normalizeAndValidateCategory,
  parseSourceUrlMetadata,
  sanitizeSlug,
} from "./config.ts";
import { ensureSkillsGitRepo, resolveSourceMirrorDir, runGit } from "./git.ts";
import {
  addSource,
  discoverSkillSets,
  loadLibrarySnapshot,
  parseLockfilePayload,
  removeSource,
} from "./library.ts";
import {
  PersonalSkillValidationError,
  prepareThreadPersonalOverlay,
  validateAndResolveSkillSets,
} from "./overlay.ts";
import { listEffectiveOverlaySnapshots, setThreadSelection } from "./stateStore.ts";
import { ensureUnifyWorkspace, readGlobalPrompt, writeGlobalPrompt } from "./workspace.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const tempDirs: Array<string> = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

async function createUpstreamFixtureRepo(repoName = "fixture-repo"): Promise<string> {
  const parentDir = await makeTempDir("t3-skills-upstream-");
  const repoDir = NodePath.join(parentDir, repoName);
  await NodeFSP.mkdir(repoDir, { recursive: true });
  await runGit(repoDir, ["init"]);
  await runGit(repoDir, ["config", "user.name", "Fixture"]);
  await runGit(repoDir, ["config", "user.email", "fixture@local"]);
  await NodeFSP.mkdir(NodePath.join(repoDir, "skills", "alpha"), { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(repoDir, "skills", "alpha", "SKILL.md"),
    "---\ndescription: Alpha skill\n---\n\n# Alpha v1\n",
    "utf8",
  );
  await NodeFSP.writeFile(NodePath.join(repoDir, "README.md"), "# Upstream README v1\n", "utf8");
  await runGit(repoDir, ["add", "."]);
  await runGit(repoDir, ["commit", "--no-verify", "-m", "init"]);
  return repoDir;
}

describe("personal curated skills engine", () => {
  it("clones sources into filesystem categories, auto-pins initial HEAD, reconciles disk moves, and deletes cleanly", async () => {
    const repoRoot = await createUpstreamFixtureRepo("alpha-skills");
    const repoCat = await createUpstreamFixtureRepo("playwright-cli");
    const unifyDir = await makeTempDir("t3-unify-home-");
    const skillsDir = NodePath.join(unifyDir, "skills");

    const addedRoot = await addSource(skillsDir, {
      url: repoRoot,
      category: null,
      allowLocalPaths: true,
    });
    expect(addedRoot.source.id).toBe("alpha-skills");
    expect(addedRoot.source.category).toBeNull();
    expect(addedRoot.source.relativePath).toBe("alpha-skills");
    expect(addedRoot.headSha).toMatch(/^[0-9a-f]{40}$/);

    const addedCat = await addSource(skillsDir, {
      url: repoCat,
      category: "Testing",
      allowLocalPaths: true,
    });
    expect(addedCat.source.id).toBe("playwright-cli");
    expect(addedCat.source.category).toBe("testing");
    expect(addedCat.source.relativePath).toBe("testing/playwright-cli");

    expect(resolveSourceMirrorDir(skillsDir, addedCat.source)).toBe(
      NodePath.join(skillsDir, "raw", "testing", "playwright-cli"),
    );

    const snapshot = await loadLibrarySnapshot(skillsDir, unifyDir);
    expect(snapshot.issues).toEqual([]);
    expect(snapshot.categories).toEqual(["testing"]);
    expect(snapshot.sources.map((s) => s.source.relativePath)).toEqual([
      "alpha-skills",
      "testing/playwright-cli",
    ]);
    // Initial HEAD is auto-pinned in .sync-lock.json.
    expect(snapshot.sources[0]?.reviewedSha).toBe(addedRoot.headSha);
    expect(snapshot.sources[1]?.reviewedSha).toBe(addedCat.headSha);

    // Moving a mirror directly on disk is reflected immediately as filesystem truth.
    const movedDir = NodePath.join(skillsDir, "raw", "core", "alpha-skills");
    await NodeFSP.mkdir(NodePath.dirname(movedDir), { recursive: true });
    await NodeFSP.rename(NodePath.join(skillsDir, "raw", "alpha-skills"), movedDir);

    const afterMove = await loadLibrarySnapshot(skillsDir, unifyDir);
    expect(afterMove.categories).toEqual(["core", "testing"]);
    expect(afterMove.sources.find((s) => s.source.id === "alpha-skills")?.source.category).toBe(
      "core",
    );

    // Deleting removes mirror, prunes empty category dir, and updates sources.json / .sync-lock.json.
    expect(await removeSource(skillsDir, "playwright-cli")).toBe(true);
    await expect(NodeFSP.access(NodePath.join(skillsDir, "raw", "testing"))).rejects.toThrow();

    const afterRemove = await loadLibrarySnapshot(skillsDir, unifyDir);
    expect(afterRemove.sources.map((s) => s.source.id)).toEqual(["alpha-skills"]);
  });

  it("parses GitHub shorthand, HTTPS/SSH URLs, and unwraps legacy lockfiles without warnings", () => {
    const fromHttps = parseSourceUrlMetadata("https://github.com/anthropics/skills");
    expect(fromHttps).toEqual({
      url: "https://github.com/anthropics/skills",
      name: "anthropics/skills",
      id: "anthropics-skills",
      folderName: "anthropics-skills",
    });

    const fromShorthand = parseSourceUrlMetadata("microsoft/playwright-cli");
    expect(fromShorthand).toEqual({
      url: "https://github.com/microsoft/playwright-cli",
      name: "microsoft/playwright-cli",
      id: "microsoft-playwright-cli",
      folderName: "microsoft-playwright-cli",
    });

    const legacyLock = parseLockfilePayload(
      JSON.stringify({ version: 1, sources: {} }),
      "/tmp/.sync-lock.json",
    );
    expect(legacyLock.issues).toEqual([]);
    expect(legacyLock.lockfile).toEqual({});

    const clonePyLock = parseLockfilePayload(
      JSON.stringify({
        "anthropics/skills": {
          reviewed: "e4bb5d960d87126ff3b3a8af1a104b7db67560ba",
        },
        sources: {
          reviewed: "0123456789abcdef0123456789abcdef01234567",
        },
      }),
      "/tmp/.sync-lock.json",
    );
    expect(clonePyLock.issues).toEqual([]);
    expect(clonePyLock.lockfile["anthropics/skills"]?.reviewed).toBe(
      "e4bb5d960d87126ff3b3a8af1a104b7db67560ba",
    );
    expect(clonePyLock.lockfile.sources?.reviewed).toBe("0123456789abcdef0123456789abcdef01234567");
  });

  it("blocks git option injection, traversal categories/slugs, and symlink escapes", async () => {
    expect(sanitizeSlug("..")).toBe("");
    expect(sanitizeSlug(".")).toBe("");
    expect(sanitizeSlug("...hidden")).toBe("hidden");

    expect(() => normalizeAndValidateCategory("../escape")).toThrow(/Invalid category/i);
    expect(() => normalizeAndValidateCategory("a/b")).toThrow(/Invalid category/i);
    expect(() => normalizeAndValidateCategory("--flag")).toThrow(/Invalid category/i);
    expect(normalizeAndValidateCategory("  Testing  ")).toBe("testing");

    expect(() => assertValidSourceUrl("ext::sh -c id", { allowLocalPaths: true })).toThrow();
    expect(() => assertValidSourceUrl("--upload-pack=id", { allowLocalPaths: true })).toThrow();
    expect(() => assertValidSourceUrl("file:///etc/passwd", { allowLocalPaths: false })).toThrow();
    expect(
      assertValidSourceUrl("https://github.com/owner/repo.git", { allowLocalPaths: false }),
    ).toBe("https://github.com/owner/repo.git");

    const skillsDir = await makeTempDir("t3-skills-sec-");
    const outsideSecretDir = await makeTempDir("t3-skills-outside-");
    const secretFile = NodePath.join(outsideSecretDir, "secret.txt");
    await NodeFSP.writeFile(secretFile, "TOP_SECRET_CONTENT", "utf8");

    await ensureSkillsGitRepo(skillsDir);
    const setDir = NodePath.join(skillsDir, "collections", "escape-set");
    await NodeFSP.mkdir(setDir, { recursive: true });
    await NodeFSP.symlink(secretFile, NodePath.join(setDir, "rules.md"));

    const { issues } = await discoverSkillSets(skillsDir);
    expect(issues.some((issue) => issue.message.includes("outside skillsDir"))).toBe(true);
  });

  it("degrades gracefully on corrupt JSON without overwriting it on mutation", async () => {
    const skillsDir = await makeTempDir("t3-skills-resilient-");
    await ensureSkillsGitRepo(skillsDir);
    await NodeFSP.writeFile(NodePath.join(skillsDir, "sources.json"), "{ invalid json", "utf8");

    const validSkill = NodePath.join(
      skillsDir,
      "collections",
      "good-set",
      "skills",
      "clean",
      "SKILL.md",
    );
    await NodeFSP.mkdir(NodePath.dirname(validSkill), { recursive: true });
    await NodeFSP.writeFile(validSkill, "# Clean Skill\n", "utf8");

    const brokenSkillDir = NodePath.join(
      skillsDir,
      "collections",
      "good-set",
      "skills",
      "missing-md",
    );
    await NodeFSP.mkdir(brokenSkillDir, { recursive: true });

    const snapshot = await loadLibrarySnapshot(skillsDir);
    expect(snapshot.skillSets.map((s) => s.name)).toEqual(["good-set"]);
    expect(snapshot.skillSets[0]?.skills.map((s) => s.name)).toEqual(["clean"]);
    expect(snapshot.issues.length).toBeGreaterThanOrEqual(2);

    await expect(
      addSource(skillsDir, {
        url: "https://github.com/owner/repo.git",
        allowLocalPaths: false,
      }),
    ).rejects.toThrow(/validation errors/i);
    expect(await NodeFSP.readFile(NodePath.join(skillsDir, "sources.json"), "utf8")).toBe(
      "{ invalid json",
    );
  });

  it("validates missing sets and colliding skill names before spawn", async () => {
    const skillsDir = await makeTempDir("t3-skills-validate-");
    await ensureSkillsGitRepo(skillsDir);

    for (const setName of ["set-a", "set-b"]) {
      const skillFile = NodePath.join(
        skillsDir,
        "collections",
        setName,
        "skills",
        "dup",
        "SKILL.md",
      );
      await NodeFSP.mkdir(NodePath.dirname(skillFile), { recursive: true });
      await NodeFSP.writeFile(skillFile, `# ${setName} dup\n`, "utf8");
    }

    await expect(validateAndResolveSkillSets(skillsDir, ["nonexistent"])).rejects.toThrow(
      PersonalSkillValidationError,
    );
    await expect(validateAndResolveSkillSets(skillsDir, ["set-a", "set-b"])).rejects.toThrow(
      /collision/i,
    );
  });

  it("scaffolds ~/.unify workspace and runs generated scripts/sources.py end-to-end", async () => {
    const unifyDir = await makeTempDir("t3-unify-script-");
    const skillsDir = NodePath.join(unifyDir, "skills");
    const agentsDir = NodePath.join(unifyDir, "agents");
    const upstreamRepo = await createUpstreamFixtureRepo("sample-skills");

    const info = await ensureUnifyWorkspace({ unifyDir, skillsDir, agentsDir });
    expect(info.projectTitle).toBe("unify");

    const scriptPath = NodePath.join(unifyDir, "scripts", "sources.py");
    const agentsMd = await NodeFSP.readFile(NodePath.join(unifyDir, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("sources.py");
    expect(agentsMd).toContain("skills/raw/");

    const env = {
      ...globalThis.process.env,
      UNIFY_HOME: unifyDir,
      UNIFY_SKILLS_DIR: skillsDir,
      UNIFY_AGENTS_DIR: agentsDir,
    };

    await execFileAsync("python3", [scriptPath, "add", upstreamRepo, "--category", "qa"], {
      cwd: unifyDir,
      env,
    });
    expect(
      await NodeFSP.stat(NodePath.join(skillsDir, "raw", "qa", "sample-skills", ".git")),
    ).toBeTruthy();

    // Dot-prefixed watched paths (e.g. .agents/rules) must keep their leading dot.
    await execFileAsync(
      "python3",
      [scriptPath, "watch", "sample-skills", ".agents/rules", "skills"],
      {
        cwd: unifyDir,
        env,
      },
    );
    const sourcesAfterWatch = JSON.parse(
      await NodeFSP.readFile(NodePath.join(skillsDir, "sources.json"), "utf8"),
    ) as Array<{ id: string; watchedPaths: Array<string> }>;
    expect(sourcesAfterWatch[0]?.watchedPaths).toEqual([".agents/rules", "skills"]);

    // Corrupt .sync-lock.json must fail closed without overwriting.
    await NodeFSP.writeFile(NodePath.join(skillsDir, ".sync-lock.json"), "[]\n", "utf8");
    await expect(
      execFileAsync("python3", [scriptPath, "pin", "sample-skills"], { cwd: unifyDir, env }),
    ).rejects.toThrow();
    expect(await NodeFSP.readFile(NodePath.join(skillsDir, ".sync-lock.json"), "utf8")).toBe(
      "[]\n",
    );
    await NodeFSP.writeFile(NodePath.join(skillsDir, ".sync-lock.json"), "{}\n", "utf8");
    await execFileAsync("python3", [scriptPath, "pin", "sample-skills"], { cwd: unifyDir, env });

    await NodeFSP.writeFile(
      NodePath.join(upstreamRepo, "skills", "alpha", "SKILL.md"),
      "---\ndescription: Alpha skill\n---\n\n# Alpha v2\n",
      "utf8",
    );
    await runGit(upstreamRepo, ["add", "skills/alpha/SKILL.md"]);
    await runGit(upstreamRepo, ["commit", "--no-verify", "-m", "feat: alpha v2"]);

    const syncOut = await execFileAsync("python3", [scriptPath, "sync"], { cwd: unifyDir, env });
    expect(syncOut.stdout).toContain("skills/alpha/SKILL.md");
    expect(syncOut.stdout).toContain("feat: alpha v2");

    await execFileAsync("python3", [scriptPath, "pin", "sample-skills"], { cwd: unifyDir, env });
    const statusOut = await execFileAsync("python3", [scriptPath, "status"], {
      cwd: unifyDir,
      env,
    });
    expect(statusOut.stdout).toContain("unchanged since reviewed");

    await execFileAsync("python3", [scriptPath, "move", "sample-skills", "--root"], {
      cwd: unifyDir,
      env,
    });
    expect(
      await NodeFSP.stat(NodePath.join(skillsDir, "raw", "sample-skills", ".git")),
    ).toBeTruthy();

    await execFileAsync("python3", [scriptPath, "remove", "sample-skills"], {
      cwd: unifyDir,
      env,
    });
    await expect(
      NodeFSP.access(NodePath.join(skillsDir, "raw", "sample-skills")),
    ).rejects.toThrow();
  });

  it("composes 4-layer instructions from global.md for normal threads and injects locked Maintainer contract for unify threads", async () => {
    const unifyDir = await makeTempDir("t3-unify-ovl-");
    const skillsDir = NodePath.join(unifyDir, "skills");
    const agentsDir = NodePath.join(unifyDir, "agents");
    const stateDir = await makeTempDir("t3-skills-ovl-state-");
    const workspaceRoot = await makeTempDir("t3-skills-workspace-");
    const worktreeDir = await makeTempDir("t3-skills-worktree-");

    await ensureUnifyWorkspace({ unifyDir, skillsDir, agentsDir });
    const savedPrompt = await writeGlobalPrompt("ARCH_LINUX_TOOLS_RULE_1", unifyDir);
    expect((await readGlobalPrompt(unifyDir)).content).toBe("ARCH_LINUX_TOOLS_RULE_1\n");
    await NodeFSP.writeFile(NodePath.join(workspaceRoot, "AGENTS.md"), "WORKSPACE_RULE_2", "utf8");

    const setDir = NodePath.join(skillsDir, "collections", "review");
    await NodeFSP.mkdir(NodePath.join(setDir, "skills", "code-review"), { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(setDir, "skills", "code-review", "SKILL.md"),
      "---\ndescription: Code review\n---\n# Code Review\n",
      "utf8",
    );
    await NodeFSP.writeFile(NodePath.join(setDir, "rules.md"), "SKILLSET_RULE_3", "utf8");

    const agent = await saveAgent(agentsDir, {
      name: "Reviewer",
      skillSets: ["review"],
      roleInstructions: "AGENT_RULE_4",
    });
    await setThreadSelection(stateDir, {
      threadId: "thread-1",
      agentId: agent.id,
      skillSets: ["review"],
      skillSetsCustomized: true,
    });

    const staged = await prepareThreadPersonalOverlay({
      stateDir,
      unifyDir,
      skillsDir,
      agentsDir,
      globalPromptPath: savedPrompt.filePath,
      threadId: "thread-1",
      providerSessionId: "sess-1",
      driver: "claudeAgent",
      cwd: worktreeDir,
      workspaceRootDir: workspaceRoot,
    });

    expect(staged).not.toBeNull();
    const { overlay, snapshot, recordSnapshot, cleanup } = staged!;

    // Normal coding thread receives global.md, never the unify Maintainer contract.
    expect(overlay.renderedInstructions).not.toContain("HARD SCOPE & BOUNDARIES");
    const idx1 = overlay.renderedInstructions.indexOf("ARCH_LINUX_TOOLS_RULE_1");
    const idx2 = overlay.renderedInstructions.indexOf("WORKSPACE_RULE_2");
    const idx3 = overlay.renderedInstructions.indexOf("SKILLSET_RULE_3");
    const idx4 = overlay.renderedInstructions.indexOf("AGENT_RULE_4");
    expect(idx1).toBeGreaterThanOrEqual(0);
    expect(idx2).toBeGreaterThan(idx1);
    expect(idx3).toBeGreaterThan(idx2);
    expect(idx4).toBeGreaterThan(idx3);

    expect(overlay.workspaceDir).toBe(workspaceRoot);
    expect(overlay.stagedSkillsDir).toBeTruthy();
    expect(overlay.skillRoots.length).toBe(1);

    const agySkillsJson = JSON.parse(
      await NodeFSP.readFile(NodePath.join(overlay.tempDir, ".agents", "skills.json"), "utf8"),
    ) as { entries: Array<{ path: string }> };
    expect(agySkillsJson.entries).toEqual([{ path: ".agents/skills" }]);

    expect(await NodeFSP.readdir(worktreeDir)).toEqual([]);

    expect(await listEffectiveOverlaySnapshots(stateDir, "thread-1")).toEqual([]);
    await recordSnapshot();

    const snapshots = await listEffectiveOverlaySnapshots(stateDir, "thread-1");
    expect(snapshots.length).toBe(1);
    expect(snapshots[0]?.overlayId).toBe(snapshot.overlayId);
    expect(snapshots[0]?.agentId).toBe(agent.id);
    expect(snapshots[0]?.agentName).toBe("Reviewer");
    expect(snapshots[0]?.instructionLayers.map((l) => l.layer)).toEqual([
      "global",
      "workspace",
      "skill-set",
      "agent",
    ]);

    const tempDirPath = overlay.tempDir;
    await cleanup();
    await expect(NodeFSP.access(tempDirPath)).rejects.toThrow();

    // Maintainer thread running in unifyDir automatically gets locked Maintainer contract + built-in skill.
    const maintainerStaged = await prepareThreadPersonalOverlay({
      stateDir,
      unifyDir,
      skillsDir,
      agentsDir,
      threadId: "thread-maintainer",
      providerSessionId: "sess-m1",
      driver: "codex",
      cwd: unifyDir,
    });
    expect(maintainerStaged).not.toBeNull();
    try {
      expect(maintainerStaged!.overlay.renderedInstructions).toContain("HARD SCOPE & BOUNDARIES");
      expect(maintainerStaged!.overlay.renderedInstructions).toContain("ARCH_LINUX_TOOLS_RULE_1");
      expect(maintainerStaged!.overlay.skillNames).toContain("unify-maintainer");
      expect(maintainerStaged!.snapshot.instructionLayers.map((l) => l.layer)).toEqual([
        "maintainer",
        "global",
      ]);
      await maintainerStaged!.recordSnapshot();
      const persistedMaintainer = await listEffectiveOverlaySnapshots(
        stateDir,
        "thread-maintainer",
      );
      expect(persistedMaintainer[0]?.instructionLayers.map((l) => l.layer)).toEqual([
        "maintainer",
        "global",
      ]);
    } finally {
      await maintainerStaged!.cleanup();
    }

    // Symlinked global.md pointing outside unifyDir must be rejected rather than injected.
    const externalSecretDir = await makeTempDir("t3-secret-global-");
    const secretFile = NodePath.join(externalSecretDir, "secret.md");
    await NodeFSP.writeFile(secretFile, "DO_NOT_LEAK_GLOBAL", "utf8");
    const symlinkGlobalPath = NodePath.join(unifyDir, "global-link.md");
    await NodeFSP.symlink(secretFile, symlinkGlobalPath);
    const symlinkStaged = await prepareThreadPersonalOverlay({
      stateDir,
      unifyDir,
      skillsDir,
      agentsDir,
      globalPromptPath: symlinkGlobalPath,
      threadId: "thread-symlink",
      providerSessionId: "sess-s1",
      driver: "codex",
      cwd: workspaceRoot,
    });
    expect(symlinkStaged).not.toBeNull();
    try {
      expect(symlinkStaged!.overlay.renderedInstructions).not.toContain("DO_NOT_LEAK_GLOBAL");
      expect(symlinkStaged!.snapshot.warnings.some((warning) => warning.includes("symlinks"))).toBe(
        true,
      );
    } finally {
      await symlinkStaged!.cleanup();
    }
  });
});
