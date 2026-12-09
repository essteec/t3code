import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { isRecord, resolveSkillsDir } from "./config.ts";
import { commitCuratedChanges, getCuratedGitStatus, revertCuratedChanges } from "./git.ts";
import {
  loadLibrarySnapshot,
  pinSourceById,
  removeSource,
  syncAllSources,
  syncSourceById,
  upsertSource,
} from "./library.ts";
import {
  LOCKED_MAINTAINER_INSTRUCTIONS,
  MAINTAINER_CLI_DESCRIPTORS,
  isSupportedMaintainerCli,
  runLockedMaintainer,
} from "./maintainer.ts";
import {
  getThreadSelection,
  listEffectiveOverlaySnapshots,
  listProfiles,
  removeProfile,
  setThreadSelection,
  upsertProfile,
} from "./stateStore.ts";

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

function jsonResponse(body: unknown, status = 200) {
  return HttpServerResponse.text(JSON.stringify(body), {
    status,
    contentType: "application/json; charset=utf-8",
    headers: NO_STORE_HEADERS,
  });
}

function errorResponse(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : String(error);
  return jsonResponse({ error: message }, status);
}

function readPathSegment(url: string, prefix: string, suffix = ""): string | null {
  const pathname = url.split("?", 2)[0] ?? "";
  if (!pathname.startsWith(prefix)) return null;
  let remainder = pathname.slice(prefix.length);
  if (suffix.length > 0) {
    if (!remainder.endsWith(suffix)) return null;
    remainder = remainder.slice(0, -suffix.length);
  }
  const trimmed = remainder.replace(/^\/+|\/+$/g, "");
  if (trimmed.length === 0 || trimmed.includes("/")) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return null;
  }
}

const readJsonBody = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const parsed = yield* request.json.pipe(Effect.option);
  if (parsed._tag === "None" || !isRecord(parsed.value)) {
    return null;
  }
  return parsed.value;
});

class PersonalSkillsRequestError extends Schema.TaggedError<
  PersonalSkillsRequestError,
  { readonly brand: unique symbol }
>()("PersonalSkillsRequestError", {
  message: Schema.String,
}) {}

function runAsync<A>(thunk: (signal: AbortSignal) => Promise<A>) {
  return Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new PersonalSkillsRequestError({
        message: error instanceof Error ? error.message : String(error),
      }),
  });
}

