// @effect-diagnostics nodeBuiltinImport:off - tests exercise real git/fs fixture directories
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { runPersonalSkillsCli } from "./cli.ts";
import {
  commitCuratedChanges,
  ensureSkillsGitRepo,
  getCuratedGitStatus,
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
import { LOCKED_MAINTAINER_INSTRUCTIONS, buildMaintainerLaunchSpec } from "./maintainer.ts";
import {
  PersonalSkillValidationError,
  prepareThreadPersonalOverlay,
  validateAndResolveSkillSets,
} from "./overlay.ts";
import { listEffectiveOverlaySnapshots, setThreadSelection, upsertProfile } from "./stateStore.ts";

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
  await runGit(repoDir, ["commit", "-m", "init"]);
  return repoDir;
}

describe("personal curated skills engine", () => {
  it("syncs deterministically with watched-path filtering and lockfile pinning", async () => {
    const upstreamRepo = await createUpstreamFixtureRepo();
    const skillsDir = await makeTempDir("t3-skills-lib-");

    await upsertSource(skillsDir, {
      id: "fixture-src",
      name: "Fixture Source",
      url: upstreamRepo,
      watchedPaths: ["skills/"],
    });

    const firstSync = await syncSourceById(skillsDir, "fixture-src");
    expect(firstSync.error).toBeNull();
    expect(firstSync.headSha).toBeTruthy();
    expect(firstSync.hasChanges).toBe(true);
    expect(firstSync.changedFiles.map((f) => f.path)).toEqual(["skills/alpha/SKILL.md"]);

    await pinSourceById(skillsDir, "fixture-src");
    const afterPin = await syncSourceById(skillsDir, "fixture-src");
    expect(afterPin.hasChanges).toBe(false);
    expect(afterPin.changedFiles).toEqual([]);

    await NodeFSP.writeFile(
      NodePath.join(upstreamRepo, "README.md"),
      "# Upstream README v2\n",
      "utf8",
    );
    await runGit(upstreamRepo, ["add", "README.md"]);
    await runGit(upstreamRepo, ["commit", "-m", "docs: update readme"]);

    const unwatchedSync = await syncSourceById(skillsDir, "fixture-src");
    expect(unwatchedSync.hasChanges).toBe(false);
    expect(unwatchedSync.changedFiles).toEqual([]);

    await NodeFSP.writeFile(
      NodePath.join(upstreamRepo, "skills", "alpha", "SKILL.md"),
      "---\ndescription: Alpha skill\n---\n\n# Alpha v2\n",
      "utf8",
    );
    await runGit(upstreamRepo, ["add", "skills/alpha/SKILL.md"]);
    await runGit(upstreamRepo, ["commit", "-m", "feat: alpha v2"]);

    const watchedSync = await syncSourceById(skillsDir, "fixture-src");
    expect(watchedSync.hasChanges).toBe(true);
    expect(watchedSync.changedFiles).toEqual([{ status: "M", path: "skills/alpha/SKILL.md" }]);
    expect(watchedSync.diff).toContain("# Alpha v2");
    expect(watchedSync.diff).not.toContain("Upstream README v2");
  });

  it("supports git diff preview, commit, and revert on curated collections", async () => {
    const skillsDir = await makeTempDir("t3-skills-git-");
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

    await NodeFSP.writeFile(skillPath, "# Broken edit\n", "utf8");
    await revertCuratedChanges(skillsDir);
    const restored = await NodeFSP.readFile(skillPath, "utf8");
    expect(restored).toBe("# TDD Skill\n");
  });

  it("degrades gracefully on corrupt JSON and malformed skills without hiding valid sets", async () => {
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

  it("composes 4-layer instructions, stages ephemeral overlays without touching worktree, snapshots, and cleans up", async () => {
    const skillsDir = await makeTempDir("t3-skills-ovl-lib-");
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

    const profile = await upsertProfile(stateDir, {
      name: "Reviewer",
      skillSets: ["review"],
      roleInstructions: "PROFILE_RULE_4",
    });
    await setThreadSelection(stateDir, {
      threadId: "thread-1",
      profileId: profile.id,
      skillSets: [],
    });

    const staged = await prepareThreadPersonalOverlay({
      stateDir,
      skillsDir,
      globalAgentsMdPath: globalAgentsPath,
      threadId: "thread-1",
      providerSessionId: "sess-1",
      driver: "claudeAgent",
      cwd: worktreeDir,
      workspaceRootDir: workspaceRoot,
    });

    expect(staged).not.toBeNull();
    const { overlay, snapshot, cleanup } = staged!;

    const idx1 = overlay.renderedInstructions.indexOf("GLOBAL_RULE_1");
    const idx2 = overlay.renderedInstructions.indexOf("WORKSPACE_RULE_2");
    const idx3 = overlay.renderedInstructions.indexOf("SKILLSET_RULE_3");
    const idx4 = overlay.renderedInstructions.indexOf("PROFILE_RULE_4");
    expect(idx1).toBeGreaterThanOrEqual(0);
    expect(idx2).toBeGreaterThan(idx1);
    expect(idx3).toBeGreaterThan(idx2);
    expect(idx4).toBeGreaterThan(idx3);

    expect(overlay.workspaceDir).toBe(workspaceRoot);
    expect(overlay.claudeAddDir).toBeTruthy();
    expect(overlay.agyAddDir).toBeTruthy();
    expect(overlay.opencodeSkillDirs.length).toBe(1);
    expect(overlay.skillRoots.length).toBe(1);
    const worktreeEntries = await NodeFSP.readdir(worktreeDir);
    expect(worktreeEntries).toEqual([]);

    const snapshots = await listEffectiveOverlaySnapshots(stateDir, "thread-1");
    expect(snapshots.length).toBe(1);
    expect(snapshots[0]?.overlayId).toBe(snapshot.overlayId);
    expect(snapshots[0]?.instructionLayers.map((l) => l.layer)).toEqual([
      "global",
      "workspace",
      "skill-set",
      "profile",
    ]);

    const tempDirPath = overlay.tempDir;
    await cleanup();
    await expect(NodeFSP.access(tempDirPath)).rejects.toThrow();
  });

  it("locks Skill Maintainer launch spec to skillsDir and fixed instructions", async () => {
    const skillsDir = await makeTempDir("t3-skills-maint-");
    const spec = await buildMaintainerLaunchSpec(skillsDir, {
      cli: "claude-code",
      model: "claude-sonnet-4-5",
      prompt: "Curate alpha into core",
    });
    try {
      expect(spec.command).toBe("claude");
      expect(spec.args).toContain("--append-system-prompt-file");
      const fileIdx = spec.args.indexOf("--append-system-prompt-file");
      const promptFile = spec.args[fileIdx + 1]!;
      const fileText = await NodeFSP.readFile(promptFile, "utf8");
      expect(fileText.trim()).toBe(LOCKED_MAINTAINER_INSTRUCTIONS.trim());
      expect(spec.env.UNIFY_SKILLS_DIR).toBe(skillsDir);
    } finally {
      await spec.cleanup();
    }
  });

  it("discovers valid skill sets and supports CLI JSON subcommands", async () => {
    const skillsDir = await makeTempDir("t3-skills-discover-");
    await ensureSkillsGitRepo(skillsDir);
    const skillDir = NodePath.join(skillsDir, "collections", "dev", "skills", "refactor");
    await NodeFSP.mkdir(skillDir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(skillDir, "SKILL.md"),
      "---\ndescription: Safe refactor\n---\n# Refactor\n",
    );
    await NodeFSP.writeFile(NodePath.join(skillDir, "checklist.md"), "- step 1\n");
    await NodeFSP.writeFile(
      NodePath.join(skillsDir, "collections", "dev", "SOURCES.md"),
      "- refactor: Tracked\n",
    );

    const { skillSets, issues } = await discoverSkillSets(skillsDir);
    expect(issues).toEqual([]);
    expect(skillSets.length).toBe(1);
    expect(skillSets[0]?.skills[0]?.description).toBe("Safe refactor");
    expect(skillSets[0]?.skills[0]?.hasSupportingFiles).toBe(true);
    expect(skillSets[0]?.sourcesMd).toContain("Tracked");

    const cliJson = await runPersonalSkillsCli(["sets", "list", "--json"], { skillsDir });
    const parsed = JSON.parse(cliJson) as { skillSets: Array<{ name: string }> };
    expect(parsed.skillSets.map((s) => s.name)).toEqual(["dev"]);
  });
});
