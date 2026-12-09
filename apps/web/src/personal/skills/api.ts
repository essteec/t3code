import { ManagedRelay } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readPreparedConnection } from "../../state/session";
import type {
  AgentProfile,
  CuratedGitStatus,
  LibrarySnapshot,
  MaintainerConfig,
  MaintainerRunResult,
  PersonalMaintainerCli,
  SkillSource,
  SourceSyncDelta,
  ThreadSkillSelection,
  ThreadSkillsResponse,
} from "./types";

async function buildDpopHeaders(
  method: "GET" | "POST",
  url: string,
  accessToken: string,
): Promise<Record<string, string>> {
  const effect = AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
    Effect.flatMap((context) =>
      Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner).pipe(Effect.provide(context)),
    ),
    Effect.flatMap((signer) => {
      if (Option.isNone(signer)) {
        return Effect.succeed<string | null>(null);
      }
      return signer.value.createProof({ method, url, accessToken });
    }),
  );
  const proof = await Effect.runPromise(effect);
  if (proof === null) {
    throw new Error("No DPoP signer is available for this remote environment.");
  }
  return {
    authorization: `DPoP ${accessToken}`,
    dpop: proof,
  };
}

async function resolveSkillsRequestTarget(
  method: "GET" | "POST",
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials;
}> {
  if (environmentId != null) {
    const prepared = readPreparedConnection(environmentId);
    if (!prepared) {
      throw new Error("Target environment is not connected yet.");
    }
    const base = prepared.httpBaseUrl.replace(/\/+$/, "");
    const url = `${base}${pathname}`;
    const auth = prepared.httpAuthorization;
    if (auth === null) {
      return { url, headers: {}, credentials: "include" };
    }
    if (auth._tag === "Bearer") {
      return {
        url,
        headers: { authorization: `Bearer ${auth.token}` },
        credentials: "omit",
      };
    }
    return {
      url,
      headers: await buildDpopHeaders(method, url, auth.accessToken),
      credentials: "omit",
    };
  }

  const url = resolvePrimaryEnvironmentHttpUrl(pathname);
  const bearerToken = await readDesktopPrimaryBearerToken().catch(() => null);
  if (bearerToken) {
    return {
      url,
      headers: { authorization: `Bearer ${bearerToken}` },
      credentials: "omit",
    };
  }
  return { url, headers: {}, credentials: "include" };
}

async function skillsFetch<T>(
  pathname: string,
  options?: {
    readonly method?: "GET" | "POST";
    readonly body?: unknown;
    readonly environmentId?: EnvironmentId | null | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<T> {
  const method = options?.method ?? "GET";
  const target = await resolveSkillsRequestTarget(method, pathname, options?.environmentId);
  const headers: Record<string, string> = { ...target.headers };
  if (options?.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const response = await globalThis.fetch(target.url, {
    method,
    headers,
    credentials: target.credentials,
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await response.text();
  let parsed: unknown = null;
  let parseFailed = false;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parseFailed = true;
    }
  }

  if (!response.ok) {
    const serverError =
      !parseFailed &&
      typeof parsed === "object" &&
      parsed !== null &&
      "error" in parsed &&
      typeof parsed.error === "string"
        ? parsed.error
        : `Request failed with HTTP ${response.status}`;
    throw new Error(serverError);
  }

  if (parseFailed || text.length === 0) {
    throw new Error("Unexpected non-JSON response from skills API.");
  }

  return parsed as T;
}

export function fetchSkillsLibrary(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return skillsFetch<LibrarySnapshot>("/api/skills/library", { environmentId, signal });
}

export function saveSkillSource(
  payload: {
    readonly id?: string;
    readonly name: string;
    readonly url: string;
    readonly ref?: string | null;
    readonly watchedPaths: ReadonlyArray<string>;
  },
  environmentId?: EnvironmentId | null,
) {
  return skillsFetch<{ readonly source: SkillSource }>("/api/skills/sources", {
    method: "POST",
    body: payload,
    environmentId,
  });
}

export function deleteSkillSource(sourceId: string, environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly removed: boolean }>(
    `/api/skills/sources/${encodeURIComponent(sourceId)}/delete`,
    { method: "POST", body: {}, environmentId },
  );
}

export function syncSkillSources(sourceId?: string, environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly deltas: ReadonlyArray<SourceSyncDelta> }>("/api/skills/sync", {
    method: "POST",
    body: sourceId ? { sourceId } : {},
    environmentId,
  });
}

export function pinSkillSource(
  sourceId: string,
  sha?: string,
  environmentId?: EnvironmentId | null,
) {
  return skillsFetch<{
    readonly sourceId: string;
    readonly sha: string;
    readonly pinnedAt: string;
  }>("/api/skills/pin", {
    method: "POST",
    body: sha ? { sourceId, sha } : { sourceId },
    environmentId,
  });
}

export function fetchCuratedGitStatus(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return skillsFetch<CuratedGitStatus>("/api/skills/git/status", { environmentId, signal });
}

export function commitCuratedDiff(message: string, environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly sha: string; readonly summary: string }>("/api/skills/git/commit", {
    method: "POST",
    body: { message },
    environmentId,
  });
}

export function revertCuratedDiff(environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly reverted: boolean }>("/api/skills/git/revert", {
    method: "POST",
    body: {},
    environmentId,
  });
}

export function fetchMaintainerConfig(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return skillsFetch<MaintainerConfig>("/api/skills/maintainer/config", { environmentId, signal });
}

export function runSkillMaintainer(
  payload: {
    readonly cli: PersonalMaintainerCli;
    readonly model?: string | null;
    readonly prompt: string;
  },
  environmentId?: EnvironmentId | null,
) {
  return skillsFetch<MaintainerRunResult>("/api/skills/maintainer/run", {
    method: "POST",
    body: payload,
    environmentId,
  });
}

export function fetchSkillProfiles(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return skillsFetch<{ readonly profiles: ReadonlyArray<AgentProfile> }>("/api/skills/profiles", {
    environmentId,
    signal,
  });
}

export function saveSkillProfile(
  payload: {
    readonly id?: string;
    readonly name: string;
    readonly description?: string;
    readonly defaultCli?: PersonalMaintainerCli | null;
    readonly defaultModel?: string | null;
    readonly skillSets: ReadonlyArray<string>;
    readonly roleInstructions?: string;
  },
  environmentId?: EnvironmentId | null,
) {
  return skillsFetch<{ readonly profile: AgentProfile }>("/api/skills/profiles", {
    method: "POST",
    body: payload,
    environmentId,
  });
}

export function deleteSkillProfile(profileId: string, environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly removed: boolean }>(
    `/api/skills/profiles/${encodeURIComponent(profileId)}/delete`,
    { method: "POST", body: {}, environmentId },
  );
}

export function fetchThreadSkills(
  threadId: string,
  environmentId?: EnvironmentId | null,
  signal?: AbortSignal,
) {
  return skillsFetch<ThreadSkillsResponse>(`/api/skills/threads/${encodeURIComponent(threadId)}`, {
    environmentId,
    signal,
  });
}

export function updateThreadSkillsSelection(
  threadId: string,
  payload: {
    readonly profileId: string | null;
    readonly skillSets: ReadonlyArray<string>;
  },
  environmentId?: EnvironmentId | null,
) {
  return skillsFetch<{ readonly selection: ThreadSkillSelection }>(
    `/api/skills/threads/${encodeURIComponent(threadId)}/selection`,
    {
      method: "POST",
      body: payload,
      environmentId,
    },
  );
}
