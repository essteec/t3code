import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadSkillSelection } from "./types";

export interface PendingPersonalDraftSelection {
  readonly environmentId: EnvironmentId;
  readonly agentId: string | null;
  readonly skillSets: ReadonlyArray<string>;
  readonly skillSetsCustomized: boolean;
}

const pending = new Map<string, PendingPersonalDraftSelection>();

export function setPersonalDraftSelection(
  draftKey: string,
  selection: PendingPersonalDraftSelection,
): void {
  pending.set(draftKey, selection);
}

export function getPersonalDraftSelection(draftKey: string): PendingPersonalDraftSelection | null {
  return pending.get(draftKey) ?? null;
}

export function clearPersonalDraftSelection(draftKey: string): void {
  pending.delete(draftKey);
}

export async function flushPersonalDraftSelectionWith(
  draftKey: string,
  environmentId: string,
  threadId: string,
  persist: (
    environmentId: string,
    threadId: string,
    selection: Pick<ThreadSkillSelection, "agentId" | "skillSets" | "skillSetsCustomized">,
  ) => Promise<unknown>,
  options?: { readonly clearAfterFlush?: boolean },
): Promise<boolean> {
  const selection = getPersonalDraftSelection(draftKey);
  if (!selection) return false;
  if (String(selection.environmentId) !== environmentId) {
    throw new Error(
      "The selected environment changed. Review the Agent & Skills selection before sending.",
    );
  }
  await persist(environmentId, threadId, {
    agentId: selection.agentId,
    skillSets: selection.skillSets,
    skillSetsCustomized: selection.skillSetsCustomized,
  });
  if (options?.clearAfterFlush !== false) {
    clearPersonalDraftSelection(draftKey);
  }
  return true;
}
