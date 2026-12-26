import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { readPersonalResponse } from "./response";
import {
  clearPersonalDraftSelection,
  flushPersonalDraftSelectionWith,
  getPersonalDraftSelection,
  setPersonalDraftSelection,
} from "./draftSelectionState";
import {
  findMatchingServerProvider,
  formatProviderLabel,
  resolveAgentModelSelection,
} from "./providerMapping";

type TestProvider = Parameters<typeof findMatchingServerProvider>[0][number];

function makeProvider(input: {
  instanceId: string;
  driver: string;
  enabled?: boolean;
  status?: string;
  displayName?: string;
  models?: ReadonlyArray<{ slug: string; isDefault?: boolean }>;
}): TestProvider {
  return {
    instanceId: input.instanceId,
    driver: input.driver,
    enabled: input.enabled ?? true,
    status: input.status ?? "ready",
    displayName: input.displayName,
    models: input.models ?? [],
  } as unknown as TestProvider;
}

describe("mobile personal agent helpers", () => {
  beforeEach(() => {
    clearPersonalDraftSelection("draft-1");
  });

  it("maps provider aliases, trims whitespace, and resolves default or model-only selections", () => {
    const disabledClaude = makeProvider({
      instanceId: "claude-disabled",
      driver: "claudeAgent",
      enabled: false,
      status: "disabled",
      models: [{ slug: "sonnet", isDefault: true }],
    });
    const enabledClaude = makeProvider({
      instanceId: "claude-primary",
      driver: "claudeAgent",
      models: [{ slug: "sonnet", isDefault: true }, { slug: "opus" }],
    });
    const agy = makeProvider({
      instanceId: "agy-default",
      driver: "antigravity",
      models: [{ slug: "gemini-pro", isDefault: true }],
    });

    expect(findMatchingServerProvider([disabledClaude, enabledClaude], "  claude-code  ")).toBe(
      enabledClaude,
    );
    expect(findMatchingServerProvider([agy], "agy")).toBe(agy);
    expect(findMatchingServerProvider([agy], "   ")).toBeNull();
    expect(formatProviderLabel("claude-code")).toBe("Claude Code");
    expect(
      formatProviderLabel("claude-work", [
        makeProvider({
          instanceId: "claude-work",
          driver: "claudeAgent",
          displayName: "Claude Work",
        }),
      ]),
    ).toBe("Claude Work");

    expect(
      resolveAgentModelSelection({
        agentProvider: "claude-code",
        agentModel: null,
        providers: [disabledClaude, enabledClaude],
        currentInstanceId: null,
      }),
    ).toEqual({ kind: "resolved", selection: { instanceId: "claude-primary", model: "sonnet" } });

    expect(
      resolveAgentModelSelection({
        agentProvider: null,
        agentModel: "gemini-pro",
        providers: [enabledClaude, agy],
        currentInstanceId: enabledClaude.instanceId,
      }),
    ).toEqual({ kind: "resolved", selection: { instanceId: "agy-default", model: "gemini-pro" } });

    expect(
      resolveAgentModelSelection({
        agentProvider: "claude-code",
        agentModel: null,
        providers: [disabledClaude],
        currentInstanceId: null,
      }),
    ).toMatchObject({ kind: "unavailable" });

    expect(
      resolveAgentModelSelection({
        agentProvider: "missing-provider",
        agentModel: null,
        providers: [enabledClaude],
        currentInstanceId: null,
      }),
    ).toMatchObject({ kind: "unavailable" });

    expect(
      resolveAgentModelSelection({
        agentProvider: null,
        agentModel: null,
        providers: [enabledClaude],
        currentInstanceId: null,
      }),
    ).toEqual({ kind: "none" });
  });

  it("flushes pending draft selections and preserves state on mismatch, failure, or clearAfterFlush=false", async () => {
    const persist = vi.fn<
      (
        environmentId: string,
        threadId: string,
        selection: {
          readonly agentId: string | null;
          readonly skillSets: ReadonlyArray<string>;
          readonly skillSetsCustomized: boolean;
        },
      ) => Promise<unknown>
    >();

    expect(await flushPersonalDraftSelectionWith("draft-1", "env-a", "thread-1", persist)).toBe(
      false,
    );
    expect(persist).not.toHaveBeenCalled();

    const selection = {
      environmentId: EnvironmentId.make("env-a"),
      agentId: "reviewer",
      skillSets: ["docs"],
      skillSetsCustomized: true,
    };
    setPersonalDraftSelection("draft-1", selection);
    expect(getPersonalDraftSelection("draft-1")).toEqual(selection);

    await expect(
      flushPersonalDraftSelectionWith("draft-1", "env-b", "thread-1", persist),
    ).rejects.toThrow(/environment changed/i);
    expect(getPersonalDraftSelection("draft-1")).toEqual(selection);

    persist.mockRejectedValueOnce(new Error("server unavailable"));
    await expect(
      flushPersonalDraftSelectionWith("draft-1", "env-a", "thread-1", persist),
    ).rejects.toThrow("server unavailable");
    expect(getPersonalDraftSelection("draft-1")).toEqual(selection);

    persist.mockResolvedValueOnce({ selection });
    expect(
      await flushPersonalDraftSelectionWith("draft-1", "env-a", "thread-1", persist, {
        clearAfterFlush: false,
      }),
    ).toBe(true);
    expect(persist).toHaveBeenCalledWith("env-a", "thread-1", {
      agentId: "reviewer",
      skillSets: ["docs"],
      skillSetsCustomized: true,
    });
    expect(getPersonalDraftSelection("draft-1")).toEqual(selection);

    persist.mockResolvedValueOnce({ selection });
    expect(await flushPersonalDraftSelectionWith("draft-1", "env-a", "thread-1", persist)).toBe(
      true,
    );
    expect(getPersonalDraftSelection("draft-1")).toBeNull();
  });

  it("surfaces server errors and rejects non-JSON success responses", async () => {
    await expect(
      readPersonalResponse(new Response('{"ok":true}', { status: 200 })),
    ).resolves.toEqual({ ok: true });
    await expect(
      readPersonalResponse(new Response('{"error":"offline"}', { status: 503 })),
    ).rejects.toThrow("offline");
    await expect(
      readPersonalResponse(new Response("bad gateway", { status: 502 })),
    ).rejects.toThrow("Request failed with HTTP 502");
    await expect(readPersonalResponse(new Response("not json", { status: 200 }))).rejects.toThrow(
      /non-JSON/,
    );
  });
});
