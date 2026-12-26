/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { ScreenContent } from "../components/ui/ScreenContent";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { SheetHeader } from "../components/ui/SheetHeader";
import { scopedThreadKey } from "../lib/scopedEntities";
import { serverEnvironment } from "../state/server";
import { selectThreadModel } from "../state/thread-model-selection";
import { threadAllowsProviderSwitch } from "../state/thread-provider-switching";
import { environmentThreadShells } from "../state/threads";
import {
  getComposerDraftSnapshot,
  updateComposerDraftSettings,
} from "../state/use-composer-drafts";
import { useQuietThreadStructure } from "../state/use-thread-detail";
import {
  fetchPersonalAgents,
  fetchSkillsLibrary,
  fetchThreadSkills,
  updateThreadSkillsSelection,
} from "./api";
import {
  clearPersonalDraftSelection,
  getPersonalDraftSelection,
  setPersonalDraftSelection,
} from "./draftSelectionState";
import {
  formatProviderLabel,
  formatRuntimeModeLabel,
  formatWorkspaceModeLabel,
  resolveAgentModelSelection,
} from "./providerMapping";
import type {
  EffectiveOverlaySnapshot,
  PersonalAgent,
  SkillSetEntry,
  ThreadSkillSelection,
} from "./types";

type Params = { environmentId: string; threadId?: string; draftKey?: string };

const emptySelection = (threadId = ""): ThreadSkillSelection => ({
  threadId,
  agentId: null,
  skillSets: [],
  skillSetsCustomized: false,
  updatedAt: "",
});

const sameSet = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((v) => b.includes(v));

const EMPTY_THREAD_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null).pipe(
  Atom.withLabel("personal-mobile:empty-thread-shell"),
);

function formatAgentRowDescription(
  agent: PersonalAgent,
  providers: ReadonlyArray<ServerProvider>,
): string {
  const parts: string[] = [`${agent.id}.md`];
  if (agent.skillSets.length > 0) parts.push(agent.skillSets.join(", "));
  if (agent.runtimeMode) parts.push(formatRuntimeModeLabel(agent.runtimeMode));
  if (agent.workspaceMode) parts.push(formatWorkspaceModeLabel(agent.workspaceMode));
  if (agent.provider || agent.model) {
    parts.push(
      [agent.provider ? formatProviderLabel(agent.provider, providers) : null, agent.model]
        .filter(Boolean)
        .join(" / "),
    );
  }
  return parts.join(" · ");
}

