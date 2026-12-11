export const PERSONAL_AGENT_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const;

export type PersonalAgentRuntimeMode = (typeof PERSONAL_AGENT_RUNTIME_MODES)[number];

export const PERSONAL_AGENT_WORKSPACE_MODES = ["local", "worktree"] as const;

export type PersonalAgentWorkspaceMode = (typeof PERSONAL_AGENT_WORKSPACE_MODES)[number];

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
