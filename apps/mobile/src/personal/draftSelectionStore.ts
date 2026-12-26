import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { updateThreadSkillsSelection } from "./api";
import { flushPersonalDraftSelectionWith } from "./draftSelectionState";

export {
  clearPersonalDraftSelection,
  getPersonalDraftSelection,
  setPersonalDraftSelection,
} from "./draftSelectionState";

export function flushPersonalDraftSelection(
  draftKey: string,
  environmentId: string,
  threadId: string,
  options?: { readonly clearAfterFlush?: boolean },
): Promise<boolean> {
  return flushPersonalDraftSelectionWith(
    draftKey,
    environmentId,
    threadId,
    (envId, tid, selection) =>
      updateThreadSkillsSelection(EnvironmentId.make(envId), tid, selection),
    options,
  );
}
