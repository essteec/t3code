import type { EnvironmentId } from "@t3tools/contracts";

import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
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

async function resolveSkillsRequestTarget(
  pathname: string,
  environmentId?: EnvironmentId | null,
): Promise<{
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials;
}> {
  if (environmentId) {
    const prepared = readPreparedConnection(environmentId);
    if (prepared) {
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
        headers: { authorization: `Bearer ${auth.accessToken}` },
        credentials: "omit",
      };
    }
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
    readonly method?: "GET" | "POST" | "PUT" | "DELETE";
    readonly body?: unknown;
    readonly environmentId?: EnvironmentId | null | undefined;
  },
): Promise<T> {
  const target = await resolveSkillsRequestTarget(pathname, options?.environmentId);
  const headers: Record<string, string> = { ...target.headers };
  if (options?.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const response = await globalThis.fetch(target.url, {
    method: options?.method ?? "GET",
    headers,
    credentials: target.credentials,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const serverError =
      typeof parsed === "object" &&
      parsed !== null &&
      "error" in parsed &&
      typeof parsed.error === "string"
        ? parsed.error
        : `Request failed with HTTP ${response.status}`;
    throw new Error(serverError);
  }

  return parsed as T;
}

export function fetchSkillsLibrary(environmentId?: EnvironmentId | null) {
  return skillsFetch<LibrarySnapshot>("/api/skills/library", { environmentId });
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
    `/api/skills/sources/${encodeURIComponent(sourceId)}`,
    { method: "DELETE", environmentId },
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

export function fetchCuratedGitStatus(environmentId?: EnvironmentId | null) {
  return skillsFetch<CuratedGitStatus>("/api/skills/git/status", { environmentId });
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

export function fetchMaintainerConfig(environmentId?: EnvironmentId | null) {
  return skillsFetch<MaintainerConfig>("/api/skills/maintainer/config", { environmentId });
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

export function fetchSkillProfiles(environmentId?: EnvironmentId | null) {
  return skillsFetch<{ readonly profiles: ReadonlyArray<AgentProfile> }>("/api/skills/profiles", {
    environmentId,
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
    `/api/skills/profiles/${encodeURIComponent(profileId)}`,
    { method: "DELETE", environmentId },
  );
}

export function fetchThreadSkills(threadId: string, environmentId?: EnvironmentId | null) {
  return skillsFetch<ThreadSkillsResponse>(`/api/skills/threads/${encodeURIComponent(threadId)}`, {
    environmentId,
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
      method: "PUT",
      body: payload,
      environmentId,
    },
  );
}
