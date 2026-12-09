// @effect-diagnostics nodeBuiltinImport:off - standalone Node module for ephemeral overlay staging
// @effect-diagnostics globalDate:off - standalone Node module timestamping
// @effect-diagnostics extendsNativeError:off - standalone Node validation error shared with CLI
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { PersonalSkillOverlay } from "@t3tools/provider-core/server/ProviderAdapter";

import { resolveGlobalAgentsMdPath, resolveSkillsDir } from "./config.ts";
import { runGit } from "./git.ts";
import { discoverSkillSets } from "./library.ts";
import { getThreadSelection, listProfiles, recordEffectiveOverlaySnapshot } from "./stateStore.ts";
import type {
  AgentProfile,
  EffectiveOverlaySnapshot,
  InstructionLayerRecord,
  SkillEntry,
  SkillSetEntry,
} from "./types.ts";

export interface ResolvedSkillAttachment {
  readonly skillSet: string;
  readonly skill: SkillEntry;
}

export interface ValidatedSkillSetPlan {
  readonly sets: ReadonlyArray<SkillSetEntry>;
  readonly skills: ReadonlyArray<ResolvedSkillAttachment>;
}

export class PersonalSkillValidationError extends Error {
  readonly issues: ReadonlyArray<string>;

  constructor(issues: ReadonlyArray<string>) {
    super(`Skill Set validation failed: ${issues.join(" ")}`);
    this.name = "PersonalSkillValidationError";
    this.issues = issues;
  }
}

export async function validateAndResolveSkillSets(
  skillsDir: string,
  requestedSetNames: ReadonlyArray<string>,
): Promise<ValidatedSkillSetPlan> {
  const uniqueNames = [
    ...new Set(requestedSetNames.map((n) => n.trim()).filter((n) => n.length > 0)),
  ];
  if (uniqueNames.length === 0) {
    return { sets: [], skills: [] };
  }

  const { skillSets } = await discoverSkillSets(skillsDir);
  const byName = new Map(skillSets.map((set) => [set.name, set] as const));
  const errors: string[] = [];
  const resolvedSets: SkillSetEntry[] = [];
  const seenSkillOwners = new Map<string, string>();
  const resolvedSkills: ResolvedSkillAttachment[] = [];

  for (const name of uniqueNames) {
    const found = byName.get(name);
    if (!found) {
      errors.push(`Skill Set "${name}" does not exist in ${skillsDir}/collections.`);
      continue;
    }
    resolvedSets.push(found);

    for (const skill of found.skills) {
      const priorOwner = seenSkillOwners.get(skill.name);
      if (priorOwner !== undefined) {
        errors.push(
          `Skill name collision: "${skill.name}" is defined in both "${priorOwner}" and "${found.name}".`,
        );
        continue;
      }
      seenSkillOwners.set(skill.name, found.name);
      resolvedSkills.push({ skillSet: found.name, skill });
    }
  }

  if (errors.length > 0) {
    throw new PersonalSkillValidationError(errors);
  }

  return { sets: resolvedSets, skills: resolvedSkills };
}

