/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

export const PERSONAL_AGENT_PROVIDER_CHOICES = [
  { value: "claude-code", label: "Claude Code", driver: "claudeAgent" },
  { value: "codex", label: "Codex", driver: "codex" },
  { value: "opencode", label: "OpenCode", driver: "opencode" },
  { value: "agy", label: "Antigravity (agy)", driver: "antigravity" },
  { value: "pi", label: "Pi", driver: "pi" },
] as const;
const aliases: Readonly<Record<string, string>> = {
  "claude-code": "claudeAgent",
  claude: "claudeAgent",
  claudeagent: "claudeAgent",
  codex: "codex",
  opencode: "opencode",
  agy: "antigravity",
  antigravity: "antigravity",
  pi: "pi",
};
const enabled = (p: ServerProvider) => p.enabled && p.status !== "disabled";
export function findMatchingServerProvider(
  providers: ReadonlyArray<ServerProvider>,
  value: string,
): ServerProvider | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const lowered = trimmed.toLowerCase();
  const sorted = [...providers].sort((a, b) => Number(!enabled(a)) - Number(!enabled(b)));
  const exact =
    sorted.find((p) => p.instanceId === trimmed) ??
    sorted.find((p) => p.instanceId.toLowerCase() === lowered);
  return (
    exact ??
    sorted.find((p) => p.driver.toLowerCase() === (aliases[lowered] ?? trimmed).toLowerCase()) ??
    null
  );
}
export function resolveAgentModelSelection(input: {
  agentProvider: string | null;
  agentModel: string | null;
  providers: ReadonlyArray<ServerProvider>;
  currentInstanceId: ProviderInstanceId | null;
}):
  | { kind: "none" }
  | { kind: "resolved"; selection: ModelSelection }
  | { kind: "unavailable"; reason: string } {
  const provider = input.agentProvider?.trim() ?? "";
  const model = input.agentModel?.trim() ?? "";
  if (!provider && !model) return { kind: "none" };
  let match: ServerProvider | null = provider
    ? findMatchingServerProvider(input.providers, provider)
    : null;
  if (provider && !match)
    return {
      kind: "unavailable",
      reason: `Agent default provider "${provider}" is not configured in this environment.`,
    };
  if (match && !enabled(match))
    return {
      kind: "unavailable",
      reason: `Agent default provider "${match.displayName ?? match.instanceId}" is disabled in this environment.`,
    };
  if (!provider && model) {
    const options = input.providers.filter(enabled);
    match =
      options.find(
        (p) => p.instanceId === input.currentInstanceId && p.models.some((m) => m.slug === model),
      ) ??
      options.find((p) => p.models.some((m) => m.slug === model)) ??
      options.find((p) => p.instanceId === input.currentInstanceId) ??
      null;
    if (!match)
      return {
        kind: "unavailable",
        reason: `Could not match model "${model}" to an enabled provider.`,
      };
  }
  if (!match) return { kind: "none" };
  const resolved =
    model ||
    match.models.find((m) => m.isDefault)?.slug ||
    match.models[0]?.slug ||
    DEFAULT_MODEL_BY_PROVIDER[match.driver] ||
    null;
  return resolved
    ? { kind: "resolved", selection: { instanceId: match.instanceId, model: resolved } }
    : {
        kind: "unavailable",
        reason: `Provider "${match.displayName ?? match.instanceId}" has no default model available.`,
      };
}
export const formatRuntimeModeLabel = (mode: string | null) =>
  (
    {
      "approval-required": "Approval required",
      "auto-accept-edits": "Auto-accept edits",
      auto: "Auto",
      "full-access": "Full access",
    } as Record<string, string>
  )[mode ?? ""] ?? "Keep current";
export const formatWorkspaceModeLabel = (mode: string | null) =>
  mode === "local" ? "Local" : mode === "worktree" ? "Worktree" : "Keep current";
export const formatProviderLabel = (
  value: string | null,
  providers?: ReadonlyArray<ServerProvider>,
) => {
  if (!value) return "Keep current";
  const builtIn = PERSONAL_AGENT_PROVIDER_CHOICES.find(
    (p) => p.value.toLowerCase() === value.trim().toLowerCase(),
  );
  if (builtIn) return builtIn.label;
  if (providers) {
    const exact = providers.find((p) => p.instanceId.toLowerCase() === value.trim().toLowerCase());
    if (exact?.displayName) return exact.displayName;
  }
  return value;
};
