/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import * as Dialog from "../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { SettingsScreen } from "../features/settings/components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "../features/settings/settings-environment-filter";
import { serverEnvironment } from "../state/server";
import {
  deletePersonalAgent,
  fetchGlobalPrompt,
  fetchPersonalAgents,
  fetchSkillsLibrary,
  saveGlobalPrompt,
  savePersonalAgent,
} from "./api";
import { PersonalSourcesPanel } from "./PersonalSourcesPanel";
import {
  PERSONAL_AGENT_PROVIDER_CHOICES,
  findMatchingServerProvider,
  formatProviderLabel,
  formatRuntimeModeLabel,
  formatWorkspaceModeLabel,
} from "./providerMapping";
import type {
  AgentsSnapshot,
  GlobalPromptSnapshot,
  LibrarySnapshot,
  PersonalAgent,
  PersonalAgentRuntimeMode,
  PersonalAgentWorkspaceMode,
} from "./types";

type Tab = "Agents" | "Skill Sets" | "Sources" | "Global Prompt";
const tabs: ReadonlyArray<Tab> = ["Agents", "Skill Sets", "Sources", "Global Prompt"];
const runtimeModes: ReadonlyArray<PersonalAgentRuntimeMode | null> = [
  null,
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];
const workspaceModes: ReadonlyArray<PersonalAgentWorkspaceMode | null> = [
  null,
  "local",
  "worktree",
];

interface AgentFormState {
  readonly environmentId: string;
  readonly editingId: string | null;
  readonly idInput: string;
  readonly name: string;
  readonly description: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly runtimeMode: PersonalAgentRuntimeMode | null;
  readonly workspaceMode: PersonalAgentWorkspaceMode | null;
  readonly provider: string | null;
  readonly model: string;
  readonly roleInstructions: string;
}

const EMPTY_PROVIDERS_ATOM = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(
  Atom.withLabel("personal-mobile:empty-providers"),
);

function emptyAgentForm(environmentId: string): AgentFormState {
  return {
    environmentId,
    editingId: null,
    idInput: "",
    name: "",
    description: "",
    skillSets: [],
    runtimeMode: null,
    workspaceMode: null,
    provider: null,
    model: "",
    roleInstructions: "",
  };
}