export function ThreadPersonalAgentsSheet({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { environmentId: rawEnvironmentId, threadId, draftKey } = route.params;
  const environmentId = rawEnvironmentId as EnvironmentId;
  const targetKey = `${environmentId}:${threadId ?? draftKey ?? ""}`;
  const threadTarget = threadId ? { environmentId, threadId: ThreadId.make(threadId) } : null;
  const threadShell = useAtomValue(
    threadTarget ? environmentThreadShells.threadShellAtom(threadTarget) : EMPTY_THREAD_SHELL_ATOM,
  );
  const threadStructure = useQuietThreadStructure(threadTarget);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [selection, setSelection] = useState(emptySelection(threadId));
  const [agents, setAgents] = useState<ReadonlyArray<PersonalAgent>>([]);
  const [sets, setSets] = useState<ReadonlyArray<SkillSetEntry>>([]);
  const [overlays, setOverlays] = useState<ReadonlyArray<EffectiveOverlaySnapshot>>([]);
  const [view, setView] = useState<"configure" | "overlay">("configure");
  const [loadedTargetKey, setLoadedTargetKey] = useState<string | null>(null);
  const [failedTargetKey, setFailedTargetKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selectionSequence = useRef(0);
  const catalogSequence = useRef(0);

  const loaded = loadedTargetKey === targetKey;
  const libraryLoaded = loaded;
  const busy = !loaded && failedTargetKey !== targetKey;

  const loadTarget = useCallback(
    (signal?: AbortSignal) => {
      const catalogSeq = ++catalogSequence.current;
      const selectSeq = ++selectionSequence.current;
      const pending = draftKey ? getPersonalDraftSelection(draftKey) : null;
      void Promise.all([
        fetchSkillsLibrary(environmentId, signal),
        fetchPersonalAgents(environmentId, signal),
        threadId ? fetchThreadSkills(environmentId, threadId, signal) : Promise.resolve(null),
      ])
        .then(([library, agentsSnapshot, thread]) => {
          if (signal?.aborted) return;
          if (catalogSeq === catalogSequence.current) {
            setSets(library.skillSets);
            setAgents(agentsSnapshot.agents);
            setLoadedTargetKey(targetKey);
            setFailedTargetKey(null);
            setError(null);
          }
          if (selectSeq === selectionSequence.current) {
            if (thread) {
              setSelection(thread.selection);
              setOverlays(thread.overlays);
            } else if (draftKey && pending) {
              setOverlays([]);
              if (String(pending.environmentId) !== String(environmentId)) {
                const agentExists =
                  pending.agentId !== null &&
                  agentsSnapshot.agents.some((agent) => agent.id === pending.agentId);
                const availableSetNames = new Set(library.skillSets.map((set) => set.name));
                const validSets = pending.skillSets.filter((name) => availableSetNames.has(name));
                const droppedSets = pending.skillSets.filter(
                  (name) => !availableSetNames.has(name),
                );
                const nextAgentId = agentExists ? pending.agentId : null;
                const nextCustomized =
                  nextAgentId === null ? validSets.length > 0 : pending.skillSetsCustomized;
                const nextSkillSets = nextCustomized ? validSets : [];
                if (nextAgentId === null && nextSkillSets.length === 0) {
                  clearPersonalDraftSelection(draftKey);
                } else {
                  setPersonalDraftSelection(draftKey, {
                    environmentId,
                    agentId: nextAgentId,
                    skillSets: nextSkillSets,
                    skillSetsCustomized: nextCustomized,
                  });
                }
                setSelection({
                  ...emptySelection(),
                  agentId: nextAgentId,
                  skillSets: nextSkillSets,
                  skillSetsCustomized: nextCustomized,
                });
                const droppedParts: string[] = [];
                if (pending.agentId !== null && !agentExists) {
                  droppedParts.push(`Agent "${pending.agentId}"`);
                }
                if (droppedSets.length > 0) {
                  droppedParts.push(`Skill Sets (${droppedSets.join(", ")})`);
                }
                setNotice(
                  droppedParts.length > 0
                    ? `Environment changed: cleared missing ${droppedParts.join(" and ")} for this environment.`
                    : "Environment changed: updated pending Agent & Skills selection for this environment.",
                );
              } else {
                setSelection({ ...emptySelection(), ...pending, threadId: "" });
              }
            } else {
              setSelection(emptySelection());
              setOverlays([]);
            }
          }
        })
        .catch((reason: unknown) => {
          if (!signal?.aborted && catalogSeq === catalogSequence.current) {
            setError(reason instanceof Error ? reason.message : String(reason));
            setFailedTargetKey(targetKey);
          }
        });
    },
    [environmentId, threadId, draftKey, targetKey],
  );

  // Fetches server selection and catalogs while the routed sheet is mounted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads remote Agent, Skill Set, and overlay data for the selected thread/environment
  useEffect(() => {
    const controller = new AbortController();
    loadTarget(controller.signal);
    return () => controller.abort();
  }, [loadTarget]);

  const activeAgent = agents.find((agent) => agent.id === selection.agentId) ?? null;
  const effectiveSets =
    selection.agentId && !selection.skillSetsCustomized && activeAgent
      ? [...new Set([...activeAgent.skillSets, ...selection.skillSets])]
      : selection.skillSets;

  const persist = async (
    next: Pick<ThreadSkillSelection, "agentId" | "skillSets" | "skillSetsCustomized">,
  ) => {
    if (!loaded) return;
    const seq = ++selectionSequence.current;
    const previous = selection;
    setSelection((old) => ({ ...old, ...next }));
    setError(null);
    if (!threadId) {
      if (draftKey) {
        if (next.agentId === null && next.skillSets.length === 0) {
          clearPersonalDraftSelection(draftKey);
        } else {
          setPersonalDraftSelection(draftKey, { environmentId, ...next });
        }
      }
      return;
    }
    setSaving(true);
    try {
      const result = await updateThreadSkillsSelection(environmentId, threadId, next);
      if (seq === selectionSequence.current) setSelection(result.selection);
    } catch (reason) {
      if (seq === selectionSequence.current) {
        setSelection(previous);
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    if (seq === selectionSequence.current) {
      setSaving(false);
    }
  };

  const toggleSkillSet = (name: string, enable: boolean) => {
    const next = enable
      ? [...new Set([...effectiveSets, name])]
      : effectiveSets.filter((item) => item !== name);
    const customized = activeAgent ? !sameSet(next, activeAgent.skillSets) : next.length > 0;
    void persist({
      agentId: selection.agentId,
      skillSets: customized ? next : [],
      skillSetsCustomized: customized,
    });
  };

  const chooseAgent = (agent: PersonalAgent | null) => {
    if (!agent) {
      setNotice(null);
      void persist({
        agentId: null,
        skillSets: effectiveSets,
        skillSetsCustomized: effectiveSets.length > 0,
      });
      return;
    }
    const notices: string[] = [];
    void persist({ agentId: agent.id, skillSets: [], skillSetsCustomized: false });
    const composerKey =
      draftKey ?? (threadId ? scopedThreadKey(environmentId, ThreadId.make(threadId)) : null);
    if (agent.runtimeMode !== null && composerKey) {
      updateComposerDraftSettings(composerKey, { runtimeMode: agent.runtimeMode });
    }
    if (agent.workspaceMode !== null) {
      if (!draftKey) {
        notices.push(
          `Workspace mode (${agent.workspaceMode}) applies to new drafts. This thread's workspace was kept.`,
        );
      } else {
        const currentWorkspace = getComposerDraftSnapshot(draftKey).workspaceSelection;
        const preservedRepositories =
          currentWorkspace?.repositories !== undefined
            ? { repositories: currentWorkspace.repositories }
            : {};
        if (agent.workspaceMode === "local") {
          const keepLocalBranch =
            currentWorkspace?.mode === "local" && currentWorkspace.branch !== null;
          updateComposerDraftSettings(draftKey, {
            workspaceSelection: {
              mode: "local",
              branch: keepLocalBranch ? currentWorkspace.branch : null,
              worktreePath: keepLocalBranch ? currentWorkspace.worktreePath : null,
              ...(keepLocalBranch ? {} : { followsCurrentCheckout: true }),
              ...preservedRepositories,
            },
          });
        } else {
          updateComposerDraftSettings(draftKey, {
            workspaceSelection: {
              mode: "worktree",
              branch: currentWorkspace?.branch ?? null,
              worktreePath: null,
              ...(currentWorkspace?.startFromOrigin !== undefined
                ? { startFromOrigin: currentWorkspace.startFromOrigin }
                : {}),
              ...preservedRepositories,
            },
          });
        }
      }
    }
    if (agent.provider !== null || agent.model !== null) {
      const currentInstanceId = draftKey
        ? (getComposerDraftSnapshot(draftKey).modelSelection?.instanceId ?? null)
        : (threadShell?.runtime?.providerInstanceId ??
          threadShell?.modelSelection.instanceId ??
          null);
      const result = resolveAgentModelSelection({
        agentProvider: agent.provider,
        agentModel: agent.model,
        providers,
        currentInstanceId,
      });
      if (result.kind === "unavailable") {
        notices.push(result.reason);
      } else if (result.kind === "resolved" && draftKey) {
        updateComposerDraftSettings(draftKey, { modelSelection: result.selection });
      } else if (result.kind === "resolved" && threadId && threadTarget) {
        const switchesProvider =
          currentInstanceId !== null && result.selection.instanceId !== currentInstanceId;
        if (
          switchesProvider &&
          !threadAllowsProviderSwitch({
            thread: threadShell,
            projection: threadStructure?.projection,
          })
        ) {
          notices.push(
            "This started thread cannot switch providers. Its current provider selection was kept.",
          );
        } else {
          selectThreadModel(threadTarget, result.selection, m);
        }
      }
    }
    setNotice(notices.length > 0 ? notices.join(" ") : null);
  };

  const missingSets = libraryLoaded
    ? effectiveSets.filter((name) => !sets.some((set) => set.name === name))
    : [];

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title="Agent & Skills" onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScreenScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-5 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <View className="flex-row gap-2">
            <Button
              label="Configure"
              tone={view === "configure" ? "primary" : "secondary"}
              onPress={() => setView("configure")}
            />
            <Button
              label={`Effective Overlay (${overlays.length})`}
              tone={view === "overlay" ? "primary" : "secondary"}
              onPress={() => setView("overlay")}
            />
          </View>
          {error ? <Text className="text-danger-foreground">{error}</Text> : null}
          {notice ? <Text className="text-foreground-muted">{notice}</Text> : null}
          {busy ? (
            <Text className="text-foreground-muted">Loading Agents & Skills…</Text>
          ) : !loaded ? (
            <View className="gap-3">
              <Text className="text-foreground-muted">Could not load Agents & Skills.</Text>
              <Button
                label="Retry"
                icon="arrow.clockwise"
                size="compact"
                onPress={() => {
                  setFailedTargetKey(null);
                  setError(null);
                  loadTarget();
                }}
              />
            </View>
          ) : view === "configure" ? (
            <>
              <ListSection title="Personal Agent">
                <ListToggleRow
                  label="None (manual Skill Sets only)"
                  disabled={saving}
                  value={selection.agentId === null}
                  onValueChange={(enabled) => {
                    if (enabled) chooseAgent(null);
                  }}
                />
                {agents.map((agent) => (
                  <ListToggleRow
                    key={agent.id}
                    label={agent.name}
                    description={formatAgentRowDescription(agent, providers)}
                    disabled={saving}
                    value={selection.agentId === agent.id}
                    onValueChange={(enabled) => chooseAgent(enabled ? agent : null)}
                  />
                ))}
                {selection.agentId && !activeAgent ? (
                  <ListToggleRow
                    label={`Missing Agent (${selection.agentId})`}
                    disabled={saving}
                    value
                    onValueChange={() => chooseAgent(null)}
                  />
                ) : null}
                {agents.length === 0 && !selection.agentId ? (
                  <Text className="px-4 py-3 text-foreground-muted">
                    No Agents yet. Create one in Settings → Agents → Agents & Skills.
                  </Text>
                ) : null}
              </ListSection>
              <ListSection
                title="Skill Sets"
                footer="Changes apply to this thread and do not modify the Agent file."
              >
                {sets.map((set) => {
                  const selected = effectiveSets.includes(set.name);
                  const defaulted = activeAgent?.skillSets.includes(set.name) ?? false;
                  return (
                    <ListToggleRow
                      key={set.name}
                      label={set.name}
                      disabled={saving}
                      description={
                        activeAgent === null
                          ? undefined
                          : selected && defaulted
                            ? "Agent default"
                            : selected
                              ? "+ thread"
                              : defaulted
                                ? "− removed"
                                : undefined
                      }
                      value={selected}
                      onValueChange={(value) => toggleSkillSet(set.name, value)}
                    />
                  );
                })}
                {missingSets.map((name) => (
                  <ListToggleRow
                    key={name}
                    label={`Missing set: ${name}`}
                    disabled={saving}
                    value
                    onValueChange={() => toggleSkillSet(name, false)}
                  />
                ))}
                {sets.length === 0 && missingSets.length === 0 && libraryLoaded ? (
                  <Text className="px-4 py-3 text-foreground-muted">
                    No curated Skill Sets are available.
                  </Text>
                ) : null}
                {activeAgent && selection.skillSetsCustomized ? (
                  <View className="p-3">
                    <Button
                      label="Reset to Agent defaults"
                      icon="arrow.uturn.backward"
                      disabled={saving}
                      onPress={() =>
                        void persist({
                          agentId: activeAgent.id,
                          skillSets: [],
                          skillSetsCustomized: false,
                        })
                      }
                    />
                  </View>
                ) : null}
              </ListSection>
            </>
          ) : overlays.length ? (
            overlays.map((overlay) => <OverlayView key={overlay.overlayId} overlay={overlay} />)
          ) : (
            <Text className="text-foreground-muted">
              No Effective Overlay snapshots have been recorded for this thread yet.
            </Text>
          )}
        </ScreenScrollView>
      </ScreenContent>
    </View>
  );
}

function OverlayView({ overlay }: { readonly overlay: EffectiveOverlaySnapshot }) {
  const removedDefaults =
    overlay.agentId !== null
      ? overlay.agentDefaultSkillSets.filter((name) => !overlay.skillSets.includes(name))
      : [];
  return (
    <View className="gap-4 rounded-2xl bg-grouped-card p-4">
      <Text className="font-t3-semibold text-foreground">
        {overlay.agentName ?? "Manual Skill Sets"} · {overlay.driver}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {new Date(overlay.createdAt).toLocaleString()} · {overlay.overlayId}
      </Text>
      <Text className="text-sm text-foreground-muted">
        UNIFY_WORKSPACE_DIR: {overlay.workspaceDir ?? "not set"}
      </Text>
      {overlay.warnings.map((warning) => (
        <Text key={warning} className="text-sm text-danger-foreground">
          {warning}
        </Text>
      ))}
      <Text className="font-t3-medium text-foreground">Mounted Skill Sets</Text>
      {overlay.skillSets.map((name) => {
        const addedForThread =
          overlay.agentId !== null && !overlay.agentDefaultSkillSets.includes(name);
        return (
          <Text key={name} className="text-sm text-foreground">
            {name}
            {addedForThread ? " (+ thread)" : ""}
          </Text>
        );
      })}
      {removedDefaults.map((name) => (
        <Text key={name} className="text-sm text-foreground-muted">
          Removed: {name}
        </Text>
      ))}
      {overlay.skills.map((skill) => (
        <Text key={`${skill.skillSet}/${skill.name}`} className="text-xs text-foreground-muted">
          {skill.skillSet}/{skill.name} · {skill.sourceDir}
        </Text>
      ))}
      <Text className="font-t3-medium text-foreground">Instruction layers</Text>
      {overlay.instructionLayers.map((layer) => (
        <Text
          key={`${layer.layer}/${layer.sourcePath ?? layer.label}`}
          className="text-sm text-foreground"
        >
          {layer.layer} · {layer.label}
          {layer.sourcePath ? ` · ${layer.sourcePath}` : ""}
        </Text>
      ))}
      <Text selectable className="rounded-xl bg-screen p-3 font-mono text-xs text-foreground">
        {overlay.renderedInstructions || "No rendered instructions."}
      </Text>
    </View>
  );
}
