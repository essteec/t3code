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

export interface SavePersonalAgentPayload {
  readonly id?: string;
  readonly mode?: "create" | "upsert";
  readonly name: string;
  readonly description?: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly runtimeMode?: PersonalAgentRuntimeMode | null;
  readonly workspaceMode?: PersonalAgentWorkspaceMode | null;
  readonly provider?: string | null;
  readonly model?: string | null;
  readonly roleInstructions?: string;
}
