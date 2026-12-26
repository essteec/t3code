import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { resolveAgentModelSelection } from "./providerMapping";

function makeProvider(input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName: string;
  readonly enabled?: boolean;
  readonly models?: ReadonlyArray<{ readonly slug: string; readonly isDefault?: boolean }>;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.displayName,
    enabled: input.enabled ?? true,
    status: input.enabled === false ? "disabled" : "ready",
    installed: true,
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: (input.models ?? []).map((model) => ({
      slug: model.slug,
      name: model.slug,
      isCustom: false,
      ...(model.isDefault ? { isDefault: true } : {}),
    })),
  } as unknown as ServerProvider;
}

describe("personal agent provider and model mapping", () => {
  const providers: ReadonlyArray<ServerProvider> = [
    makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      models: [{ slug: "claude-sonnet-4-5", isDefault: true }, { slug: "claude-opus-4-6" }],
    }),
    makeProvider({
      instanceId: "codex",
      driver: "codex",
      displayName: "Codex",
      models: [{ slug: "gpt-5.4", isDefault: true }],
    }),
    makeProvider({
      instanceId: "antigravity",
      driver: "antigravity",
      displayName: "Antigravity",
      models: [{ slug: "antigravity-default", isDefault: true }],
    }),
  ];

  it("maps friendly aliases like claude-code and agy to configured server providers", () => {
    const claude = resolveAgentModelSelection({
      agentProvider: "claude-code",
      agentModel: "claude-opus-4-6",
      providers,
      currentInstanceId: ProviderInstanceId.make("codex"),
    });
    expect(claude).toEqual({
      kind: "resolved",
      selection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-4-6",
      },
    });

    const agy = resolveAgentModelSelection({
      agentProvider: "agy",
      agentModel: null,
      providers,
      currentInstanceId: null,
    });
    expect(agy).toEqual({
      kind: "resolved",
      selection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "antigravity-default",
      },
    });
  });

  it("resolves model-only defaults against matching catalog provider or current provider", () => {
    const matched = resolveAgentModelSelection({
      agentProvider: null,
      agentModel: "gpt-5.4",
      providers,
      currentInstanceId: ProviderInstanceId.make("claudeAgent"),
    });
    expect(matched).toEqual({
      kind: "resolved",
      selection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
    });
  });

  it("returns unavailable without crashing when configured provider is missing or disabled", () => {
    const missing = resolveAgentModelSelection({
      agentProvider: "pi",
      agentModel: null,
      providers,
      currentInstanceId: null,
    });
    expect(missing.kind).toBe("unavailable");

    const disabledProviders = [
      ...providers,
      makeProvider({
        instanceId: "pi",
        driver: "pi",
        displayName: "Pi",
        enabled: false,
        models: [{ slug: "pi-default", isDefault: true }],
      }),
    ];
    const disabledByProvider = resolveAgentModelSelection({
      agentProvider: "pi",
      agentModel: null,
      providers: disabledProviders,
      currentInstanceId: null,
    });
    expect(disabledByProvider.kind).toBe("unavailable");

    const disabledByModelOnly = resolveAgentModelSelection({
      agentProvider: null,
      agentModel: "pi-default",
      providers: disabledProviders,
      currentInstanceId: null,
    });
    expect(disabledByModelOnly.kind).toBe("unavailable");
  });
});
