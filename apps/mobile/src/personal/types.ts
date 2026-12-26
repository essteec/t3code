import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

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
export interface SkillSource {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly category: string | null;
  readonly relativePath: string;
  readonly watchedPaths: ReadonlyArray<string>;
}
export interface SourceWithStatus {
  readonly source: SkillSource;
  readonly reviewedSha: string | null;
  readonly mirrorExists: boolean;
  readonly headSha: string | null;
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
  readonly unifyDir: string;
  readonly skillsDir: string;
  readonly sources: ReadonlyArray<SourceWithStatus>;
  readonly categories: ReadonlyArray<string>;
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly issues: ReadonlyArray<ValidationIssue>;
}
export interface GlobalPromptSnapshot {
  readonly filePath: string;
  readonly content: string;
}
export interface ThreadSkillSelection {
  readonly threadId: string;
  readonly agentId: string | null;
  readonly skillSets: ReadonlyArray<string>;
  readonly skillSetsCustomized: boolean;
  readonly updatedAt: string;
}
export interface InstructionLayerRecord {
  readonly layer: "global" | "workspace" | "skill-set" | "agent" | "maintainer";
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
