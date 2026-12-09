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

export interface PreparePersonalSessionOverlayInput {
  readonly threadId: string;
  readonly providerSessionId: string;
  readonly driver: string;
  readonly cwd: string | null;
  readonly workspaceRootDir: string | null;
  readonly sessionScope: Scope.Closeable;
}

/**
 * Single provider-launch seam for personal extensions.
 * Validates and stages the thread's ephemeral Skill Set overlay and registers teardown on sessionScope.
 */
export const preparePersonalSessionOverlay = Effect.fn("PersonalProviderHooks.prepareOverlay")(
  function* (input: PreparePersonalSessionOverlayInput) {
    const configOption = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    if (Option.isNone(configOption)) {
      return undefined as PersonalSkillOverlay | undefined;
    }
    const staged = yield* Effect.tryPromise({
      try: () =>
        prepareThreadPersonalOverlay({
          stateDir: configOption.value.stateDir,
          threadId: input.threadId,
          providerSessionId: input.providerSessionId,
          driver: input.driver,
          cwd: input.cwd,
          workspaceRootDir: input.workspaceRootDir,
        }),
      catch: (error) =>
        new PersonalOverlayError({
          message: error instanceof Error ? error.message : String(error),
        }),
    });

    if (staged === null) {
      return undefined as PersonalSkillOverlay | undefined;
    }

    yield* Scope.addFinalizer(
      input.sessionScope,
      Effect.promise(() => staged.cleanup()).pipe(Effect.ignore),
    );

    return staged.overlay;
  },
);
