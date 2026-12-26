import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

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
  return (
    <ThreadSkillsControl
      key={`${environmentId}:${threadId}`}
      environmentId={environmentId}
      threadId={threadId}
    />
  );
}
