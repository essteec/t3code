import type { PersonalSkillOverlay } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as ServerConfig from "../config.ts";
import { prepareThreadPersonalOverlay } from "./skills/overlay.ts";

class PersonalOverlayError extends Schema.TaggedError<
  PersonalOverlayError,
  { readonly brand: unique symbol }
>()("PersonalOverlayError", {
  message: Schema.String,
}) {}

const sessionOverlays = new Map<string, Map<string, PersonalSkillOverlay>>();

function registerSessionThreadOverlay(
  providerSessionId: string,
  threadId: string,
  overlay: PersonalSkillOverlay | undefined,
): void {
  let byThread = sessionOverlays.get(providerSessionId);
  if (byThread === undefined) {
    byThread = new Map();
    sessionOverlays.set(providerSessionId, byThread);
  }
  if (overlay === undefined) {
    byThread.delete(threadId);
  } else {
    byThread.set(threadId, overlay);
  }
}

function createOverlayResolver(
  providerSessionId: string,
): (threadId: string) => PersonalSkillOverlay | undefined {
  return (threadId) => sessionOverlays.get(providerSessionId)?.get(threadId);
}

export interface PreparePersonalSessionOverlayInput {
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly cwd: string | null;
}

export interface PreparedPersonalSessionOverlay {
  readonly overlay: PersonalSkillOverlay | undefined;
  readonly resolveSkillOverlay: (threadId: string) => PersonalSkillOverlay | undefined;
  readonly attachCleanup: (sessionScope: Scope.Closeable) => Effect.Effect<void>;
  readonly recordSnapshot: Effect.Effect<void>;
  readonly cleanup: Effect.Effect<void>;
}

/**
 * Validates and stages the initial thread's overlay BEFORE MCP/Scope allocation so validation
 * failures never leak session resources. Call `attachCleanup(sessionScope)` once the scope exists
 * and `recordSnapshot` only after `adapter.openSession` succeeds.
 */
export const preparePersonalSessionOverlay = Effect.fn("PersonalProviderHooks.prepareOverlay")(
  function* (input: PreparePersonalSessionOverlayInput) {
    const configOption = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const resolveSkillOverlay = createOverlayResolver(input.providerSessionId);

    if (Option.isNone(configOption)) {
      return {
        overlay: undefined,
        resolveSkillOverlay,
        attachCleanup: () => Effect.void,
        recordSnapshot: Effect.void,
        cleanup: Effect.void,
      } satisfies PreparedPersonalSessionOverlay;
    }

    const staged = yield* Effect.tryPromise({
      try: () =>
        prepareThreadPersonalOverlay({
          stateDir: configOption.value.stateDir,
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
          driver: input.driver,
          cwd: input.cwd,
        }),
      catch: (error) =>
        new PersonalOverlayError({
          message: error instanceof Error ? error.message : String(error),
        }),
    });

    registerSessionThreadOverlay(input.providerSessionId, input.threadId, staged?.overlay);

    const cleanup = Effect.suspend(() => {
      sessionOverlays.delete(input.providerSessionId);
      return staged === null
        ? Effect.void
        : Effect.promise(() => staged.cleanup()).pipe(Effect.ignore);
    });

    const attachCleanup = (sessionScope: Scope.Closeable) =>
      Scope.addFinalizer(sessionScope, cleanup);

    const recordSnapshot =
      staged === null
        ? Effect.void
        : Effect.promise(() => staged.recordSnapshot()).pipe(Effect.ignore);

    return {
      overlay: staged?.overlay,
      resolveSkillOverlay,
      attachCleanup,
      recordSnapshot,
      cleanup,
    } satisfies PreparedPersonalSessionOverlay;
  },
);

export interface AttachPersonalThreadOverlayInput {
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly cwd: string | null;
  readonly sessionScope: Scope.Closeable;
}

/**
 * Stages and registers a thread's overlay when attaching to an already-open multi-thread session
 * (e.g., Codex or OpenCode v2), preventing Thread A's overlay from leaking into Thread B.
 */
export const attachPersonalThreadOverlay = Effect.fn("PersonalProviderHooks.attachThreadOverlay")(
  function* (input: AttachPersonalThreadOverlayInput) {
    const configOption = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    if (Option.isNone(configOption)) {
      return;
    }

    const staged = yield* Effect.tryPromise({
      try: () =>
        prepareThreadPersonalOverlay({
          stateDir: configOption.value.stateDir,
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
          driver: input.driver,
          cwd: input.cwd,
        }),
      catch: (error) =>
        new PersonalOverlayError({
          message: error instanceof Error ? error.message : String(error),
        }),
    });

    registerSessionThreadOverlay(input.providerSessionId, input.threadId, staged?.overlay);

    if (staged !== null) {
      yield* Scope.addFinalizer(
        input.sessionScope,
        Effect.promise(() => staged.cleanup()).pipe(Effect.ignore),
      );
      yield* Effect.promise(() => staged.recordSnapshot()).pipe(Effect.ignore);
    }
  },
);