function nextDuplicateSlug(baseId: string, existingIds: ReadonlySet<string>): string {
  const first = `${baseId}-copy`;
  if (!existingIds.has(first)) return first;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${baseId}-copy-${index}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${baseId}-copy-${Date.now()}`;
}

export function PersonalAgentsSkillsScreen() {
  const insets = useSafeAreaInsets();
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Agents");
  const [agents, setAgents] = useState<AgentsSnapshot | null>(null);
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [globalPrompt, setGlobalPrompt] = useState<GlobalPromptSnapshot | null>(null);
  const [globalPromptDraft, setGlobalPromptDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);
  const [loadedEnvironmentId, setLoadedEnvironmentId] = useState<string | null>(null);
  const [failedEnvironmentId, setFailedEnvironmentId] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const environmentSequence = useRef(0);
  const [editing, setEditing] = useState<AgentFormState | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const environment =
    availableTargets.find((item) => String(item.environmentId) === environmentId) ??
    selectedTargets[0] ??
    availableTargets[0] ??
    null;
  const resolvedEnvironmentId = environment?.environmentId ?? null;
  const resolvedEnvironmentKey = resolvedEnvironmentId ? String(resolvedEnvironmentId) : null;
  const dataLoaded =
    resolvedEnvironmentKey !== null && loadedEnvironmentId === resolvedEnvironmentKey;
  const loadingInitial =
    resolvedEnvironmentKey !== null &&
    !dataLoaded &&
    failedEnvironmentId !== resolvedEnvironmentKey;
  const busy = mutating || loadingInitial;
  const activeEditing =
    editing !== null && editing.environmentId === resolvedEnvironmentKey ? editing : null;
  const providerCatalog =
    useAtomValue(
      resolvedEnvironmentId
        ? serverEnvironment.providersValueAtom(resolvedEnvironmentId)
        : EMPTY_PROVIDERS_ATOM,
    ) ?? [];

  const reload = useCallback(async (id: EnvironmentId, signal?: AbortSignal) => {
    const sequence = ++requestSequence.current;
    const results = await Promise.allSettled([
      fetchPersonalAgents(id, signal),
      fetchSkillsLibrary(id, signal),
      fetchGlobalPrompt(id, signal),
    ]);
    if (signal?.aborted || sequence !== requestSequence.current) return;
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") {
      setError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
      setFailedEnvironmentId(String(id));
      return;
    }
    const [agentResult, libraryResult, promptResult] = results;
    if (
      agentResult.status !== "fulfilled" ||
      libraryResult.status !== "fulfilled" ||
      promptResult.status !== "fulfilled"
    ) {
      setFailedEnvironmentId(String(id));
      return;
    }
    setAgents(agentResult.value);
    setLibrary(libraryResult.value);
    setGlobalPrompt(promptResult.value);
    setGlobalPromptDraft(promptResult.value.content);
    setLoadedEnvironmentId(String(id));
    setFailedEnvironmentId(null);
    setError(null);
  }, []);

  // Loads personal files from the selected server environment.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads personal files from the selected server environment
  useEffect(() => {
    environmentSequence.current += 1;
    if (!resolvedEnvironmentId) return;
    const controller = new AbortController();
    // oxlint-disable-next-line react/set-state-in-effect -- starts the asynchronous request that updates this environment's management data
    void reload(resolvedEnvironmentId, controller.signal);
    return () => controller.abort();
  }, [resolvedEnvironmentId, reload]);

  const act = async (action: () => Promise<unknown>, refresh = true): Promise<boolean> => {
    if (!resolvedEnvironmentId) return false;
    const targetEnvId = resolvedEnvironmentId;
    const envSeq = environmentSequence.current;
    setMutating(true);
    setError(null);
    const succeeded = await action().then(
      async () => {
        if (refresh && envSeq === environmentSequence.current) await reload(targetEnvId);
        return true;
      },
      (reason: unknown) => {
        if (envSeq === environmentSequence.current) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
        return false;
      },
    );
    if (envSeq === environmentSequence.current) {
      setMutating(false);
    }
    return succeeded;
  };

  const startEdit = (agent: PersonalAgent | null, duplicate = false) => {
    if (!resolvedEnvironmentKey) return;
    if (!agent) {
      setEditing(emptyAgentForm(resolvedEnvironmentKey));
      return;
    }
    if (duplicate) {
      const existingIds = new Set((agents?.agents ?? []).map((entry) => entry.id));
      setEditing({
        environmentId: resolvedEnvironmentKey,
        editingId: null,
        idInput: nextDuplicateSlug(agent.id, existingIds),
        name: `${agent.name} (Copy)`,
        description: agent.description,
        skillSets: [...agent.skillSets],
        runtimeMode: agent.runtimeMode,
        workspaceMode: agent.workspaceMode,
        provider: agent.provider,
        model: agent.model ?? "",
        roleInstructions: agent.roleInstructions,
      });
      return;
    }
    setEditing({
      environmentId: resolvedEnvironmentKey,
      editingId: agent.id,
      idInput: agent.id,
      name: agent.name,
      description: agent.description,
      skillSets: [...agent.skillSets],
      runtimeMode: agent.runtimeMode,
      workspaceMode: agent.workspaceMode,
      provider: agent.provider,
      model: agent.model ?? "",
      roleInstructions: agent.roleInstructions,
    });
  };

  const updateEdit = (patch: Partial<AgentFormState>) =>
    setEditing((current) => (current ? { ...current, ...patch } : current));

  const toggleSkill = (name: string) => {
    if (!activeEditing) return;
    updateEdit({
      skillSets: activeEditing.skillSets.includes(name)
        ? activeEditing.skillSets.filter((item) => item !== name)
        : [...activeEditing.skillSets, name],
    });
  };

  const save = async () => {
    if (!resolvedEnvironmentId || !activeEditing) return;
    const trimmedId = activeEditing.idInput.trim();
    const ok = await act(() =>
      savePersonalAgent(resolvedEnvironmentId, {
        ...(activeEditing.editingId !== null
          ? { id: activeEditing.editingId, mode: "upsert" as const }
          : trimmedId.length > 0
            ? { id: trimmedId, mode: "create" as const }
            : { mode: "create" as const }),
        name: activeEditing.name.trim(),
        description: activeEditing.description.trim(),
        skillSets: activeEditing.skillSets,
        runtimeMode: activeEditing.runtimeMode,
        workspaceMode: activeEditing.workspaceMode,
        provider: activeEditing.provider?.trim() || null,
        model: activeEditing.model.trim() || null,
        roleInstructions: activeEditing.roleInstructions.trim(),
      }),
    );
    if (ok) setEditing(null);
  };

  const matchedEditProvider = activeEditing?.provider
    ? findMatchingServerProvider(providerCatalog, activeEditing.provider)
    : null;
  const extraProviderChoices = providerCatalog
    .filter(
      (provider) =>
        provider.enabled &&
        provider.status !== "disabled" &&
        !PERSONAL_AGENT_PROVIDER_CHOICES.some(
          (choice) =>
            choice.value === provider.instanceId ||
            choice.driver.toLowerCase() === provider.driver.toLowerCase(),
        ),
    )
    .map((provider) => ({
      value: provider.instanceId,
      label: provider.displayName ?? provider.instanceId,
      driver: provider.driver,
      isBuiltIn: false as const,
    }));
  const providerChoices = [
    ...PERSONAL_AGENT_PROVIDER_CHOICES.map((choice) => ({ ...choice, isBuiltIn: true as const })),
    ...extraProviderChoices,
  ];
  const editedProviderLower = activeEditing?.provider?.trim().toLowerCase() ?? "";
  const matchesExtraChoice = extraProviderChoices.some(
    (choice) => choice.value.toLowerCase() === editedProviderLower,
  );
  const globalPromptDirty = globalPromptDraft !== (globalPrompt?.content ?? "");

  return (
    <SettingsScreen title="Agents & Skills">
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {availableTargets.length > 1 ? (
          <View className="gap-2">
            <Text className="text-sm font-t3-medium text-foreground-muted">Environment</Text>
            <View className="flex-row flex-wrap gap-2">
              {availableTargets.map((entry) => (
                <Button
                  key={entry.environmentId}
                  label={entry.label}
                  size="compact"
                  tone={
                    String(entry.environmentId) === String(resolvedEnvironmentId)
                      ? "primary"
                      : "secondary"
                  }
                  onPress={() => {
                    setMutating(false);
                    setFailedEnvironmentId(null);
                    setError(null);
                    setEditing(null);
                    setExpanded(null);
                    setEnvironmentId(String(entry.environmentId));
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {tabs.map((entry) => (
            <Button
              key={entry}
              label={entry}
              size="compact"
              tone={entry === tab ? "primary" : "secondary"}
              onPress={() => {
                setEditing(null);
                setTab(entry);
              }}
            />
          ))}
        </View>
        {error ? <Text className="text-danger-foreground">{error}</Text> : null}
        {!resolvedEnvironmentId ? (
          <Text className="text-foreground-muted">
            Connect to an environment to manage Agents & Skills.
          </Text>
        ) : loadingInitial ? (
          <Text className="text-foreground-muted">Loading…</Text>
        ) : !dataLoaded ? (
          <View className="gap-3">
            <Text className="text-foreground-muted">Could not load Agents & Skills.</Text>
            <Button
              label="Retry"
              icon="arrow.clockwise"
              size="compact"
              onPress={() => {
                setFailedEnvironmentId(null);
                setError(null);
                void reload(resolvedEnvironmentId);
              }}
            />
          </View>
        ) : null}
        {resolvedEnvironmentId && dataLoaded && activeEditing !== null ? (
          <ListSection
            title={activeEditing.editingId ? `Edit ${activeEditing.editingId}.md` : "New Agent"}
          >
            <View className="gap-3 p-4">
              <AppTextInput
                placeholder="Display name"
                value={activeEditing.name}
                onChangeText={(name) => updateEdit({ name })}
              />
              {activeEditing.editingId === null ? (
                <AppTextInput
                  placeholder="File ID (optional slug)"
                  value={activeEditing.idInput}
                  onChangeText={(idInput) => updateEdit({ idInput })}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              ) : null}
              <AppTextInput
                placeholder="Description"
                value={activeEditing.description}
                onChangeText={(description) => updateEdit({ description })}
              />
              <Text className="text-sm text-foreground-muted">Runtime mode</Text>
              <View className="flex-row flex-wrap gap-2">
                {runtimeModes.map((mode) => (
                  <Button
                    key={mode ?? "keep"}
                    label={formatRuntimeModeLabel(mode)}
                    size="compact"
                    tone={activeEditing.runtimeMode === mode ? "primary" : "secondary"}
                    onPress={() => updateEdit({ runtimeMode: mode })}
                  />
                ))}
              </View>
              <Text className="text-sm text-foreground-muted">Workspace mode</Text>
              <View className="flex-row flex-wrap gap-2">
                {workspaceModes.map((mode) => (
                  <Button
                    key={mode ?? "keep"}
                    label={formatWorkspaceModeLabel(mode)}
                    size="compact"
                    tone={activeEditing.workspaceMode === mode ? "primary" : "secondary"}
                    onPress={() => updateEdit({ workspaceMode: mode })}
                  />
                ))}
              </View>
              <Text className="text-sm text-foreground-muted">Provider</Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  label="Keep current"
                  size="compact"
                  tone={activeEditing.provider === null ? "primary" : "secondary"}
                  onPress={() => updateEdit({ provider: null })}
                />
                {providerChoices.map((choice) => {
                  const isSelected =
                    editedProviderLower === choice.value.toLowerCase() ||
                    (choice.isBuiltIn &&
                      !matchesExtraChoice &&
                      matchedEditProvider !== null &&
                      matchedEditProvider.driver.toLowerCase() === choice.driver.toLowerCase());
                  return (
                    <Button
                      key={choice.value}
                      label={choice.label}
                      size="compact"
                      tone={isSelected ? "primary" : "secondary"}
                      onPress={() => updateEdit({ provider: choice.value })}
                    />
                  );
                })}
              </View>
              <AppTextInput
                placeholder="Provider slug or instance ID (optional)"
                value={activeEditing.provider ?? ""}
                onChangeText={(provider) => updateEdit({ provider: provider || null })}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <AppTextInput
                placeholder="Model (optional)"
                value={activeEditing.model}
                onChangeText={(model) => updateEdit({ model })}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {matchedEditProvider && matchedEditProvider.models.length > 0 ? (
                <View className="flex-row flex-wrap gap-2">
                  {matchedEditProvider.models.slice(0, 6).map((providerModel) => (
                    <Button
                      key={providerModel.slug}
                      label={providerModel.slug}
                      size="compact"
                      tone={activeEditing.model === providerModel.slug ? "primary" : "secondary"}
                      onPress={() => updateEdit({ model: providerModel.slug })}
                    />
                  ))}
                </View>
              ) : null}
              <Text className="text-sm font-t3-medium text-foreground-muted">
                Default Skill Sets
              </Text>
              {(library?.skillSets ?? []).map((set) => (
                <ListToggleRow
                  key={set.name}
                  label={set.name}
                  value={activeEditing.skillSets.includes(set.name)}
                  onValueChange={() => toggleSkill(set.name)}
                />
              ))}
              {activeEditing.skillSets
                .filter((name) => !library?.skillSets.some((set) => set.name === name))
                .map((name) => (
                  <ListToggleRow
                    key={name}
                    label={`Missing set: ${name}`}
                    value
                    onValueChange={() => toggleSkill(name)}
                  />
                ))}
              <AppTextInput
                placeholder="Layer 4 role instructions"
                value={activeEditing.roleInstructions}
                onChangeText={(roleInstructions) => updateEdit({ roleInstructions })}
                multiline
                textAlignVertical="top"
                className="min-h-40"
              />
              <View className="flex-row gap-2">
                <Button
                  label="Save Agent"
                  tone="primary"
                  loading={busy}
                  disabled={busy || !activeEditing.name.trim()}
                  onPress={() => void save()}
                />
                <Button label="Cancel" disabled={busy} onPress={() => setEditing(null)} />
              </View>
            </View>
          </ListSection>
        ) : null}
        {resolvedEnvironmentId && dataLoaded && activeEditing === null && tab === "Agents" ? (
          <ListSection
            title="Personal Agents"
            trailing={
              <Button
                label="Create"
                icon="plus"
                size="compact"
                disabled={busy}
                onPress={() => startEdit(null)}
              />
            }
            footer={
              agents?.agents.length
                ? `${agents.agents.length} Agent file(s)`
                : "No built-in Agents. Create your first Agent or ask the unify Maintainer."
            }
          >
            {agents?.issues.map((issue) => (
              <Text
                key={`${issue.file}/${issue.message}`}
                className="px-4 py-2 text-sm text-danger-foreground"
              >
                {issue.file}: {issue.message}
              </Text>
            ))}
            {agents?.agents.map((agent) => (
              <View key={agent.id} className="gap-2 border-b border-separator p-4">
                <Text className="font-t3-semibold text-foreground">{agent.name}</Text>
                <Text className="text-sm text-foreground-muted">
                  {agent.id}.md · {agent.skillSets.join(", ") || "no default sets"} ·{" "}
                  {formatRuntimeModeLabel(agent.runtimeMode)} ·{" "}
                  {formatWorkspaceModeLabel(agent.workspaceMode)} ·{" "}
                  {formatProviderLabel(agent.provider, providerCatalog)}
                  {agent.model ? ` / ${agent.model}` : ""}
                </Text>
                {agent.description ? (
                  <Text className="text-sm text-foreground-muted">{agent.description}</Text>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    label="Edit"
                    size="compact"
                    disabled={busy}
                    onPress={() => startEdit(agent)}
                  />
                  <Button
                    label="Duplicate"
                    size="compact"
                    disabled={busy}
                    onPress={() => startEdit(agent, true)}
                  />
                  <Button
                    label="Delete"
                    size="compact"
                    tone="danger"
                    disabled={busy}
                    onPress={() =>
                      Dialog.confirm({
                        title: `Delete ${agent.name}?`,
                        message: `This deletes ${agent.id}.md.`,
                        confirmText: "Delete",
                        destructive: true,
                        onConfirm: () =>
                          void act(() => deletePersonalAgent(resolvedEnvironmentId, agent.id)),
                      })
                    }
                  />
                </View>
              </View>
            ))}
          </ListSection>
        ) : null}
        {resolvedEnvironmentId && dataLoaded && activeEditing === null && tab === "Skill Sets" ? (
          <>
            {library?.issues.map((issue) => (
              <Text
                key={`${issue.file}/${issue.message}`}
                className="text-sm text-danger-foreground"
              >
                {issue.file}: {issue.message}
              </Text>
            ))}
            <ListSection title="Curated Skill Sets" footer={library?.skillsDir}>
              {(library?.skillSets.length ?? 0) === 0 ? (
                <Text className="p-4 text-sm text-foreground-muted">
                  No curated Skill Sets found yet.
                </Text>
              ) : null}
              {library?.skillSets.map((set) => (
                <View key={set.name} className="border-b border-separator">
                  <Button
                    label={`${expanded === set.name ? "⌄" : "›"} ${set.name} · ${set.skills.length} skill(s)`}
                    tone="text"
                    fullWidth
                    onPress={() => setExpanded(expanded === set.name ? null : set.name)}
                  />
                  {expanded === set.name ? (
                    <View className="gap-2 px-4 pb-4">
                      {set.skills.map((skill) => (
                        <Text key={skill.name} className="text-sm text-foreground">
                          {skill.name}
                          {skill.description ? `: ${skill.description}` : ""}
                          {skill.hasSupportingFiles ? " · supporting files" : ""}
                        </Text>
                      ))}
                      {set.hasRules ? (
                        <Text className="text-sm text-foreground-muted">
                          rules.md: {set.rulesPreview ?? "present"}
                        </Text>
                      ) : null}
                      {set.sourcesMd ? (
                        <Text className="text-sm text-foreground-muted">
                          SOURCES.md: {set.sourcesMd}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ))}
            </ListSection>
          </>
        ) : null}
        {resolvedEnvironmentId && dataLoaded && activeEditing === null && tab === "Sources" ? (
          <PersonalSourcesPanel
            key={String(resolvedEnvironmentId)}
            environmentId={resolvedEnvironmentId}
            library={library}
            busy={busy}
            run={act}
          />
        ) : null}
        {resolvedEnvironmentId &&
        dataLoaded &&
        activeEditing === null &&
        tab === "Global Prompt" ? (
          <ListSection
            title="Global Prompt (Layer 1)"
            footer={
              globalPrompt?.filePath
                ? `${globalPrompt.filePath} · Injected into every ST Code session.`
                : undefined
            }
          >
            <View className="gap-3 p-4">
              <AppTextInput
                placeholder="Environment & tooling (e.g. Arch Linux, rg, fd, jq, yq)"
                value={globalPromptDraft}
                onChangeText={setGlobalPromptDraft}
                multiline
                textAlignVertical="top"
                className="min-h-48"
              />
              <View className="flex-row gap-2">
                <Button
                  label="Save"
                  tone="primary"
                  loading={busy}
                  disabled={busy || !globalPromptDirty}
                  onPress={() =>
                    void act(() => saveGlobalPrompt(resolvedEnvironmentId, globalPromptDraft))
                  }
                />
                {globalPromptDirty ? (
                  <Button
                    label="Revert"
                    disabled={busy}
                    onPress={() => setGlobalPromptDraft(globalPrompt?.content ?? "")}
                  />
                ) : null}
              </View>
            </View>
          </ListSection>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
