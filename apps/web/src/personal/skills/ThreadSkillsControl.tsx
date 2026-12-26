/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Option from "effect/Option";
import {
  AlertTriangleIcon,
  BookMarkedIcon,
  BotIcon,
  EyeIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";

import { getStartedThreadModelChangeBlockReason } from "../../components/ChatView.logic";
import { useApplyThreadModelPick } from "../../components/chat/useApplyThreadModelPick";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { resolveNewDraftStartFromOrigin } from "../../lib/chatThreadActions";
import { readProject } from "../../state/entities";
import { readEnvironment } from "../../state/environments";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { formatShortTimestamp } from "../../timestampFormat";
import { fetchPersonalAgents } from "../agents/api";
import {
  formatProviderLabel,
  formatRuntimeModeLabel,
  formatWorkspaceModeLabel,
  resolveAgentModelSelection,
} from "../agents/providerMapping";
import type { AgentValidationIssue, PersonalAgent } from "../agents/types";
import { fetchSkillsLibrary, fetchThreadSkills, updateThreadSkillsSelection } from "./api";
import type { EffectiveOverlaySnapshot, SkillSetEntry, ThreadSkillSelection } from "./types";

interface ThreadSkillsControlProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

function sameStringSet(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((item) => rightSet.has(item));
}

export function ThreadSkillsControl({ environmentId, threadId }: ThreadSkillsControlProps) {
  const registry = useContext(RegistryContext);
  const applyThreadModelPick = useApplyThreadModelPick();
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [skillSets, setSkillSets] = useState<ReadonlyArray<SkillSetEntry>>([]);
  const [agents, setAgents] = useState<ReadonlyArray<PersonalAgent>>([]);
  const [agentIssues, setAgentIssues] = useState<ReadonlyArray<AgentValidationIssue>>([]);
  const [selection, setSelection] = useState<ThreadSkillSelection>({
    threadId,
    agentId: null,
    skillSets: [],
    skillSetsCustomized: false,
    updatedAt: "",
  });
  const [overlays, setOverlays] = useState<ReadonlyArray<EffectiveOverlaySnapshot>>([]);
  const [selectedOverlayIndex, setSelectedOverlayIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const selectionSeqRef = useRef(0);
  const catalogSeqRef = useRef(0);

  const loadThreadState = async () => {
    const selectionSeq = ++selectionSeqRef.current;
    const catalogSeq = ++catalogSeqRef.current;
    try {
      const [threadData, libData, agentsData] = await Promise.all([
        fetchThreadSkills(threadId, environmentId),
        fetchSkillsLibrary(environmentId),
        fetchPersonalAgents(environmentId),
      ]);
      if (catalogSeq === catalogSeqRef.current) {
        setOverlays(threadData.overlays);
        setSkillSets(libData.skillSets);
        setAgents(agentsData.agents);
        setAgentIssues(agentsData.issues);
        setLibraryLoaded(true);
      }
      if (selectionSeq === selectionSeqRef.current) {
        setSelection(threadData.selection);
        setLoaded(true);
        setErrorText(null);
      }
    } catch (error) {
      if (selectionSeq === selectionSeqRef.current || catalogSeq === catalogSeqRef.current) {
        setErrorText(error instanceof Error ? error.message : String(error));
      }
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches thread agent/skill selection, library sets, overlay snapshots, and agent names when mounted for active thread
  useEffect(() => {
    const controller = new AbortController();
    const selectionSeq = ++selectionSeqRef.current;
    const catalogSeq = ++catalogSeqRef.current;
    void Promise.all([
      fetchThreadSkills(threadId, environmentId, controller.signal),
      fetchSkillsLibrary(environmentId, controller.signal),
      fetchPersonalAgents(environmentId, controller.signal),
    ])
      .then(([threadData, libData, agentsData]) => {
        if (controller.signal.aborted) return;
        if (catalogSeq === catalogSeqRef.current) {
          setOverlays(threadData.overlays);
          setSkillSets(libData.skillSets);
          setAgents(agentsData.agents);
          setAgentIssues(agentsData.issues);
          setLibraryLoaded(true);
        }
        if (selectionSeq === selectionSeqRef.current) {
          setSelection(threadData.selection);
          setLoaded(true);
          setErrorText(null);
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (selectionSeq === selectionSeqRef.current || catalogSeq === catalogSeqRef.current) {
          setErrorText(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      controller.abort();
    };
  }, [environmentId, threadId]);

  const activeAgent =
    selection.agentId !== null
      ? (agents.find((agent) => agent.id === selection.agentId) ?? null)
      : null;

  const effectiveSkillSets =
    selection.skillSetsCustomized || activeAgent === null
      ? selection.skillSets
      : [...new Set([...activeAgent.skillSets, ...selection.skillSets])];

  const isSkillSetsCustomizedFromAgent =
    activeAgent !== null && !sameStringSet(effectiveSkillSets, activeAgent.skillSets);

  const missingSkillSets = libraryLoaded
    ? effectiveSkillSets.filter((name) => !skillSets.some((set) => set.name === name))
    : [];

  const persistSelection = async (next: {
    readonly agentId: string | null;
    readonly skillSets: ReadonlyArray<string>;
    readonly skillSetsCustomized: boolean;
  }) => {
    if (!loaded) return;
    const seq = ++selectionSeqRef.current;
    setSaving(true);
    try {
      const updated = await updateThreadSkillsSelection(threadId, next, environmentId);
      if (seq !== selectionSeqRef.current) return;
      setSelection(updated.selection);
      setErrorText(null);
    } catch (error) {
      if (seq !== selectionSeqRef.current) return;
      setErrorText(error instanceof Error ? error.message : String(error));
    }
    if (seq === selectionSeqRef.current) {
      setSaving(false);
    }
  };

  const applyAgentComposerDefaults = (agent: PersonalAgent): ReadonlyArray<string> => {
    const notices: string[] = [];
    const store = useComposerDraftStore.getState();
    const threadRef = scopeThreadRef(environmentId, threadId);
    const draftId = store.getDraftIdByRef(threadRef);
    const target: ComposerThreadTarget = draftId ?? threadRef;

    if (agent.runtimeMode !== null) {
      store.setRuntimeMode(target, agent.runtimeMode);
      if (draftId !== null) {
        store.setDraftThreadContext(draftId, { runtimeMode: agent.runtimeMode });
      }
    }

    if (agent.workspaceMode !== null) {
      if (draftId !== null) {
        const draftSession = store.getDraftSession(draftId);
        const serverSettings =
          readEnvironment(environmentId)?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
        const project = draftSession
          ? readProject(scopeProjectRef(draftSession.environmentId, draftSession.projectId))
          : undefined;
        const newWorktreesStartFromOrigin = draftSession
          ? resolveProjectSettings(serverSettings, draftSession.projectId, project).settings
              .newWorktreesStartFromOrigin
          : serverSettings.newWorktreesStartFromOrigin;
        store.setDraftThreadContext(draftId, {
          envMode: agent.workspaceMode,
          workspaceExplicit: true,
          startFromOrigin: resolveNewDraftStartFromOrigin({
            envMode: agent.workspaceMode,
            newWorktreesStartFromOrigin,
          }),
          ...(agent.workspaceMode === "worktree" && draftSession?.worktreePath
            ? { worktreePath: null }
            : {}),
        });
      } else {
        notices.push(
          `Workspace mode (${agent.workspaceMode}) applies to new draft threads; existing thread workspace was kept.`,
        );
      }
    }

    if (agent.provider !== null || agent.model !== null) {
      const currentDraft = store.getComposerDraft(target);
      const threadShell = registry.get(environmentThreadShells.threadShellAtom(threadRef));
      const currentInstanceId =
        currentDraft?.activeProvider ?? threadShell?.modelSelection.instanceId ?? null;
      const resolved = resolveAgentModelSelection({
        agentProvider: agent.provider,
        agentModel: agent.model,
        providers: serverProviders,
        currentInstanceId,
      });
      if (resolved.kind === "resolved") {
        const serverProjection = Option.getOrNull(
          registry.get(environmentThreadDetails.stateAtom(threadRef)).data,
        );
        const blockReason =
          draftId === null && threadShell != null
            ? getStartedThreadModelChangeBlockReason({
                hasStartedSession: threadShell.runtime !== null,
                supportsProviderSwitchingViaHandoff:
                  threadSupportsProviderHandoff(serverProjection),
                currentModelSelection: threadShell.modelSelection,
                currentProviderInstanceId: threadShell.runtime?.providerInstanceId ?? null,
                nextModelSelection: resolved.selection,
              })
            : null;
        if (blockReason !== null) {
          notices.push(`${blockReason.title}: ${blockReason.description}`);
        } else {
          store.setModelSelection(target, resolved.selection, {
            explicit: true,
            replaceOptions: true,
          });
          if (draftId === null) {
            void applyThreadModelPick(target);
          }
        }
      } else if (resolved.kind === "unavailable") {
        notices.push(resolved.reason);
      }
    }

    return notices;
  };

  const selectAgent = (agent: PersonalAgent | null) => {
    if (!loaded) return;
    if (agent === null) {
      setNoticeText(null);
      void persistSelection({
        agentId: null,
        skillSets: effectiveSkillSets,
        skillSetsCustomized: effectiveSkillSets.length > 0,
      });
      return;
    }

    const notices = applyAgentComposerDefaults(agent);
    setNoticeText(notices.length > 0 ? notices.join(" ") : null);
    void persistSelection({
      agentId: agent.id,
      skillSets: [],
      skillSetsCustomized: false,
    });
  };

  const toggleSkillSet = (setName: string) => {
    const exists = effectiveSkillSets.includes(setName);
    const nextSets = exists
      ? effectiveSkillSets.filter((name) => name !== setName)
      : [...effectiveSkillSets, setName];
    const matchesAgentDefaults =
      activeAgent !== null && sameStringSet(nextSets, activeAgent.skillSets);
    void persistSelection({
      agentId: selection.agentId,
      skillSets: matchesAgentDefaults ? [] : nextSets,
      skillSetsCustomized: !matchesAgentDefaults,
    });
  };

  const resetSkillSetsToAgentDefaults = () => {
    if (activeAgent === null) return;
    void persistSelection({
      agentId: activeAgent.id,
      skillSets: [],
      skillSetsCustomized: false,
    });
  };

  const hasActiveConfig = selection.agentId !== null || effectiveSkillSets.length > 0;
  const triggerLabel =
    activeAgent !== null
      ? activeAgent.name
      : selection.agentId !== null
        ? selection.agentId
        : "Agent & Skills";
  const activeOverlay = overlays[selectedOverlayIndex] ?? overlays[0] ?? null;
  const controlsDisabled = saving || !loaded;

  const activeOverlayDefaultSetLookup = new Set(activeOverlay?.agentDefaultSkillSets ?? []);
  const activeOverlayRemovedDefaults =
    activeOverlay && activeOverlay.agentId !== null
      ? activeOverlay.agentDefaultSkillSets.filter(
          (setName) => !activeOverlay.skillSets.includes(setName),
        )
      : [];

  return (
    <>
      <Popover
        open={popoverOpen}
        onOpenChange={(nextOpen) => {
          setPopoverOpen(nextOpen);
          if (nextOpen) {
            void loadThreadState();
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              size="xs"
              variant={hasActiveConfig ? "secondary" : "ghost"}
              aria-label="Configure thread Agent, Skill Sets, and inspect effective overlay"
            />
          }
        >
          {selection.agentId !== null ? (
            <BotIcon className="size-3.5" />
          ) : (
            <BookMarkedIcon className="size-3.5" />
          )}
          <span className="max-w-32 truncate">{triggerLabel}</span>
          {effectiveSkillSets.length > 0 ? (
            <Badge variant="outline" size="sm">
              {effectiveSkillSets.length}
            </Badge>
          ) : null}
        </PopoverTrigger>

        <PopoverPopup align="end" width="md">
          <div className="flex flex-col gap-3 p-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Agent &amp; Skills</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setPopoverOpen(false);
                  setInspectorOpen(true);
                  void loadThreadState();
                }}
              >
                <EyeIcon className="size-3" />
                Inspect Overlay ({overlays.length})
              </Button>
            </div>

            {errorText ? (
              <div className="rounded border border-destructive/40 bg-destructive/5 p-2 text-destructive-foreground">
                {errorText}
              </div>
            ) : null}

            {noticeText ? (
              <div className="rounded border border-warning/40 bg-warning/5 p-2 text-warning-foreground">
                {noticeText}
              </div>
            ) : null}

            {agentIssues.length > 0 ? (
              <div className="rounded border border-warning/40 bg-warning/5 p-2 text-warning-foreground">
                {agentIssues.length} agent file warning(s) in ~/.unify/agents. Check Agents &amp;
                Skills.
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground">Personal Agent (applies defaults)</span>
              {agents.length === 0 && selection.agentId === null ? (
                <p className="text-muted-foreground">
                  No Personal Agents yet. Create one on the Agents &amp; Skills page.
                </p>
              ) : (
                <div className="flex max-h-44 flex-col gap-1 overflow-y-auto">
                  <Button
                    size="xs"
                    variant={selection.agentId === null ? "default" : "outline"}
                    disabled={controlsDisabled}
                    onClick={() => selectAgent(null)}
                  >
                    None (manual Skill Sets only)
                  </Button>
                  {agents.map((agent) => {
                    const isSelected = selection.agentId === agent.id;
                    const defaultSummaryParts: string[] = [];
                    if (agent.skillSets.length > 0) {
                      defaultSummaryParts.push(`${agent.skillSets.length} sets`);
                    }
                    if (agent.runtimeMode) {
                      defaultSummaryParts.push(formatRuntimeModeLabel(agent.runtimeMode));
                    }
                    if (agent.workspaceMode) {
                      defaultSummaryParts.push(formatWorkspaceModeLabel(agent.workspaceMode));
                    }
                    if (agent.provider || agent.model) {
                      defaultSummaryParts.push(
                        [agent.provider ? formatProviderLabel(agent.provider) : null, agent.model]
                          .filter(Boolean)
                          .join(" / "),
                      );
                    }
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        disabled={controlsDisabled}
                        onClick={() => selectAgent(agent)}
                        className={`flex flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors disabled:opacity-50 ${
                          isSelected
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border hover:bg-muted/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{agent.name}</span>
                          {isSelected ? (
                            <Badge variant="info" size="sm">
                              Active
                            </Badge>
                          ) : null}
                        </div>
                        {agent.description ? (
                          <span className="line-clamp-1 text-muted-foreground">
                            {agent.description}
                          </span>
                        ) : null}
                        {defaultSummaryParts.length > 0 ? (
                          <span className="text-2xs text-muted-foreground">
                            {defaultSummaryParts.join(" · ")}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
              {selection.agentId !== null && activeAgent === null ? (
                <p className="text-warning-foreground">
                  Selected agent &ldquo;{selection.agentId}&rdquo; was not found in ~/.unify/agents.
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5 border-t pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <SlidersHorizontalIcon className="size-3" />
                  <span>Skill Sets (thread override)</span>
                </span>
                {isSkillSetsCustomizedFromAgent ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={controlsDisabled}
                    onClick={resetSkillSetsToAgentDefaults}
                  >
                    <RotateCcwIcon className="size-3" />
                    Reset
                  </Button>
                ) : null}
              </div>

              {skillSets.length === 0 && missingSkillSets.length === 0 ? (
                <p className="text-muted-foreground">
                  No Skill Sets found. Curate sets on the Agents &amp; Skills page.
                </p>
              ) : (
                <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                  {skillSets.map((set) => {
                    const checked = effectiveSkillSets.includes(set.name);
                    const isAgentDefault = activeAgent?.skillSets.includes(set.name) === true;
                    const overrideTag =
                      activeAgent === null
                        ? null
                        : checked && !isAgentDefault
                          ? "added"
                          : !checked && isAgentDefault
                            ? "removed"
                            : null;
                    return (
                      <label
                        key={set.name}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 hover:bg-muted/40"
                      >
                        <span className="flex items-center gap-2">
                          <Checkbox
                            checked={checked}
                            disabled={controlsDisabled}
                            onCheckedChange={() => toggleSkillSet(set.name)}
                          />
                          <span className="font-medium">{set.name}</span>
                          {overrideTag === "added" ? (
                            <Badge variant="info" size="sm">
                              + thread
                            </Badge>
                          ) : overrideTag === "removed" ? (
                            <Badge variant="warning" size="sm">
                              − removed
                            </Badge>
                          ) : null}
                        </span>
                        <span className="text-muted-foreground">
                          {set.skills.length} skills{set.hasRules ? " + rules" : ""}
                        </span>
                      </label>
                    );
                  })}
                  {missingSkillSets.map((missingName) => (
                    <label
                      key={`missing:${missingName}`}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/5 px-2 py-1.5"
                    >
                      <span className="flex items-center gap-2">
                        <Checkbox
                          checked
                          disabled={controlsDisabled}
                          onCheckedChange={() => toggleSkillSet(missingName)}
                        />
                        <span className="font-medium">{missingName}</span>
                      </span>
                      <Badge variant="warning" size="sm">
                        Missing set
                      </Badge>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        </PopoverPopup>
      </Popover>

      <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>Effective Instructions &amp; Skills</DialogTitle>
            <DialogDescription>
              Read-only snapshot of the exact ephemeral overlay delivered to agent sessions in this
              thread.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 text-xs">
              {overlays.length === 0 ? (
                <div className="rounded-md border border-dashed p-6 text-center text-muted-foreground">
                  No Effective Overlay has been recorded for this thread yet. Select an Agent or
                  attach Skill Sets and start a session to capture its snapshot.
                </div>
              ) : (
                <>
                  {overlays.length > 1 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {overlays.map((item, idx) => (
                        <Button
                          key={item.overlayId}
                          size="xs"
                          variant={idx === selectedOverlayIndex ? "default" : "outline"}
                          onClick={() => setSelectedOverlayIndex(idx)}
                        >
                          {item.driver} ({formatShortTimestamp(item.createdAt, "locale")})
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  {activeOverlay ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" size="sm">
                          Driver: {activeOverlay.driver}
                        </Badge>
                        <Badge variant="secondary" size="sm">
                          Overlay: {activeOverlay.overlayId}
                        </Badge>
                        {activeOverlay.agentName ? (
                          <Badge variant="info" size="sm">
                            Agent: {activeOverlay.agentName}
                          </Badge>
                        ) : null}
                        {activeOverlay.workspaceDir ? (
                          <Badge variant="outline" size="sm">
                            UNIFY_WORKSPACE_DIR: {activeOverlay.workspaceDir}
                          </Badge>
                        ) : null}
                      </div>

                      {activeOverlay.warnings.length > 0 ? (
                        <div className="rounded-md border border-warning/40 bg-warning/5 p-2.5 text-warning-foreground">
                          <div className="mb-1 flex items-center gap-1.5 font-semibold">
                            <AlertTriangleIcon className="size-3.5" />
                            Overlay Warnings
                          </div>
                          <ul className="flex list-disc flex-col gap-0.5 pl-4">
                            {activeOverlay.warnings.map((warning) => (
                              <li key={warning}>{warning}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      <div>
                        <div className="mb-1 font-semibold">Mounted Skill Sets &amp; Skills</div>
                        {activeOverlay.skillSets.length === 0 &&
                        activeOverlay.skills.length === 0 &&
                        activeOverlayRemovedDefaults.length === 0 ? (
                          <p className="text-muted-foreground">No Skill Sets mounted.</p>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {activeOverlay.skillSets.length > 0 ||
                            activeOverlayRemovedDefaults.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {activeOverlay.skillSets.map((setName) => {
                                  const addedForThread =
                                    activeOverlay.agentId !== null &&
                                    !activeOverlayDefaultSetLookup.has(setName);
                                  return (
                                    <Badge
                                      key={setName}
                                      variant={addedForThread ? "info" : "secondary"}
                                      size="sm"
                                    >
                                      Set: {setName}
                                      {addedForThread ? " (+ thread)" : ""}
                                    </Badge>
                                  );
                                })}
                                {activeOverlayRemovedDefaults.map((setName) => (
                                  <Badge key={`removed:${setName}`} variant="warning" size="sm">
                                    Removed: {setName}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}
                            {activeOverlay.skills.length > 0 ? (
                              <div className="flex flex-col gap-1">
                                {activeOverlay.skills.map((skill) => (
                                  <div
                                    key={`${skill.skillSet}:${skill.name}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/20 px-2 py-1"
                                  >
                                    <Badge variant="outline" size="sm">
                                      {skill.skillSet}/{skill.name}
                                    </Badge>
                                    <span className="truncate font-mono text-muted-foreground">
                                      {skill.sourceDir}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : activeOverlay.skillSets.length > 0 ? (
                              <p className="text-muted-foreground">
                                Rules-only Skill Set (no individual SKILL.md folders).
                              </p>
                            ) : (
                              <p className="text-muted-foreground">
                                No Skill Sets mounted for this run.
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="mb-1 font-semibold">
                          Instruction Layers (Deterministic Order)
                        </div>
                        {activeOverlay.instructionLayers.length === 0 ? (
                          <p className="text-muted-foreground">No layered instructions injected.</p>
                        ) : (
                          <ol className="flex list-decimal flex-col gap-1 pl-4">
                            {activeOverlay.instructionLayers.map((layer) => (
                              <li key={`${layer.layer}:${layer.label}`}>
                                <span className="font-medium">{layer.label}</span>
                                {layer.sourcePath ? (
                                  <span className="ml-1.5 font-mono text-muted-foreground">
                                    ({layer.sourcePath})
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>

                      <div>
                        <div className="mb-1 font-semibold">Rendered Effective Instructions</div>
                        <pre className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                          {activeOverlay.renderedInstructions || "(Empty)"}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
