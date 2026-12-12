/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for ephemeral overlay staging */
/* oxlint-disable effecttsgo/global-date -- standalone Node module timestamping */
/* oxlint-disable effecttsgo/extends-native-error -- standalone Node validation error */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { PersonalSkillOverlay } from "@t3tools/provider-core/server/ProviderAdapter";

import { getAgentById } from "../agents/store.ts";
import type { PersonalAgent } from "../agents/types.ts";
import {
  isRealPathInsideDir,
  resolveAgentsDir,
  resolveGlobalPromptPath,
  resolveSkillsDir,
  resolveUnifyHomeDir,
} from "./config.ts";
import { runGit } from "./git.ts";
import { discoverSkillSets, readSafeContainedTextFile } from "./library.ts";
import { getThreadSelection, recordEffectiveOverlaySnapshot } from "./stateStore.ts";
import type {
  EffectiveOverlaySnapshot,
  InstructionLayerRecord,
  SkillEntry,
  SkillSetEntry,
} from "./types.ts";
import {
  buildLockedMaintainerInstructions,
  buildMaintainerSkillMd,
  ensureUnifyWorkspace,
  isUnifyWorkspaceCwd,
} from "./workspace.ts";

const OVERLAY_TEMP_PREFIX = "t3-skill-overlay-";
const STALE_OVERLAY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const BUILTIN_MAINTAINER_SKILL_NAME = "unify-maintainer";
let staleSweepStarted = false;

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

function sweepStaleOverlayDirsOnce(): void {
  if (staleSweepStarted) return;
  staleSweepStarted = true;
  const tmpRoot = NodeOS.tmpdir();
  const cutoff = Date.now() - STALE_OVERLAY_MAX_AGE_MS;
  void NodeFSP.readdir(tmpRoot, { withFileTypes: true })
    .then(async (entries) => {
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith(OVERLAY_TEMP_PREFIX)) continue;
        const fullPath = NodePath.join(tmpRoot, entry.name);
        const stat = await NodeFSP.lstat(fullPath).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) {
          await NodeFSP.rm(fullPath, { recursive: true, force: true }).catch(() => {});
        }
      }
    })
    .catch(() => {});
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

async function readContainedGlobalPrompt(
  filePath: string,
): Promise<
  | { readonly ok: true; readonly content: string | null }
  | { readonly ok: false; readonly reason: "symlink" | "escape" }
> {
  let stat: Awaited<ReturnType<typeof NodeFSP.lstat>>;
  try {
    stat = await NodeFSP.lstat(filePath);
  } catch {
    return { ok: true, content: null };
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, reason: "symlink" };
  }
  if (!stat.isFile()) {
    return { ok: true, content: null };
  }
  if (!(await isRealPathInsideDir(NodePath.dirname(filePath), filePath))) {
    return { ok: false, reason: "escape" };
  }
  const content = await readOptionalMarkdown(filePath);
  return { ok: true, content };
}

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await NodeFSP.realpath(filePath);
  } catch {
    return NodePath.resolve(filePath);
  }
}

async function areDistinctPaths(left: string, right: string): Promise<boolean> {
  const [resolvedLeft, resolvedRight] = await Promise.all([
    canonicalPath(left),
    canonicalPath(right),
  ]);
  return resolvedLeft !== resolvedRight;
}

