/* oxlint-disable effecttsgo/node-builtin-import -- tests exercise real git/fs fixture directories */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { saveAgent } from "../agents/store.ts";
import { assertValidSourceUrl, sanitizeSlug } from "./config.ts";
import {
  commitCuratedChanges,
  computeWatchedPathDiff,
  ensureSkillsGitRepo,
  getCuratedGitStatus,
  resolveSourceMirrorDir,
  revertCuratedChanges,
  runGit,
} from "./git.ts";
import {
  discoverSkillSets,
  loadLibrarySnapshot,
  pinSourceById,
  syncSourceById,
  upsertSource,
} from "./library.ts";
import {
  LOCKED_MAINTAINER_INSTRUCTIONS,
  MAINTAINER_CLI_DESCRIPTORS,
  buildMaintainerLaunchSpec,
} from "./maintainer.ts";
import {
  PersonalSkillValidationError,
  prepareThreadPersonalOverlay,
  validateAndResolveSkillSets,
} from "./overlay.ts";
import { listEffectiveOverlaySnapshots, setThreadSelection } from "./stateStore.ts";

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

async function createUpstreamFixtureRepo(): Promise<string> {
  const repoDir = await makeTempDir("t3-skills-upstream-");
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
  it("syncs deterministically with watched-path filtering, isolated mirrors, and lockfile pinning", async () => {
    const upstreamRepo = await createUpstreamFixtureRepo();
    const skillsDir = await makeTempDir("t3-skills-lib-");

    const srcA = await upsertSource(skillsDir, {
      id: "fixture-a",
      name: "Fixture A",
      url: upstreamRepo,
      watchedPaths: ["skills/"],
    });
    const srcB = await upsertSource(skillsDir, {
      id: "fixture-b",
      name: "Fixture B",
      url: upstreamRepo,
      watchedPaths: ["README.md"],
    });
    expect(resolveSourceMirrorDir(skillsDir, srcA)).not.toBe(
      resolveSourceMirrorDir(skillsDir, srcB),
    );

    const firstSync = await syncSourceById(skillsDir, "fixture-a");
    expect(firstSync.error).toBeNull();
    expect(firstSync.headSha).toBeTruthy();
    expect(firstSync.hasChanges).toBe(true);
    expect(firstSync.changedFiles.map((f) => f.path)).toEqual(["skills/alpha/SKILL.md"]);

    await pinSourceById(skillsDir, "fixture-a");
    const afterPin = await syncSourceById(skillsDir, "fixture-a");
    expect(afterPin.hasChanges).toBe(false);
    expect(afterPin.changedFiles).toEqual([]);

    await NodeFSP.writeFile(
      NodePath.join(upstreamRepo, "README.md"),
      "# Upstream README v2\n",
      "utf8",
    );
    await runGit(upstreamRepo, ["add", "README.md"]);
    await runGit(upstreamRepo, ["commit", "--no-verify", "-m", "docs: update readme"]);

    const unwatchedSync = await syncSourceById(skillsDir, "fixture-a");
    expect(unwatchedSync.hasChanges).toBe(false);
    expect(unwatchedSync.changedFiles).toEqual([]);

    await NodeFSP.writeFile(
      NodePath.join(upstreamRepo, "skills", "alpha", "SKILL.md"),
      "---\ndescription: Alpha skill\n---\n\n# Alpha v2\n",
      "utf8",
    );
    await runGit(upstreamRepo, ["add", "skills/alpha/SKILL.md"]);
    await runGit(upstreamRepo, ["commit", "--no-verify", "-m", "feat: alpha v2"]);

    const watchedSync = await syncSourceById(skillsDir, "fixture-a");
    expect(watchedSync.hasChanges).toBe(true);
    expect(watchedSync.changedFiles).toEqual([{ status: "M", path: "skills/alpha/SKILL.md" }]);
    expect(watchedSync.diff).toContain("# Alpha v2");
    expect(watchedSync.diff).not.toContain("Upstream README v2");
  });

  it("supports git diff preview, commit, and collections-only revert without wiping sources.json", async () => {
    const skillsDir = await makeTempDir("t3-skills-git-");
    // Read-only status on uninitialized dir must stay side-effect-free.
    const emptyStatus = await getCuratedGitStatus(skillsDir);
    expect(emptyStatus.dirty).toBe(false);
    await expect(NodeFSP.access(NodePath.join(skillsDir, ".git"))).rejects.toThrow();

    await ensureSkillsGitRepo(skillsDir);
    const skillPath = NodePath.join(skillsDir, "collections", "core", "skills", "tdd", "SKILL.md");
    await NodeFSP.mkdir(NodePath.dirname(skillPath), { recursive: true });
    await NodeFSP.writeFile(skillPath, "# TDD Skill\n", "utf8");

    const dirtyStatus = await getCuratedGitStatus(skillsDir);
    expect(dirtyStatus.dirty).toBe(true);
    expect(dirtyStatus.diff).toContain("# TDD Skill");

    await commitCuratedChanges(skillsDir, "feat: add core/tdd");
    const cleanStatus = await getCuratedGitStatus(skillsDir);
    expect(cleanStatus.dirty).toBe(false);

    // Add a new source (uncommitted in sources.json) + dirty edit in collections/
    await upsertSource(skillsDir, {
      id: "keep-me",
      name: "Keep Me",
      url: "https://github.com/example/skills.git",
      watchedPaths: ["skills/"],
      allowLocalPaths: false,
    });
    await NodeFSP.writeFile(skillPath, "# Broken edit\n", "utf8");

    await revertCuratedChanges(skillsDir);
    const restored = await NodeFSP.readFile(skillPath, "utf8");
    expect(restored).toBe("# TDD Skill\n");

    const snapshot = await loadLibrarySnapshot(skillsDir);
    expect(snapshot.sources.map((s) => s.source.id)).toEqual(["keep-me"]);
  });

  it("blocks git option injection, traversal slugs, and symlink escapes", async () => {
    expect(sanitizeSlug("..")).toBe("");
    expect(sanitizeSlug(".")).toBe("");
    expect(sanitizeSlug("...hidden")).toBe("hidden");

    expect(() => assertValidSourceUrl("ext::sh -c id", { allowLocalPaths: true })).toThrow();
    expect(() => assertValidSourceUrl("--upload-pack=id", { allowLocalPaths: true })).toThrow();
    expect(() => assertValidSourceUrl("file:///etc/passwd", { allowLocalPaths: false })).toThrow();
    expect(
      assertValidSourceUrl("https://github.com/owner/repo.git", { allowLocalPaths: false }),
    ).toBe("https://github.com/owner/repo.git");

    const skillsDir = await makeTempDir("t3-skills-sec-");
    await expect(
      upsertSource(skillsDir, {
        name: "Bad Ref",
        url: "https://github.com/owner/repo.git",
        ref: "--upload-pack=sh -c id",
        watchedPaths: ["skills/"],
        allowLocalPaths: false,
      }),
    ).rejects.toThrow(/Invalid git ref/i);

    await expect(
      computeWatchedPathDiff({
        mirrorDir: skillsDir,
        pinnedSha: "--output=/tmp/pwned",
        headSha: "0123456789abcdef0123456789abcdef01234567",
        watchedPaths: ["skills/"],
      }),
    ).rejects.toThrow(/Invalid git pinnedSha/i);

    const outsideSecretDir = await makeTempDir("t3-skills-outside-");
    const secretFile = NodePath.join(outsideSecretDir, "secret.txt");
    await NodeFSP.writeFile(secretFile, "TOP_SECRET_CONTENT", "utf8");

    await ensureSkillsGitRepo(skillsDir);
    const setDir = NodePath.join(skillsDir, "collections", "escape-set");
    await NodeFSP.mkdir(setDir, { recursive: true });
    await NodeFSP.symlink(secretFile, NodePath.join(setDir, "rules.md"));

    const status = await getCuratedGitStatus(skillsDir);
    expect(status.diff).not.toContain("TOP_SECRET_CONTENT");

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
      upsertSource(skillsDir, {
        name: "Another",
        url: "https://github.com/owner/repo.git",
        watchedPaths: ["skills/"],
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

  it("composes 4-layer instructions, stages vendor-neutral overlays, defers snapshots, and cleans up", async () => {
    const skillsDir = await makeTempDir("t3-skills-ovl-lib-");
    const agentsDir = await makeTempDir("t3-skills-ovl-agents-");
    const stateDir = await makeTempDir("t3-skills-ovl-state-");
    const workspaceRoot = await makeTempDir("t3-skills-workspace-");
    const worktreeDir = await makeTempDir("t3-skills-worktree-");
    const globalAgentsPath = NodePath.join(await makeTempDir("t3-skills-global-"), "AGENTS.md");

    await NodeFSP.writeFile(globalAgentsPath, "GLOBAL_RULE_1", "utf8");
    await NodeFSP.writeFile(NodePath.join(workspaceRoot, "AGENTS.md"), "WORKSPACE_RULE_2", "utf8");

    await ensureSkillsGitRepo(skillsDir);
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
      skillsDir,
      agentsDir,
      globalAgentsMdPath: globalAgentsPath,
      threadId: "thread-1",
      providerSessionId: "sess-1",
      driver: "claudeAgent",
      cwd: worktreeDir,
      workspaceRootDir: workspaceRoot,
    });

    expect(staged).not.toBeNull();
    const { overlay, snapshot, recordSnapshot, cleanup } = staged!;

    const idx1 = overlay.renderedInstructions.indexOf("GLOBAL_RULE_1");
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

    // Antigravity skills.json uses exact { entries: [{ path: ".agents/skills" }] } schema.
    const agySkillsJson = JSON.parse(
      await NodeFSP.readFile(NodePath.join(overlay.tempDir, ".agents", "skills.json"), "utf8"),
    ) as { entries: Array<{ path: string }> };
    expect(agySkillsJson.entries).toEqual([{ path: ".agents/skills" }]);

    // Worktree remains untouched.
    expect(await NodeFSP.readdir(worktreeDir)).toEqual([]);

    // Snapshot is deferred until recordSnapshot() is called (after session open succeeds).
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
    expect(snapshots[0]?.instructionLayers[3]?.sourcePath).toBe(agent.filePath);

    const tempDirPath = overlay.tempDir;
    await cleanup();
    await expect(NodeFSP.access(tempDirPath)).rejects.toThrow();
  });

  it("hardens Skill Maintainer launch specs against flag injection and reports sandbox accuracy", async () => {
    expect(MAINTAINER_CLI_DESCRIPTORS.find((d) => d.id === "codex")?.sandboxed).toBe(true);
    expect(MAINTAINER_CLI_DESCRIPTORS.find((d) => d.id === "claude-code")?.sandboxed).toBe(false);
    expect(MAINTAINER_CLI_DESCRIPTORS.find((d) => d.id === "agy")?.sandboxed).toBe(false);

    const skillsDir = await makeTempDir("t3-skills-maint-");
    await expect(
      buildMaintainerLaunchSpec(skillsDir, {
        cli: "pi",
        model: "--evil-flag",
        prompt: "Curate alpha",
      }),
    ).rejects.toThrow(/Invalid model/i);

    const spec = await buildMaintainerLaunchSpec(skillsDir, {
      cli: "claude-code",
      model: "claude-sonnet-4-5",
      prompt: "- Curate alpha into core",
    });
    try {
      expect(spec.command).toBe("claude");
      expect(spec.args).toContain("--append-system-prompt-file");
      const dashIdx = spec.args.indexOf("--");
      expect(dashIdx).toBeGreaterThan(-1);
      expect(spec.args[dashIdx + 1]).toBe("- Curate alpha into core");

      const fileIdx = spec.args.indexOf("--append-system-prompt-file");
      const promptFile = spec.args[fileIdx + 1]!;
      const fileText = await NodeFSP.readFile(promptFile, "utf8");
      expect(fileText.trim()).toBe(LOCKED_MAINTAINER_INSTRUCTIONS.trim());
      expect(spec.env.UNIFY_SKILLS_DIR).toBe(skillsDir);
    } finally {
      await spec.cleanup();
    }
  });
});
