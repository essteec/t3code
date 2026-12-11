/* oxlint-disable effecttsgo/node-builtin-import -- tests exercise real filesystem agent files */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { ensureSkillsGitRepo } from "../skills/git.ts";
import { prepareThreadPersonalOverlay } from "../skills/overlay.ts";
import { listEffectiveOverlaySnapshots, setThreadSelection } from "../skills/stateStore.ts";
import {
  deleteAgent,
  getAgentById,
  listAgentsSnapshot,
  saveAgent,
  serializePersonalAgentMarkdown,
} from "./store.ts";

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

describe("personal agents store and overlay integration", () => {
  it("starts completely empty without creating directories on read", async () => {
    const baseDir = await makeTempDir("t3-agents-empty-");
    const agentsDir = NodePath.join(baseDir, "nonexistent-agents");

    const snapshot = await listAgentsSnapshot(agentsDir);
    expect(snapshot.agents).toEqual([]);
    expect(snapshot.issues).toEqual([]);
    await expect(NodeFSP.access(agentsDir)).rejects.toThrow();
  });

  it("supports create, deterministic YAML frontmatter round-trip, edit, and delete", async () => {
    const agentsDir = await makeTempDir("t3-agents-crud-");

    const created = await saveAgent(agentsDir, {
      mode: "create",
      name: "Code Reviewer",
      description: "Read-only diff review: correctness & regressions",
      skillSets: ["general-coding", "review"],
      runtimeMode: "approval-required",
      workspaceMode: "local",
      provider: "claude-code",
      model: "claude-sonnet-4-5",
      roleInstructions:
        "Focus on correctness, edge cases, and deleted invariants.\n\nDo not edit files unless asked.",
    });

    expect(created.id).toBe("code-reviewer");
    expect(created.filePath).toBe(NodePath.join(agentsDir, "code-reviewer.md"));

    // Duplicate create is rejected so new agents never silently clobber existing files.
    await expect(
      saveAgent(agentsDir, {
        mode: "create",
        name: "Code Reviewer",
      }),
    ).rejects.toThrow(/already exists/i);

    const diskContent = await NodeFSP.readFile(created.filePath, "utf8");
    expect(diskContent).toContain("name: Code Reviewer");
    expect(diskContent).toContain("runtime_mode: approval-required");
    expect(diskContent).toContain("workspace_mode: local");
    expect(diskContent).toContain("provider: claude-code");
    expect(diskContent).toContain("model: claude-sonnet-4-5");
    expect(diskContent).toContain("Focus on correctness, edge cases, and deleted invariants.");

    const listed = await listAgentsSnapshot(agentsDir);
    expect(listed.issues).toEqual([]);
    expect(listed.agents).toHaveLength(1);
    expect(listed.agents[0]).toMatchObject({
      id: "code-reviewer",
      name: "Code Reviewer",
      description: "Read-only diff review: correctness & regressions",
      skillSets: ["general-coding", "review"],
      runtimeMode: "approval-required",
      workspaceMode: "local",
      provider: "claude-code",
      model: "claude-sonnet-4-5",
      roleInstructions:
        "Focus on correctness, edge cases, and deleted invariants.\n\nDo not edit files unless asked.",
    });

    // Re-serializing produces identical deterministic Markdown.
    expect(serializePersonalAgentMarkdown(listed.agents[0]!)).toBe(diskContent);

    // Update via upsert preserves ID and updates fields.
    await saveAgent(agentsDir, {
      id: "code-reviewer",
      mode: "upsert",
      name: "Strict Reviewer",
      skillSets: ["review"],
      runtimeMode: "auto-accept-edits",
      workspaceMode: "worktree",
      provider: "codex",
      model: null,
      roleInstructions: "Be concise.",
    });

    const fetched = await getAgentById(agentsDir, "code-reviewer");
    expect(fetched.issue).toBeNull();
    expect(fetched.agent?.name).toBe("Strict Reviewer");
    expect(fetched.agent?.runtimeMode).toBe("auto-accept-edits");
    expect(fetched.agent?.workspaceMode).toBe("worktree");
    expect(fetched.agent?.model).toBeNull();

    expect(await deleteAgent(agentsDir, "code-reviewer")).toBe(true);
    expect(await deleteAgent(agentsDir, "code-reviewer")).toBe(false);
    expect((await listAgentsSnapshot(agentsDir)).agents).toEqual([]);
  });

  it("surfaces structured warnings for malformed files and symlink escapes without hiding valid agents", async () => {
    const agentsDir = await makeTempDir("t3-agents-resilient-");
    const outsideDir = await makeTempDir("t3-agents-outside-");

    await saveAgent(agentsDir, {
      name: "Build Agent",
      skillSets: ["core"],
      roleInstructions: "Ship clean code.",
    });

    // Malformed YAML
    await NodeFSP.writeFile(
      NodePath.join(agentsDir, "broken-yaml.md"),
      "---\nname: [unterminated\n---\nBody\n",
      "utf8",
    );

    // Invalid runtime_mode
    await NodeFSP.writeFile(
      NodePath.join(agentsDir, "bad-mode.md"),
      "---\nname: Bad Mode\nruntime_mode: yolo-mode\n---\n",
      "utf8",
    );

    // Missing frontmatter
    await NodeFSP.writeFile(
      NodePath.join(agentsDir, "no-frontmatter.md"),
      "# Just plain markdown\n",
      "utf8",
    );

    // Symlink escape outside agentsDir
    const outsideAgent = NodePath.join(outsideDir, "secret-agent.md");
    await NodeFSP.writeFile(outsideAgent, "---\nname: Escaped\n---\nSecret\n", "utf8");
    await NodeFSP.symlink(outsideAgent, NodePath.join(agentsDir, "escaped.md"));

    const snapshot = await listAgentsSnapshot(agentsDir);
    expect(snapshot.agents.map((a) => a.id)).toEqual(["build-agent"]);
    expect(snapshot.issues.length).toBe(4);
    expect(snapshot.issues.some((i) => i.file.endsWith("broken-yaml.md"))).toBe(true);
    expect(snapshot.issues.some((i) => i.file.endsWith("bad-mode.md"))).toBe(true);
    expect(snapshot.issues.some((i) => i.file.endsWith("no-frontmatter.md"))).toBe(true);
    expect(
      snapshot.issues.some((i) => i.file.endsWith("escaped.md") && i.message.includes("outside")),
    ).toBe(true);

    // Security checks on mutations
    await expect(deleteAgent(agentsDir, "escaped")).rejects.toThrow(/symlink/i);
    await expect(deleteAgent(agentsDir, "../outside")).rejects.toThrow(/Invalid agent ID/i);
    await expect(saveAgent(agentsDir, { name: "Bad Model", model: "--evil-flag" })).rejects.toThrow(
      /Invalid model/i,
    );
    await expect(
      saveAgent(agentsDir, { name: "Bad Provider", provider: "--evil" }),
    ).rejects.toThrow(/Invalid provider/i);

    // State store refuses to overwrite corrupt thread-selections.json on write.
    const stateDir = await makeTempDir("t3-agents-corrupt-state-");
    const selectionsPath = NodePath.join(stateDir, "personal-skills", "thread-selections.json");
    await NodeFSP.mkdir(NodePath.dirname(selectionsPath), { recursive: true });
    await NodeFSP.writeFile(selectionsPath, "{ corrupt json", "utf8");
    await expect(
      setThreadSelection(stateDir, {
        threadId: "thread-x",
        agentId: "build-agent",
        skillSets: [],
        skillSetsCustomized: true,
      }),
    ).rejects.toThrow(/corrupt JSON/i);
    expect(await NodeFSP.readFile(selectionsPath, "utf8")).toBe("{ corrupt json");
  });

  it("supports per-thread Skill Set additions/removals and concurrent overlays in the same worktree", async () => {
    const skillsDir = await makeTempDir("t3-agents-ovl-skills-");
    const agentsDir = await makeTempDir("t3-agents-ovl-agents-");
    const stateDir = await makeTempDir("t3-agents-ovl-state-");
    const sharedWorktree = await makeTempDir("t3-agents-shared-wt-");
    const emptyGlobalAgents = NodePath.join(
      await makeTempDir("t3-agents-global-"),
      "missing-AGENTS.md",
    );

    await ensureSkillsGitRepo(skillsDir);
    for (const [setName, skillName] of [
      ["core", "tdd"],
      ["review", "code-review"],
      ["security", "audit"],
    ] as const) {
      const skillFile = NodePath.join(
        skillsDir,
        "collections",
        setName,
        "skills",
        skillName,
        "SKILL.md",
      );
      await NodeFSP.mkdir(NodePath.dirname(skillFile), { recursive: true });
      await NodeFSP.writeFile(skillFile, `# ${skillName}\n`, "utf8");
      await NodeFSP.writeFile(
        NodePath.join(skillsDir, "collections", setName, "rules.md"),
        `RULES_${setName.toUpperCase()}`,
        "utf8",
      );
    }

    const reviewer = await saveAgent(agentsDir, {
      name: "Code Reviewer",
      skillSets: ["core", "review"],
      roleInstructions: "REVIEWER_LAYER_4",
    });
    const auditor = await saveAgent(agentsDir, {
      name: "Security Auditor",
      skillSets: ["security"],
      roleInstructions: "AUDITOR_LAYER_4",
    });

    // Thread A picks Code Reviewer, then removes "review" and adds "security" for this thread only.
    await setThreadSelection(stateDir, {
      threadId: "thread-a",
      agentId: reviewer.id,
      skillSets: ["core", "security"],
      skillSetsCustomized: true,
    });
    // Thread B picks Security Auditor, then removes ALL Skill Sets (keeps only Layer 4 instructions).
    await setThreadSelection(stateDir, {
      threadId: "thread-b",
      agentId: auditor.id,
      skillSets: [],
      skillSetsCustomized: true,
    });

    const [stagedA, stagedB] = await Promise.all([
      prepareThreadPersonalOverlay({
        stateDir,
        skillsDir,
        agentsDir,
        globalAgentsMdPath: emptyGlobalAgents,
        threadId: "thread-a",
        providerSessionId: "sess-a",
        driver: "claudeAgent",
        cwd: sharedWorktree,
        workspaceRootDir: null,
        recordImmediately: true,
      }),
      prepareThreadPersonalOverlay({
        stateDir,
        skillsDir,
        agentsDir,
        globalAgentsMdPath: emptyGlobalAgents,
        threadId: "thread-b",
        providerSessionId: "sess-b",
        driver: "codex",
        cwd: sharedWorktree,
        workspaceRootDir: null,
        recordImmediately: true,
      }),
    ]);

    expect(stagedA).not.toBeNull();
    expect(stagedB).not.toBeNull();

    try {
      // Isolated temp staging directories for concurrent threads in the same worktree.
      expect(stagedA!.overlay.tempDir).not.toBe(stagedB!.overlay.tempDir);
      expect(await NodeFSP.readdir(sharedWorktree)).toEqual([]);

      // Thread A: "review" removed, "security" added, Layer 4 preserved.
      expect(stagedA!.overlay.skillSets).toEqual(["core", "security"]);
      expect(stagedA!.overlay.renderedInstructions).toContain("RULES_CORE");
      expect(stagedA!.overlay.renderedInstructions).toContain("RULES_SECURITY");
      expect(stagedA!.overlay.renderedInstructions).not.toContain("RULES_REVIEW");
      expect(stagedA!.overlay.renderedInstructions).toContain("REVIEWER_LAYER_4");
      expect(stagedA!.snapshot.agentName).toBe("Code Reviewer");
      expect(stagedA!.snapshot.agentDefaultSkillSets).toEqual(["core", "review"]);

      // Thread B: all Skill Sets removed, Layer 4 role instructions still injected.
      expect(stagedB!.overlay.skillSets).toEqual([]);
      expect(stagedB!.overlay.skillNames).toEqual([]);
      expect(stagedB!.overlay.renderedInstructions).toContain("AUDITOR_LAYER_4");
      expect(stagedB!.overlay.renderedInstructions).not.toContain("RULES_SECURITY");
      expect(stagedB!.snapshot.agentName).toBe("Security Auditor");
      expect(stagedB!.snapshot.agentDefaultSkillSets).toEqual(["security"]);

      // Saved agent files on disk were NOT mutated by per-thread overrides.
      const savedReviewer = await getAgentById(agentsDir, reviewer.id);
      expect(savedReviewer.agent?.skillSets).toEqual(["core", "review"]);

      const storedSnapshotsA = await listEffectiveOverlaySnapshots(stateDir, "thread-a");
      expect(storedSnapshotsA).toHaveLength(1);
      expect(storedSnapshotsA[0]?.agentDefaultSkillSets).toEqual(["core", "review"]);
      expect(storedSnapshotsA[0]?.skillSets).toEqual(["core", "security"]);

      // Uncustomized thread assignment (skillSetsCustomized: false) tracks future edits to the agent file.
      await setThreadSelection(stateDir, {
        threadId: "thread-c",
        agentId: auditor.id,
        skillSets: [],
        skillSetsCustomized: false,
      });
      await saveAgent(agentsDir, {
        id: auditor.id,
        mode: "upsert",
        name: "Security Auditor",
        skillSets: ["security", "review"],
        roleInstructions: "AUDITOR_LAYER_4",
      });
      const stagedC = await prepareThreadPersonalOverlay({
        stateDir,
        skillsDir,
        agentsDir,
        globalAgentsMdPath: emptyGlobalAgents,
        threadId: "thread-c",
        providerSessionId: "sess-c",
        driver: "codex",
        cwd: sharedWorktree,
        workspaceRootDir: null,
      });
      expect(stagedC).not.toBeNull();
      try {
        expect(stagedC!.overlay.skillSets).toEqual(["security", "review"]);
      } finally {
        await stagedC!.cleanup();
      }
    } finally {
      await stagedA!.cleanup();
      await stagedB!.cleanup();
    }
  });
});