async function composeLayeredInstructions(input: {
  readonly unifyDir: string;
  readonly skillsDir: string;
  readonly agentsDir: string;
  readonly globalPromptPath: string;
  readonly workspaceRootDir: string | null;
  readonly isWorktreeRun: boolean;
  readonly isMaintainerSession: boolean;
  readonly sets: ReadonlyArray<SkillSetEntry>;
  readonly agent: PersonalAgent | null;
}): Promise<{
  readonly renderedInstructions: string;
  readonly layers: ReadonlyArray<InstructionLayerRecord>;
  readonly warnings: ReadonlyArray<string>;
}> {
  const sections: string[] = [];
  const layers: InstructionLayerRecord[] = [];
  const warnings: string[] = [];

  if (input.isMaintainerSession) {
    const lockedMaintainer = buildLockedMaintainerInstructions({
      unifyDir: input.unifyDir,
      skillsDir: input.skillsDir,
      agentsDir: input.agentsDir,
    });
    sections.push(`<!-- Maintainer Contract (${input.unifyDir}) -->\n${lockedMaintainer}`);
    layers.push({
      layer: "maintainer",
      label: "Unify Maintainer Contract",
      sourcePath: NodePath.join(input.unifyDir, "AGENTS.md"),
      length: lockedMaintainer.length,
    });
  }

  const globalRead = await readContainedGlobalPrompt(input.globalPromptPath);
  if (!globalRead.ok) {
    warnings.push(
      `Skipped global prompt (${input.globalPromptPath}) because symlinks or paths escaping its directory are not allowed.`,
    );
  } else if (globalRead.content !== null) {
    sections.push(
      `<!-- Layer 1: Global Prompt (${input.globalPromptPath}) -->\n${globalRead.content}`,
    );
    layers.push({
      layer: "global",
      label: "Global Prompt",
      sourcePath: input.globalPromptPath,
      length: globalRead.content.length,
    });
  }

  if (input.isWorktreeRun && input.workspaceRootDir !== null) {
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
    const read = await readSafeContainedTextFile(input.skillsDir, rulesPath);
    if (read.ok) {
      const rulesContent = read.content.trim();
      if (rulesContent.length > 0) {
        sections.push(`<!-- Layer 3: Skill Set "${set.name}" Rules -->\n${rulesContent}`);
        layers.push({
          layer: "skill-set",
          label: `Skill Set: ${set.name}`,
          sourcePath: rulesPath,
          length: rulesContent.length,
        });
      }
    } else if (read.reason === "escape") {
      warnings.push(
        `Skipped rules.md for Skill Set "${set.name}" because its symlink resolves outside ${input.skillsDir}.`,
      );
    }
  }

  if (input.agent !== null && input.agent.roleInstructions.trim().length > 0) {
    const roleText = input.agent.roleInstructions.trim();
    sections.push(
      `<!-- Layer 4: Agent "${input.agent.name}" Role Instructions (${input.agent.filePath}) -->\n${roleText}`,
    );
    layers.push({
      layer: "agent",
      label: `Agent: ${input.agent.name}`,
      sourcePath: input.agent.filePath,
      length: roleText.length,
    });
  }

  return {
    renderedInstructions: sections.join("\n\n"),
    layers,
    warnings,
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
  readonly recordSnapshot: () => Promise<void>;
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
    return (await areDistinctPaths(mainRoot, cwd)) ? mainRoot : null;
  } catch {
    return null;
  }
}

