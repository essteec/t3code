import { ManagedRelay } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../../connection/runtime";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readPreparedConnection } from "../../state/session";
import type {
  GlobalPromptSnapshot,
  LibrarySnapshot,
  SkillSource,
  ThreadSkillSelection,
  ThreadSkillsResponse,
  UnifyWorkspaceInfo,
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

export async function personalFetch<T>(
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
    throw new Error("Unexpected non-JSON response from personal API.");
  }

  return parsed as T;
}

export function fetchSkillsLibrary(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return personalFetch<LibrarySnapshot>("/api/skills/library", { environmentId, signal });
}

export function addSkillSource(
  payload: {
    readonly url: string;
    readonly category?: string | null;
  },
  environmentId?: EnvironmentId | null,
) {
  return personalFetch<{ readonly source: SkillSource; readonly headSha: string }>(
    "/api/skills/sources",
    {
      method: "POST",
      body: payload,
      environmentId,
    },
  );
}

export function deleteSkillSource(sourceId: string, environmentId?: EnvironmentId | null) {
  return personalFetch<{ readonly removed: boolean }>(
    `/api/skills/sources/${encodeURIComponent(sourceId)}/delete`,
    { method: "POST", body: {}, environmentId },
  );
}

export function fetchGlobalPrompt(environmentId?: EnvironmentId | null, signal?: AbortSignal) {
  return personalFetch<GlobalPromptSnapshot>("/api/skills/global-prompt", {
    environmentId,
    signal,
  });
}

export function saveGlobalPrompt(content: string, environmentId?: EnvironmentId | null) {
  return personalFetch<GlobalPromptSnapshot>("/api/skills/global-prompt", {
    method: "POST",
    body: { content },
    environmentId,
  });
}

export function ensureMaintainerWorkspace(environmentId?: EnvironmentId | null) {
  return personalFetch<UnifyWorkspaceInfo>("/api/skills/maintainer/workspace", {
    method: "POST",
    body: {},
    environmentId,
  });
}

export function fetchThreadSkills(
  threadId: string,
  environmentId?: EnvironmentId | null,
  signal?: AbortSignal,
) {
  return personalFetch<ThreadSkillsResponse>(
    `/api/skills/threads/${encodeURIComponent(threadId)}`,
    {
      environmentId,
      signal,
    },
  );
}

export function updateThreadSkillsSelection(
  threadId: string,
  payload: {
    readonly agentId: string | null;
    readonly skillSets: ReadonlyArray<string>;
    readonly skillSetsCustomized: boolean;
  },
  environmentId?: EnvironmentId | null,
) {
  return personalFetch<{ readonly selection: ThreadSkillSelection }>(
    `/api/skills/threads/${encodeURIComponent(threadId)}/selection`,
    {
      method: "POST",
      body: payload,
      environmentId,
    },
  );
}