async function readOptionalMarkdown(filePath: string): Promise<string | null> {
  try {
    const content = await NodeFSP.readFile(filePath, "utf8");
    const trimmed = content.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

async function composeLayeredInstructions(input: {
  readonly globalAgentsMdPath: string;
  readonly workspaceRootDir: string | null;
  readonly cwd: string | null;
  readonly sets: ReadonlyArray<SkillSetEntry>;
  readonly profile: AgentProfile | null;
}): Promise<{
  readonly renderedInstructions: string;
  readonly layers: ReadonlyArray<InstructionLayerRecord>;
}> {
  const sections: string[] = [];
  const layers: InstructionLayerRecord[] = [];

  const globalInstructions = await readOptionalMarkdown(input.globalAgentsMdPath);
  if (globalInstructions !== null) {
    sections.push(
      `<!-- Layer 1: User Global Instructions (${input.globalAgentsMdPath}) -->\n${globalInstructions}`,
    );
    layers.push({
      layer: "global",
      label: "User Global Instructions",
      sourcePath: input.globalAgentsMdPath,
      length: globalInstructions.length,
    });
  }

  if (
    input.workspaceRootDir !== null &&
    input.cwd !== null &&
    NodePath.resolve(input.workspaceRootDir) !== NodePath.resolve(input.cwd)
  ) {
    const workspaceAgentsPath = NodePath.join(input.workspaceRootDir, "AGENTS.md");
    const workspaceInstructions = await readOptionalMarkdown(workspaceAgentsPath);
    if (workspaceInstructions !== null) {
      sections.push(
        `<!-- Layer 2: Workspace Root Instructions (${workspaceAgentsPath}) -->\n${workspaceInstructions}`,
      );
      layers.push({
        layer: "workspace",
        label: "Workspace Root Instructions",
        sourcePath: workspaceAgentsPath,
        length: workspaceInstructions.length,
      });
    }
  }

  for (const set of input.sets) {
    const rulesPath = NodePath.join(set.dirPath, "rules.md");
    const rulesContent = await readOptionalMarkdown(rulesPath);
    if (rulesContent !== null) {
      sections.push(`<!-- Layer 3: Skill Set "${set.name}" Rules -->\n${rulesContent}`);
      layers.push({
        layer: "skill-set",
        label: `Skill Set: ${set.name}`,
        sourcePath: rulesPath,
        length: rulesContent.length,
      });
    }
  }

  if (input.profile !== null && input.profile.roleInstructions.trim().length > 0) {
    const roleText = input.profile.roleInstructions.trim();
    sections.push(
      `<!-- Layer 4: Agent Profile "${input.profile.name}" Role Instructions -->\n${roleText}`,
    );
    layers.push({
      layer: "profile",
      label: `Agent Profile: ${input.profile.name}`,
      sourcePath: null,
      length: roleText.length,
    });
  }

  return {
    renderedInstructions: sections.join("\n\n"),
    layers,
  };
}

async function createSymlinkOrCopy(sourceDir: string, targetLink: string): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(targetLink), { recursive: true });
  try {
    await NodeFSP.symlink(sourceDir, targetLink, "dir");
  } catch {
    await NodeFSP.cp(sourceDir, targetLink, { recursive: true });
  }
}

export interface StagedPersonalOverlay {
  readonly overlay: PersonalSkillOverlay;
  readonly snapshot: EffectiveOverlaySnapshot;
  readonly cleanup: () => Promise<void>;
}

async function resolveWorktreeMainRoot(cwd: string | null): Promise<string | null> {
  if (cwd === null) return null;
  try {
    const commonDirRes = await runGit(cwd, ["rev-parse", "--git-common-dir"], 5_000);
    const commonDir = commonDirRes.stdout.trim();
    if (!commonDir) return null;
    const resolvedCommon = NodePath.resolve(cwd, commonDir);
    if (NodePath.basename(resolvedCommon) !== ".git") return null;
    const mainRoot = NodePath.dirname(resolvedCommon);
    return NodePath.resolve(mainRoot) !== NodePath.resolve(cwd) ? mainRoot : null;
  } catch {
    return null;
  }
}