export async function prepareThreadPersonalOverlay(input: {
  readonly stateDir: string;
  readonly unifyDir?: string;
  readonly skillsDir?: string;
  readonly agentsDir?: string;
  readonly globalPromptPath?: string;
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly cwd: string | null;
  readonly workspaceRootDir?: string | null;
  /** Default false so callers record snapshots only after session open succeeds. */
  readonly recordImmediately?: boolean;
}): Promise<StagedPersonalOverlay | null> {
  sweepStaleOverlayDirsOnce();

  const unifyDir = input.unifyDir ?? resolveUnifyHomeDir();
  const skillsDir = input.skillsDir ?? (await resolveSkillsDir());
  const agentsDir = input.agentsDir ?? (await resolveAgentsDir());
  const isMaintainerSession = await isUnifyWorkspaceCwd(input.cwd, unifyDir);

  if (isMaintainerSession) {
    await ensureUnifyWorkspace({ unifyDir, skillsDir, agentsDir });
  }

  const effectiveWorkspaceRoot =
    input.workspaceRootDir ?? (await resolveWorktreeMainRoot(input.cwd));
  const selection = await getThreadSelection(input.stateDir, input.threadId);
  const warnings: string[] = [];
  let agent: PersonalAgent | null = null;
  if (selection?.agentId != null) {
    const lookup = await getAgentById(agentsDir, selection.agentId);
    agent = lookup.agent;
    if (lookup.issue !== null) {
      warnings.push(
        `Assigned Agent "${selection.agentId}" failed validation and was skipped: ${lookup.issue.message}`,
      );
    } else if (agent === null) {
      warnings.push(`Assigned Agent "${selection.agentId}" no longer exists and was skipped.`);
    }
  }

  const requestedSetNames =
    selection?.skillSetsCustomized === true
      ? selection.skillSets
      : [...(agent?.skillSets ?? []), ...(selection?.skillSets ?? [])];
  const uniqueSetNames = [...new Set(requestedSetNames)];

  const globalPromptPath = input.globalPromptPath ?? resolveGlobalPromptPath(unifyDir);
  const isWorktreeRun =
    effectiveWorkspaceRoot !== null &&
    input.cwd !== null &&
    (await areDistinctPaths(effectiveWorkspaceRoot, input.cwd));

  const validated = await validateAndResolveSkillSets(skillsDir, uniqueSetNames);
  const composed = await composeLayeredInstructions({
    unifyDir,
    skillsDir,
    agentsDir,
    globalPromptPath,
    workspaceRootDir: effectiveWorkspaceRoot,
    isWorktreeRun,
    isMaintainerSession,
    sets: validated.sets,
    agent,
  });
  warnings.push(...composed.warnings);

  if (
    validated.skills.length === 0 &&
    composed.renderedInstructions.length === 0 &&
    !isWorktreeRun &&
    !isMaintainerSession &&
    warnings.length === 0 &&
    agent === null
  ) {
    return null;
  }

  const overlayId = `ovl_${NodeCrypto.randomUUID().slice(0, 12)}`;
  const tempDir = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), `${OVERLAY_TEMP_PREFIX}${overlayId}-`),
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

    const skillNames: string[] = [];
    const skillRoots: string[] = [];
    const snapshotSkills: Array<{
      readonly name: string;
      readonly skillSet: string;
      readonly sourceDir: string;
    }> = [];

    let stagedSkillsDir: string | null = null;
    if (validated.skills.length > 0 || isMaintainerSession) {
      stagedSkillsDir = NodePath.join(tempDir, "skills");
      await NodeFSP.mkdir(stagedSkillsDir, { recursive: true });

      for (const entry of validated.skills) {
        await createSymlinkOrCopy(
          entry.skill.dirPath,
          NodePath.join(stagedSkillsDir, entry.skill.name),
        );
        skillNames.push(entry.skill.name);
        skillRoots.push(entry.skill.dirPath);
        snapshotSkills.push({
          name: entry.skill.name,
          skillSet: entry.skillSet,
          sourceDir: entry.skill.dirPath,
        });
      }

      if (isMaintainerSession && !skillNames.includes(BUILTIN_MAINTAINER_SKILL_NAME)) {
        const builtinDir = NodePath.join(stagedSkillsDir, BUILTIN_MAINTAINER_SKILL_NAME);
        await NodeFSP.mkdir(builtinDir, { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(builtinDir, "SKILL.md"),
          buildMaintainerSkillMd({ unifyDir, skillsDir, agentsDir }),
          "utf8",
        );
        skillNames.push(BUILTIN_MAINTAINER_SKILL_NAME);
        skillRoots.push(builtinDir);
        snapshotSkills.push({
          name: BUILTIN_MAINTAINER_SKILL_NAME,
          skillSet: "unify-builtin",
          sourceDir: builtinDir,
        });
      }

      // Native provider directory layouts inside tempDir so provider-core stays vendor-neutral:
      // - Claude Code (--add-dir <tempDir>) reads .claude/skills/<name>/SKILL.md
      // - Antigravity (extraRoot <tempDir>) reads .agents/skills/<name>/SKILL.md and .agents/skills.json
      await createSymlinkOrCopy(stagedSkillsDir, NodePath.join(tempDir, ".claude", "skills"));
      await createSymlinkOrCopy(stagedSkillsDir, NodePath.join(tempDir, ".agents", "skills"));
      await NodeFSP.writeFile(
        NodePath.join(tempDir, ".agents", "skills.json"),
        `${JSON.stringify({ entries: [{ path: ".agents/skills" }] }, null, 2)}\n`,
        "utf8",
      );
    }

    const workspaceDir = isWorktreeRun ? effectiveWorkspaceRoot : null;
    const overlay: PersonalSkillOverlay = {
      overlayId,
      threadId: input.threadId,
      skillSets: validated.sets.map((set) => set.name),
      skillNames,
      skillRoots,
      stagedSkillsDir,
      renderedInstructions: composed.renderedInstructions,
      instructionsFilePath,
      workspaceDir,
      tempDir,
    };

    const snapshot: EffectiveOverlaySnapshot = {
      overlayId,
      threadId: input.threadId,
      providerSessionId: input.providerSessionId,
      driver: input.driver,
      createdAt: new Date().toISOString(),
      agentId: agent?.id ?? null,
      agentName: agent?.name ?? null,
      agentDefaultSkillSets: agent?.skillSets ?? [],
      skillSets: overlay.skillSets,
      skills: snapshotSkills,
      instructionLayers: composed.layers,
      renderedInstructions: composed.renderedInstructions,
      workspaceDir,
      warnings,
    };

    const recordSnapshot = async () => {
      await recordEffectiveOverlaySnapshot(input.stateDir, snapshot);
    };

    if (input.recordImmediately === true) {
      await recordSnapshot();
    }

    return { overlay, snapshot, recordSnapshot, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
