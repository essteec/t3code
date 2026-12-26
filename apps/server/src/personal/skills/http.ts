import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import { authenticateRawRouteWithScope } from "../../http.ts";
import { isRecord, resolveSkillsDir, resolveUnifyHomeDir } from "./config.ts";
import { addSource, loadLibrarySnapshot, removeSource } from "./library.ts";
import {
  getThreadSelection,
  listEffectiveOverlaySnapshots,
  setThreadSelection,
} from "./stateStore.ts";
import { ensureUnifyWorkspace, readGlobalPrompt, writeGlobalPrompt } from "./workspace.ts";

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
      return loadLibrarySnapshot(skillsDir, resolveUnifyHomeDir());
    }).pipe(
      Effect.map((snapshot) => jsonResponse(snapshot)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const addSourceRoute = HttpRouter.add(
  "POST",
  "/api/skills/sources",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }
    return yield* runAsync(async () => {
      const skillsDir = await resolveSkillsDir();
      const result = await addSource(skillsDir, {
        url: typeof body.url === "string" ? body.url : "",
        category: typeof body.category === "string" ? body.category : null,
        allowLocalPaths: false,
      });
      return result;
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

const getGlobalPromptRoute = HttpRouter.add(
  "GET",
  "/api/skills/global-prompt",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    return yield* runAsync(() => readGlobalPrompt()).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const setGlobalPromptRoute = HttpRouter.add(
  "POST",
  "/api/skills/global-prompt",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null || typeof body.content !== "string") {
      return errorResponse("Global prompt content must be a string.", 400);
    }
    const content = body.content;
    return yield* runAsync(() => writeGlobalPrompt(content)).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

const ensureMaintainerWorkspaceRoute = HttpRouter.add(
  "POST",
  "/api/skills/maintainer/workspace",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    return yield* runAsync(() => ensureUnifyWorkspace()).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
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
          agentId: null,
          skillSets: [],
          skillSetsCustomized: false,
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
    const agentId =
      typeof body.agentId === "string" && body.agentId.trim().length > 0
        ? body.agentId.trim()
        : null;
    const skillSets = Array.isArray(body.skillSets)
      ? body.skillSets.filter((item): item is string => typeof item === "string")
      : [];
    const skillSetsCustomized = body.skillSetsCustomized === true;
    return yield* runAsync(() =>
      setThreadSelection(config.stateDir, {
        threadId,
        agentId,
        skillSets,
        skillSetsCustomized,
      }),
    ).pipe(
      Effect.map((selection) => jsonResponse({ selection })),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

export const layer = Layer.mergeAll(
  libraryRoute,
  addSourceRoute,
  deleteSourceRoute,
  getGlobalPromptRoute,
  setGlobalPromptRoute,
  ensureMaintainerWorkspaceRoute,
  getThreadSkillsRoute,
  setThreadSkillsRoute,
);
