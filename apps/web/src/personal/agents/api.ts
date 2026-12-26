import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { personalFetch } from "../skills/api";
import type { AgentsSnapshot, PersonalAgent, SavePersonalAgentPayload } from "./types";

export function fetchPersonalAgents(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return personalFetch<AgentsSnapshot>("/api/agents", { environmentId, signal });
}

export function savePersonalAgent(
  payload: SavePersonalAgentPayload,
  environmentId?: EnvironmentId | null,
) {
  return personalFetch<{ readonly agent: PersonalAgent }>("/api/agents", {
    method: "POST",
    body: payload,
    environmentId,
  });
}

export function deletePersonalAgent(agentId: string, environmentId?: EnvironmentId | null) {
  return personalFetch<{ readonly removed: boolean }>(
    `/api/agents/${encodeURIComponent(agentId)}/delete`,
    { method: "POST", body: {}, environmentId },
  );
}
