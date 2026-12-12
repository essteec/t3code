import type { RuntimeMode } from "@t3tools/contracts";

export type PersonalAgentRuntimeMode = RuntimeMode;
export type PersonalAgentWorkspaceMode = "local" | "worktree";
export interface PersonalAgent {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly runtimeMode: PersonalAgentRuntimeMode | null;
  readonly workspaceMode: PersonalAgentWorkspaceMode | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly roleInstructions: string;
  readonly filePath: string;
  readonly updatedAt: string;
}
export interface AgentValidationIssue {
  readonly file: string;
  readonly message: string;
}
export interface AgentsSnapshot {
  readonly agentsDir: string;
  readonly agents: ReadonlyArray<PersonalAgent>;
  readonly issues: ReadonlyArray<AgentValidationIssue>;
}
export interface SavePersonalAgentInput {
  readonly id?: string;
  readonly mode?: "create" | "upsert";
  readonly name: string;
  readonly description?: string;
  readonly skillSets?: ReadonlyArray<string>;
  readonly runtimeMode?: PersonalAgentRuntimeMode | null;
  readonly workspaceMode?: PersonalAgentWorkspaceMode | null;
  readonly provider?: string | null;
  readonly model?: string | null;
  readonly roleInstructions?: string;
}
export type PersonalMaintainerCli = "claude-code" | "codex" | "opencode" | "agy" | "pi";
export interface SkillSource {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly ref: string | null;
  readonly watchedPaths: ReadonlyArray<string>;
}
export interface WatchedFileDelta {
  readonly status: string;
  readonly path: string;
}
export interface SourceSyncDelta {
  readonly sourceId: string;
  readonly mirrorDir: string;
  readonly headSha: string | null;
  readonly pinnedSha: string | null;
  readonly hasChanges: boolean;
  readonly changedFiles: ReadonlyArray<WatchedFileDelta>;
  readonly diff: string;
  readonly syncedAt: string | null;
  readonly error: string | null;
}
export interface SourceWithStatus {
  readonly source: SkillSource;
  readonly pinnedSha: string | null;
  readonly pinnedAt: string | null;
  readonly mirrorExists: boolean;
  readonly headSha: string | null;
  readonly delta: SourceSyncDelta | null;
}
export interface SkillEntry {
  readonly name: string;
  readonly dirPath: string;
  readonly skillMdPath: string;
  readonly description: string | null;
  readonly hasSupportingFiles: boolean;
}
export interface SkillSetEntry {
  readonly name: string;
  readonly dirPath: string;
  readonly skills: ReadonlyArray<SkillEntry>;
  readonly hasRules: boolean;
  readonly rulesPreview: string | null;
  readonly sourcesMd: string | null;
}
export interface ValidationIssue {
  readonly file: string;
  readonly message: string;
}
export interface LibrarySnapshot {
  readonly skillsDir: string;
  readonly sources: ReadonlyArray<SourceWithStatus>;
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly issues: ReadonlyArray<ValidationIssue>;
}
export interface ThreadSkillSelection {
  readonly threadId: string;
  readonly agentId: string | null;
  readonly skillSets: ReadonlyArray<string>;
  readonly skillSetsCustomized: boolean;
  readonly updatedAt: string;
}
export interface InstructionLayerRecord {
  readonly layer: "global" | "workspace" | "skill-set" | "agent";
  readonly label: string;
  readonly sourcePath: string | null;
  readonly length: number;
}
export interface EffectiveOverlaySnapshot {
  readonly overlayId: string;
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly createdAt: string;
  readonly agentId: string | null;
  readonly agentName: string | null;
  readonly agentDefaultSkillSets: ReadonlyArray<string>;
  readonly skillSets: ReadonlyArray<string>;
  readonly skills: ReadonlyArray<{
    readonly name: string;
    readonly skillSet: string;
    readonly sourceDir: string;
  }>;
  readonly instructionLayers: ReadonlyArray<InstructionLayerRecord>;
  readonly renderedInstructions: string;
  readonly workspaceDir: string | null;
  readonly warnings: ReadonlyArray<string>;
}
export interface ThreadSkillsResponse {
  readonly threadId: string;
  readonly selection: ThreadSkillSelection;
  readonly overlays: ReadonlyArray<EffectiveOverlaySnapshot>;
}
export interface CuratedGitStatus {
  readonly branch: string;
  readonly dirty: boolean;
  readonly files: ReadonlyArray<{ readonly status: string; readonly path: string }>;
  readonly diff: string;
}
export interface MaintainerCliDescriptor {
  readonly id: PersonalMaintainerCli;
  readonly label: string;
  readonly sandboxed: boolean;
  readonly defaultModelHint: string;
}
export interface MaintainerConfig {
  readonly skillsDir: string;
  readonly locked: boolean;
  readonly instructions: string;
  readonly clis: ReadonlyArray<MaintainerCliDescriptor>;
}
export interface MaintainerRunResult {
  readonly cli: PersonalMaintainerCli;
  readonly model: string | null;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}