export async function prepareThreadPersonalOverlay(input: {
  readonly stateDir: string;
  readonly skillsDir?: string;
  readonly globalAgentsMdPath?: string;
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly cwd: string | null;
  readonly workspaceRootDir: string | null;
}): Promise<StagedPersonalOverlay | null> {
  const effectiveWorkspaceRoot =
    input.workspaceRootDir ?? (await resolveWorktreeMainRoot(input.cwd));
  const selection = await getThreadSelection(input.stateDir, input.threadId);
  const profiles = await listProfiles(input.stateDir);
  const profile =
    selection?.profileId != null
      ? (profiles.find((entry) => entry.id === selection.profileId) ?? null)
      : null;

  const requestedSetNames = [...(profile?.skillSets ?? []), ...(selection?.skillSets ?? [])];
  const uniqueSetNames = [...new Set(requestedSetNames)];

  const globalAgentsMdPath = input.globalAgentsMdPath ?? resolveGlobalAgentsMdPath();
  const hasGlobalInstructions = (await readOptionalMarkdown(globalAgentsMdPath)) !== null;
  const isWorktreeRun =
    effectiveWorkspaceRoot !== null &&
    input.cwd !== null &&
    NodePath.resolve(effectiveWorkspaceRoot) !== NodePath.resolve(input.cwd);
  const hasWorkspaceInstructions =
    isWorktreeRun &&
    effectiveWorkspaceRoot !== null &&
    (await readOptionalMarkdown(NodePath.join(effectiveWorkspaceRoot, "AGENTS.md"))) !== null;

  if (
    uniqueSetNames.length === 0 &&
    profile === null &&
    !hasGlobalInstructions &&
    !hasWorkspaceInstructions &&
    !isWorktreeRun
  ) {
    return null;
  }

  const skillsDir = input.skillsDir ?? (await resolveSkillsDir());
  const validated = await validateAndResolveSkillSets(skillsDir, uniqueSetNames);
  const composed = await composeLayeredInstructions({
    globalAgentsMdPath,
    workspaceRootDir: effectiveWorkspaceRoot,
    cwd: input.cwd,
    sets: validated.sets,
    profile,
  });

  const overlayId = `ovl_${NodeCrypto.randomUUID().slice(0, 12)}`;
  const tempDir = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), `t3-skill-overlay-${overlayId}-`),
  );
  const cleanup = async () => {
    await NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    let instructionsFilePath: string | null = null;
    if (composed.renderedInstructions.length > 0) {
      instructionsFilePath = NodePath.join(tempDir, "instructions.md");
      await NodeFSP.writeFile(instructionsFilePath, `${composed.renderedInstructions}\n`, "utf8");
    }

    let claudeAddDir: string | null = null;
    let agyAddDir: string | null = null;
    const opencodeSkillDirs: string[] = [];

    if (validated.skills.length > 0) {
      claudeAddDir = NodePath.join(tempDir, "claude");
      for (const entry of validated.skills) {
        await createSymlinkOrCopy(
          entry.skill.dirPath,
          NodePath.join(claudeAddDir, ".claude", "skills", entry.skill.name),
        );
      }

      const opencodeSkillsParent = NodePath.join(tempDir, "opencode", "skills");
      for (const entry of validated.skills) {
        await createSymlinkOrCopy(
          entry.skill.dirPath,
          NodePath.join(opencodeSkillsParent, entry.skill.name),
        );
      }
      opencodeSkillDirs.push(opencodeSkillsParent);
    }

    if (validated.skills.length > 0 || composed.renderedInstructions.length > 0) {
      agyAddDir = NodePath.join(tempDir, "agy");
      await NodeFSP.mkdir(agyAddDir, { recursive: true });
      if (validated.skills.length > 0) {
        const agySkillsRoot = NodePath.join(agyAddDir, "skills");
        const stagedPaths: string[] = [];
        for (const entry of validated.skills) {
          const dest = NodePath.join(agySkillsRoot, entry.skill.name);
          await createSymlinkOrCopy(entry.skill.dirPath, dest);
          stagedPaths.push(dest);
        }
        await NodeFSP.writeFile(
          NodePath.join(agyAddDir, "skills.json"),
          `${JSON.stringify({ skills: stagedPaths, skillRoots: [agySkillsRoot] }, null, 2)}\n`,
          "utf8",
        );
      }
      if (composed.renderedInstructions.length > 0) {
        const rulesDir = NodePath.join(agyAddDir, ".agent", "rules");
        await NodeFSP.mkdir(rulesDir, { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(rulesDir, "personal-skills-overlay.md"),
          `---\ntrigger: always_on\n---\n\n${composed.renderedInstructions}\n`,
          "utf8",
        );
      }
    }

    const workspaceDir = isWorktreeRun ? effectiveWorkspaceRoot : null;
    const overlay: PersonalSkillOverlay = {
      overlayId,
      threadId: input.threadId,
      skillSets: validated.sets.map((set) => set.name),
      skillNames: validated.skills.map((entry) => entry.skill.name),
      skillRoots: validated.skills.map((entry) => entry.skill.dirPath),
      renderedInstructions: composed.renderedInstructions,
      instructionsFilePath,
      claudeAddDir,
      agyAddDir,
      opencodeSkillDirs,
      workspaceDir,
      tempDir,
    };

    const snapshot: EffectiveOverlaySnapshot = {
      overlayId,
      threadId: input.threadId,
      providerSessionId: input.providerSessionId,
      driver: input.driver,
      createdAt: new Date().toISOString(),
      profileId: profile?.id ?? null,
      profileName: profile?.name ?? null,
      skillSets: overlay.skillSets,
      skills: validated.skills.map((entry) => ({
        name: entry.skill.name,
        skillSet: entry.skillSet,
        sourceDir: entry.skill.dirPath,
      })),
      instructionLayers: composed.layers,
      renderedInstructions: composed.renderedInstructions,
      workspaceDir,
      warnings: [],
    };

    await recordEffectiveOverlaySnapshot(input.stateDir, snapshot);
    return { overlay, snapshot, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