const libraryRoute = HttpRouter.add(
  "GET",
  "/api/skills/library",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      return loadLibrarySnapshot(skillsDir);
    }).pipe(
      Effect.map((snapshot) => jsonResponse(snapshot)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const upsertSourceRoute = HttpRouter.add(
  "POST",
  "/api/skills/sources",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }
    const watchedPaths = Array.isArray(body.watchedPaths)
      ? body.watchedPaths.filter((item): item is string => typeof item === "string")
      : [];
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      const source = await upsertSource(skillsDir, {
        ...(typeof body.id === "string" ? { id: body.id } : {}),
        name: typeof body.name === "string" ? body.name : "",
        url: typeof body.url === "string" ? body.url : "",
        ref: typeof body.ref === "string" ? body.ref : null,
        watchedPaths,
        allowLocalPaths: false,
      });
      return { source };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

// POST instead of DELETE so Electron and cross-origin clients stay within upstream browserApiCorsAllowedMethods.
const deleteSourceRoute = HttpRouter.add(
  "POST",
  "/api/skills/sources/:sourceId/delete",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const sourceId = readPathSegment(request.url, "/api/skills/sources/", "/delete");
    if (!sourceId) {
      return errorResponse("Missing sourceId.", 400);
    }
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      const removed = await removeSource(skillsDir, sourceId);
      return { removed };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const syncRoute = HttpRouter.add(
  "POST",
  "/api/skills/sync",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    const sourceId =
      body !== null && typeof body.sourceId === "string" && body.sourceId.trim().length > 0
        ? body.sourceId.trim()
        : null;

    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      const deltas = sourceId
        ? [await syncSourceById(skillsDir, sourceId, { allowLocalPaths: false })]
        : await syncAllSources(skillsDir, { allowLocalPaths: false });
      return { deltas };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const pinRoute = HttpRouter.add(
  "POST",
  "/api/skills/pin",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null || typeof body.sourceId !== "string" || body.sourceId.trim().length === 0) {
      return errorResponse("sourceId is required.", 400);
    }
    const sourceId = body.sourceId.trim();
    const sha = typeof body.sha === "string" ? body.sha : undefined;
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      return pinSourceById(skillsDir, sourceId, sha);
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const gitStatusRoute = HttpRouter.add(
  "GET",
  "/api/skills/git/status",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      return getCuratedGitStatus(skillsDir);
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const gitCommitRoute = HttpRouter.add(
  "POST",
  "/api/skills/git/commit",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null || typeof body.message !== "string") {
      return errorResponse("Commit message is required.", 400);
    }
    const message = body.message;
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      return commitCuratedChanges(skillsDir, message);
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const gitRevertRoute = HttpRouter.add(
  "POST",
  "/api/skills/git/revert",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      await revertCuratedChanges(skillsDir);
      return { reverted: true };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const maintainerConfigRoute = HttpRouter.add(
  "GET",
  "/api/skills/maintainer/config",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      return {
        skillsDir,
        locked: true,
        instructions: LOCKED_MAINTAINER_INSTRUCTIONS,
        clis: MAINTAINER_CLI_DESCRIPTORS,
      };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const maintainerRunRoute = HttpRouter.add(
  "POST",
  "/api/skills/maintainer/run",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }
    // Enforce locked Maintainer contract: callers cannot override instructions, scope, or skills.
    if ("instructions" in body || "cwd" in body || "skillsDir" in body || "skillSets" in body) {
      return errorResponse(
        "Skill Maintainer scope, instructions, and skill configuration are locked and cannot be overridden.",
        403,
      );
    }
    if (!isSupportedMaintainerCli(body.cli)) {
      return errorResponse("Unsupported CLI selected for Skill Maintainer.", 400);
    }
    if (typeof body.prompt !== "string" || body.prompt.trim().length === 0) {
      return errorResponse("Maintainer prompt is required.", 400);
    }

    const cli = body.cli;
    const model = typeof body.model === "string" ? body.model : null;
    const prompt = body.prompt;

    return yield* runAsync(async (signal) => {
      const skillsDir = await resolveSkillsDir();
      return runLockedMaintainer(skillsDir, { cli, model, prompt }, undefined, signal);
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const listProfilesRoute = HttpRouter.add(
  "GET",
  "/api/skills/profiles",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const config = yield* ServerConfig.ServerConfig;
    return yield* runAsync(() => listProfiles(config.stateDir)).pipe(
      Effect.map((profiles) => jsonResponse({ profiles })),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const upsertProfileRoute = HttpRouter.add(
  "POST",
  "/api/skills/profiles",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const config = yield* ServerConfig.ServerConfig;
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }
    const skillSets = Array.isArray(body.skillSets)
      ? body.skillSets.filter((item): item is string => typeof item === "string")
      : [];
    return yield* runAsync(() =>
      upsertProfile(config.stateDir, {
        ...(typeof body.id === "string" ? { id: body.id } : {}),
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : "",
        defaultCli: isSupportedMaintainerCli(body.defaultCli) ? body.defaultCli : null,
        defaultModel: typeof body.defaultModel === "string" ? body.defaultModel : null,
        skillSets,
        roleInstructions: typeof body.roleInstructions === "string" ? body.roleInstructions : "",
      }),
    ).pipe(
      Effect.map((profile) => jsonResponse({ profile })),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const deleteProfileRoute = HttpRouter.add(
  "POST",
  "/api/skills/profiles/:profileId/delete",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const config = yield* ServerConfig.ServerConfig;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const profileId = readPathSegment(request.url, "/api/skills/profiles/", "/delete");
    if (!profileId) {
      return errorResponse("Missing profileId.", 400);
    }
    return yield* runAsync(() => removeProfile(config.stateDir, profileId)).pipe(
      Effect.map((removed) => jsonResponse({ removed })),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const getThreadSkillsRoute = HttpRouter.add(
  "GET",
  "/api/skills/threads/:threadId",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const config = yield* ServerConfig.ServerConfig;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const threadId = readPathSegment(request.url, "/api/skills/threads/");
    if (!threadId) {
      return errorResponse("Missing threadId.", 400);
    }
    return yield* runAsync(async () => {
      const [selection, overlays] = await Promise.all([
        getThreadSelection(config.stateDir, threadId),
        listEffectiveOverlaySnapshots(config.stateDir, threadId),
      ]);
      return {
        threadId,
        selection: selection ?? {
          threadId,
          profileId: null,
          skillSets: [],
          updatedAt: "",
        },
        overlays,
      };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const setThreadSkillsRoute = HttpRouter.add(
  "POST",
  "/api/skills/threads/:threadId/selection",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const config = yield* ServerConfig.ServerConfig;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const threadId = readPathSegment(request.url, "/api/skills/threads/", "/selection");
    if (!threadId) {
      return errorResponse("Missing threadId.", 400);
    }
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }
    const profileId =
      typeof body.profileId === "string" && body.profileId.trim().length > 0
        ? body.profileId.trim()
        : null;
    const skillSets = Array.isArray(body.skillSets)
      ? body.skillSets.filter((item): item is string => typeof item === "string")
      : [];
    return yield* runAsync(() =>
      setThreadSelection(config.stateDir, {
        threadId,
        profileId,
        skillSets,
      }),
    ).pipe(
      Effect.map((selection) => jsonResponse({ selection })),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

export const layer = Layer.mergeAll(
  libraryRoute,
  upsertSourceRoute,
  deleteSourceRoute,
  syncRoute,
  pinRoute,
  gitStatusRoute,
  gitCommitRoute,
  gitRevertRoute,
  maintainerConfigRoute,
  maintainerRunRoute,
  listProfilesRoute,
  upsertProfileRoute,
  deleteProfileRoute,
  getThreadSkillsRoute,
  setThreadSkillsRoute,
);
