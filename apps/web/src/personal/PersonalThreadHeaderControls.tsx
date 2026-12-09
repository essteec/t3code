import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { ThreadSkillsControl } from "./skills/ThreadSkillsControl";

interface PersonalThreadHeaderControlsProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** Single thread-header extension slot for personal modular features. */
export function PersonalThreadHeaderControls({
  environmentId,
  threadId,
}: PersonalThreadHeaderControlsProps) {
  return <ThreadSkillsControl environmentId={environmentId} threadId={threadId} />;
}
