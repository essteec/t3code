import { ManagedRelay } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentSession } from "../state/session";
import { readPersonalResponse } from "./response";
import type {
  AgentsSnapshot,
  CuratedGitStatus,
  LibrarySnapshot,
  MaintainerConfig,
  MaintainerRunResult,
  PersonalAgent,
  PersonalMaintainerCli,
  SavePersonalAgentInput,
  SkillSource,
  SourceSyncDelta,
  ThreadSkillSelection,
  ThreadSkillsResponse,
} from "./types";

async function targetFor(
  environmentId: EnvironmentId,
  method: "GET" | "POST",
  path: string,
): Promise<{ url: string; credentials: RequestCredentials; headers: Record<string, string> }> {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (!prepared) throw new Error("Target environment is not connected yet.");
  const url = `${prepared.httpBaseUrl.replace(/\/+$/, "")}${path}`;
  const auth = prepared.httpAuthorization;
  if (auth === null) return { url, credentials: "include" as const, headers: {} };
  if (auth._tag === "Bearer")
    return {
      url,
      credentials: "omit" as const,
      headers: { authorization: `Bearer ${auth.token}` },
    };
  const signer = await AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
    Effect.flatMap((context) =>
      Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner).pipe(Effect.provide(context)),
    ),
    Effect.flatMap((value) =>
      Option.isNone(value)
        ? Effect.succeed(null)
        : value.value.createProof({ method, url, accessToken: auth.accessToken }),
    ),
    Effect.runPromise,
  );
  if (!signer) throw new Error("No DPoP signer is available for this remote environment.");
  return {
    url,
    credentials: "omit" as const,
    headers: { authorization: `DPoP ${auth.accessToken}`, dpop: signer },
  };
}

export async function personalFetch<T>(
  environmentId: EnvironmentId,
  path: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly body?: unknown;
    readonly signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const target = await targetFor(environmentId, method, path);
  const response = await globalThis.fetch(target.url, {
    method,
    credentials: target.credentials,
    headers: {
      ...target.headers,
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return readPersonalResponse<T>(response);
}

export const fetchPersonalAgents = (id: EnvironmentId, signal?: AbortSignal) =>
  personalFetch<AgentsSnapshot>(id, "/api/agents", { signal });
export const savePersonalAgent = (id: EnvironmentId, body: SavePersonalAgentInput) =>
  personalFetch<{ agent: PersonalAgent }>(id, "/api/agents", { method: "POST", body });
export const deletePersonalAgent = (id: EnvironmentId, agentId: string) =>
  personalFetch<{ removed: boolean }>(id, `/api/agents/${encodeURIComponent(agentId)}/delete`, {
    method: "POST",
    body: {},
  });
export const fetchSkillsLibrary = (id: EnvironmentId, signal?: AbortSignal) =>
  personalFetch<LibrarySnapshot>(id, "/api/skills/library", { signal });
export const saveSkillSource = (
  id: EnvironmentId,
  body: {
    readonly id?: string;
    readonly name: string;
    readonly url: string;
    readonly ref: string | null;
    readonly watchedPaths: ReadonlyArray<string>;
  },
) => personalFetch<{ source: SkillSource }>(id, "/api/skills/sources", { method: "POST", body });
export const deleteSkillSource = (id: EnvironmentId, sourceId: string) =>
  personalFetch<{ removed: boolean }>(
    id,
    `/api/skills/sources/${encodeURIComponent(sourceId)}/delete`,
    { method: "POST", body: {} },
  );
export const syncSkillSources = (id: EnvironmentId, sourceId?: string) =>
  personalFetch<{ deltas: ReadonlyArray<SourceSyncDelta> }>(id, "/api/skills/sync", {
    method: "POST",
    body: sourceId ? { sourceId } : {},
  });
export const pinSkillSource = (id: EnvironmentId, sourceId: string, sha?: string) =>
  personalFetch<{ sourceId: string; sha: string; pinnedAt: string }>(id, "/api/skills/pin", {
    method: "POST",
    body: sha ? { sourceId, sha } : { sourceId },
  });
export const fetchThreadSkills = (id: EnvironmentId, threadId: string, signal?: AbortSignal) =>
  personalFetch<ThreadSkillsResponse>(id, `/api/skills/threads/${encodeURIComponent(threadId)}`, {
    signal,
  });
export const updateThreadSkillsSelection = (
  id: EnvironmentId,
  threadId: string,
  selection: Pick<ThreadSkillSelection, "agentId" | "skillSets" | "skillSetsCustomized">,
) =>
  personalFetch<{ selection: ThreadSkillSelection }>(
    id,
    `/api/skills/threads/${encodeURIComponent(threadId)}/selection`,
    { method: "POST", body: selection },
  );
export const fetchMaintainerConfig = (id: EnvironmentId, signal?: AbortSignal) =>
  personalFetch<MaintainerConfig>(id, "/api/skills/maintainer/config", { signal });
export const runSkillMaintainer = (
  id: EnvironmentId,
  body: {
    readonly cli: PersonalMaintainerCli;
    readonly model?: string | null;
    readonly prompt: string;
  },
) => personalFetch<MaintainerRunResult>(id, "/api/skills/maintainer/run", { method: "POST", body });
export const fetchCuratedGitStatus = (id: EnvironmentId, signal?: AbortSignal) =>
  personalFetch<CuratedGitStatus>(id, "/api/skills/git/status", { signal });
export const commitCuratedDiff = (id: EnvironmentId, message: string) =>
  personalFetch<{ sha: string; summary: string }>(id, "/api/skills/git/commit", {
    method: "POST",
    body: { message },
  });
export const revertCuratedDiff = (id: EnvironmentId) =>
  personalFetch<{ reverted: boolean }>(id, "/api/skills/git/revert", { method: "POST", body: {} });
