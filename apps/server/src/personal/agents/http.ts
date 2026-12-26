import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { authenticateRawRouteWithScope } from "../../http.ts";
import { isRecord, resolveAgentsDir } from "../skills/config.ts";
import {
  deleteAgent,
  isValidRuntimeMode,
  isValidWorkspaceMode,
  listAgentsSnapshot,
  saveAgent,
} from "./store.ts";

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

class PersonalAgentsRequestError extends Schema.TaggedError<
  PersonalAgentsRequestError,
  { readonly brand: unique symbol }
>()("PersonalAgentsRequestError", {
  message: Schema.String,
}) {}

function runAsync<A>(thunk: () => Promise<A>) {
  return Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new PersonalAgentsRequestError({
        message: error instanceof Error ? error.message : String(error),
      }),
  });
}

const listAgentsRoute = HttpRouter.add(
  "GET",
  "/api/agents",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    return yield* runAsync(async () => {
      const agentsDir = await resolveAgentsDir();
      return listAgentsSnapshot(agentsDir);
    }).pipe(
      Effect.map((snapshot) => jsonResponse(snapshot)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 500))),
    );
  }),
);

const saveAgentRoute = HttpRouter.add(
  "POST",
  "/api/agents",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const body = yield* readJsonBody;
    if (body === null) {
      return errorResponse("Invalid JSON body.", 400);
    }

    if (
      body.runtimeMode !== undefined &&
      body.runtimeMode !== null &&
      body.runtimeMode !== "" &&
      !isValidRuntimeMode(body.runtimeMode)
    ) {
      return errorResponse(`Invalid runtimeMode "${String(body.runtimeMode)}".`, 400);
    }
    if (
      body.workspaceMode !== undefined &&
      body.workspaceMode !== null &&
      body.workspaceMode !== "" &&
      !isValidWorkspaceMode(body.workspaceMode)
    ) {
      return errorResponse(`Invalid workspaceMode "${String(body.workspaceMode)}".`, 400);
    }

    const skillSets = Array.isArray(body.skillSets)
      ? body.skillSets.filter((item): item is string => typeof item === "string")
      : [];

    const runtimeMode = isValidRuntimeMode(body.runtimeMode) ? body.runtimeMode : null;
    const workspaceMode = isValidWorkspaceMode(body.workspaceMode) ? body.workspaceMode : null;
    const mode = body.mode === "create" ? "create" : "upsert";

    return yield* runAsync(async () => {
      const agentsDir = await resolveAgentsDir();
      const agent = await saveAgent(agentsDir, {
        ...(typeof body.id === "string" && body.id.trim().length > 0 ? { id: body.id } : {}),
        mode,
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : "",
        skillSets,
        runtimeMode,
        workspaceMode,
        provider: typeof body.provider === "string" ? body.provider : null,
        model: typeof body.model === "string" ? body.model : null,
        roleInstructions: typeof body.roleInstructions === "string" ? body.roleInstructions : "",
      });
      return { agent };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

// POST instead of DELETE so Electron and cross-origin clients stay within upstream browserApiCorsAllowedMethods.
const deleteAgentRoute = HttpRouter.add(
  "POST",
  "/api/agents/:agentId/delete",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const agentId = readPathSegment(request.url, "/api/agents/", "/delete");
    if (!agentId) {
      return errorResponse("Missing agentId.", 400);
    }
    return yield* runAsync(async () => {
      const agentsDir = await resolveAgentsDir();
      const removed = await deleteAgent(agentsDir, agentId);
      return { removed };
    }).pipe(
      Effect.map((result) => jsonResponse(result)),
      Effect.catch((error) => Effect.succeed(errorResponse(error, 400))),
    );
  }),
);

export const layer = Layer.mergeAll(listAgentsRoute, saveAgentRoute, deleteAgentRoute);
