/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

export interface PersonalAgentProviderChoice {
  readonly value: string;
  readonly label: string;
  readonly driver: string;
}

export const PERSONAL_AGENT_PROVIDER_CHOICES: ReadonlyArray<PersonalAgentProviderChoice> = [
  { value: "claude-code", label: "Claude Code", driver: "claudeAgent" },
  { value: "codex", label: "Codex", driver: "codex" },
  { value: "opencode", label: "OpenCode", driver: "opencode" },
  { value: "agy", label: "Antigravity (agy)", driver: "antigravity" },
  { value: "pi", label: "Pi", driver: "pi" },
];

const PROVIDER_ALIAS_TO_DRIVER: Readonly<Record<string, string>> = {
  "claude-code": "claudeAgent",
  claude: "claudeAgent",
  claudeagent: "claudeAgent",
  codex: "codex",
  opencode: "opencode",
  agy: "antigravity",
  antigravity: "antigravity",
  pi: "pi",
};

export function findMatchingServerProvider(
  providers: ReadonlyArray<ServerProvider>,
  rawProvider: string,
): ServerProvider | null {
  const trimmed = rawProvider.trim();
  if (trimmed.length === 0) return null;
  const lowered = trimmed.toLowerCase();

  const sorted = [...providers].toSorted((left, right) => {
    const leftScore = left.enabled && left.status !== "disabled" ? 0 : 1;
    const rightScore = right.enabled && right.status !== "disabled" ? 0 : 1;
    return leftScore - rightScore;
  });

  const byInstanceExact = sorted.find((provider) => provider.instanceId === trimmed);
  if (byInstanceExact) return byInstanceExact;

  const byInstanceInsensitive = sorted.find(
    (provider) => provider.instanceId.toLowerCase() === lowered,
  );
  if (byInstanceInsensitive) return byInstanceInsensitive;

  const targetDriver = PROVIDER_ALIAS_TO_DRIVER[lowered] ?? trimmed;
  const targetDriverLower = targetDriver.toLowerCase();
  const byDriver = sorted.find((provider) => provider.driver.toLowerCase() === targetDriverLower);
  return byDriver ?? null;
}

function isProviderEnabled(provider: ServerProvider): boolean {
  return provider.enabled && provider.status !== "disabled";
}

export function resolveAgentModelSelection(input: {
  readonly agentProvider: string | null;
  readonly agentModel: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly currentInstanceId: ProviderInstanceId | null;
}):
  | { readonly kind: "none" }
  | { readonly kind: "resolved"; readonly selection: ModelSelection }
  | { readonly kind: "unavailable"; readonly reason: string } {
  const rawProvider = input.agentProvider?.trim() || null;
  const rawModel = input.agentModel?.trim() || null;

  if (rawProvider === null && rawModel === null) {
    return { kind: "none" };
  }

  let matchedProvider: ServerProvider | null = null;
  if (rawProvider !== null) {
    matchedProvider = findMatchingServerProvider(input.providers, rawProvider);
    if (matchedProvider === null) {
      return {
        kind: "unavailable",
        reason: `Agent default provider "${rawProvider}" is not configured in this environment.`,
      };
    }
    if (!isProviderEnabled(matchedProvider)) {
      return {
        kind: "unavailable",
        reason: `Agent default provider "${matchedProvider.displayName ?? matchedProvider.instanceId}" is disabled in this environment.`,
      };
    }
  } else if (rawModel !== null) {
    const enabledProviders = input.providers.filter(isProviderEnabled);
    const currentProvider =
      input.currentInstanceId !== null
        ? (enabledProviders.find((provider) => provider.instanceId === input.currentInstanceId) ??
          null)
        : null;
    if (currentProvider?.models.some((model) => model.slug === rawModel)) {
      matchedProvider = currentProvider;
    } else {
      matchedProvider =
        enabledProviders.find((provider) =>
          provider.models.some((model) => model.slug === rawModel),
        ) ?? currentProvider;
    }
    if (matchedProvider === null) {
      return {
        kind: "unavailable",
        reason: `Could not match model "${rawModel}" to an enabled provider.`,
      };
    }
  }

  if (matchedProvider === null) {
    return { kind: "none" };
  }

  const resolvedModel =
    rawModel ??
    matchedProvider.models.find((model) => model.isDefault)?.slug ??
    matchedProvider.models[0]?.slug ??
    DEFAULT_MODEL_BY_PROVIDER[matchedProvider.driver] ??
    null;

  if (resolvedModel === null || resolvedModel.trim().length === 0) {
    return {
      kind: "unavailable",
      reason: `Provider "${matchedProvider.displayName ?? matchedProvider.instanceId}" has no default model available.`,
    };
  }

  return {
    kind: "resolved",
    selection: {
      instanceId: matchedProvider.instanceId,
      model: resolvedModel,
    },
  };
}

export function formatRuntimeModeLabel(mode: string | null): string {
  switch (mode) {
    case "approval-required":
      return "Approval required";
    case "auto-accept-edits":
      return "Auto-accept edits";
    case "auto":
      return "Auto";
    case "full-access":
      return "Full access";
    default:
      return "Keep current";
  }
}

export function formatWorkspaceModeLabel(mode: string | null): string {
  switch (mode) {
    case "local":
      return "Local";
    case "worktree":
      return "Worktree";
    default:
      return "Keep current";
  }
}

export function formatProviderLabel(provider: string | null): string {
  if (!provider) return "Keep current";
  const preset = PERSONAL_AGENT_PROVIDER_CHOICES.find((choice) => choice.value === provider);
  return preset ? preset.label : provider;
}
