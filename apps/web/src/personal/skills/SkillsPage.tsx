/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts";
import { MessageSquarePlusIcon, RefreshCwIcon, ShieldAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useEnvironments } from "../../state/environments";
import { AgentsPanel } from "../agents/AgentsPanel";
import { fetchPersonalAgents } from "../agents/api";
import type { AgentsSnapshot } from "../agents/types";
import { fetchGlobalPrompt, fetchSkillsLibrary } from "./api";
import { GlobalPromptPanel } from "./GlobalPromptPanel";
import { SkillSetsPanel } from "./SkillSetsPanel";
import { SourcesPanel } from "./SourcesPanel";
import type { GlobalPromptSnapshot, LibrarySnapshot } from "./types";
import { useOpenMaintainer } from "./useOpenMaintainer";

type SkillsTab = "agents" | "sets" | "sources" | "global";

export function SkillsPage() {
  const { environments } = useEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [activeTab, setActiveTab] = useState<SkillsTab>("agents");
  const [loadedEnvironmentId, setLoadedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [agentsSnapshot, setAgentsSnapshot] = useState<AgentsSnapshot | null>(null);
  const [globalPrompt, setGlobalPrompt] = useState<GlobalPromptSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);

  const effectiveEnvironmentId: EnvironmentId | null =
    selectedEnvironmentId && environments.some((env) => env.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (environments[0]?.environmentId ?? null);

  const { opening: openingMaintainer, openMaintainer } = useOpenMaintainer(effectiveEnvironmentId);

  const isCurrentEnvironmentLoaded = loadedEnvironmentId === effectiveEnvironmentId;
  const activeLibrary = isCurrentEnvironmentLoaded ? library : null;
  const activeAgentsSnapshot = isCurrentEnvironmentLoaded ? agentsSnapshot : null;
  const activeGlobalPrompt = isCurrentEnvironmentLoaded ? globalPrompt : null;
  const activeErrorMessage = isCurrentEnvironmentLoaded ? errorMessage : null;

  const applyLoadedResults = (
    results: readonly [
      PromiseSettledResult<LibrarySnapshot>,
      PromiseSettledResult<AgentsSnapshot>,
      PromiseSettledResult<GlobalPromptSnapshot>,
    ],
  ) => {
    const errors: string[] = [];
    const [libRes, agentsRes, promptRes] = results;
    if (libRes.status === "fulfilled") {
      setLibrary(libRes.value);
    } else {
      errors.push(libRes.reason instanceof Error ? libRes.reason.message : String(libRes.reason));
    }
    if (agentsRes.status === "fulfilled") {
      setAgentsSnapshot(agentsRes.value);
    } else {
      errors.push(
        agentsRes.reason instanceof Error ? agentsRes.reason.message : String(agentsRes.reason),
      );
    }
    if (promptRes.status === "fulfilled") {
      setGlobalPrompt(promptRes.value);
    } else {
      errors.push(
        promptRes.reason instanceof Error ? promptRes.reason.message : String(promptRes.reason),
      );
    }

    setLoadedEnvironmentId(effectiveEnvironmentId);
    setErrorMessage(errors.length > 0 ? (errors[0] ?? null) : null);
    setLoading(false);
  };

  const refreshAll = async () => {
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    const results = await Promise.allSettled([
      fetchSkillsLibrary(effectiveEnvironmentId),
      fetchPersonalAgents(effectiveEnvironmentId),
      fetchGlobalPrompt(effectiveEnvironmentId),
    ]);
    if (seq !== refreshSeqRef.current) return;
    applyLoadedResults(results);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads personal skills, agents, and global prompt snapshots when target environment changes
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++refreshSeqRef.current;
    void Promise.allSettled([
      fetchSkillsLibrary(effectiveEnvironmentId, controller.signal),
      fetchPersonalAgents(effectiveEnvironmentId, controller.signal),
      fetchGlobalPrompt(effectiveEnvironmentId, controller.signal),
    ]).then((results) => {
      if (controller.signal.aborted || seq !== refreshSeqRef.current) return;
      const errors: string[] = [];
      const [libRes, agentsRes, promptRes] = results;
      if (libRes.status === "fulfilled") {
        setLibrary(libRes.value);
      } else {
        setLibrary(null);
        errors.push(libRes.reason instanceof Error ? libRes.reason.message : String(libRes.reason));
      }
      if (agentsRes.status === "fulfilled") {
        setAgentsSnapshot(agentsRes.value);
      } else {
        setAgentsSnapshot(null);
        errors.push(
          agentsRes.reason instanceof Error ? agentsRes.reason.message : String(agentsRes.reason),
        );
      }
      if (promptRes.status === "fulfilled") {
        setGlobalPrompt(promptRes.value);
      } else {
        setGlobalPrompt(null);
        errors.push(
          promptRes.reason instanceof Error ? promptRes.reason.message : String(promptRes.reason),
        );
      }
      setLoadedEnvironmentId(effectiveEnvironmentId);
      setErrorMessage(errors.length > 0 ? (errors[0] ?? null) : null);
      setLoading(false);
    });
    return () => {
      controller.abort();
    };
  }, [effectiveEnvironmentId]);

  const handleOpenMaintainer = () => {
    setErrorMessage(null);
    void openMaintainer().catch((error) => {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    });
  };

  const issues = activeLibrary?.issues ?? [];
  const agentIssues = activeAgentsSnapshot?.issues ?? [];
  const agentsCount = activeAgentsSnapshot?.agents.length ?? 0;
  const setsCount = activeLibrary?.skillSets.length ?? 0;
  const sourcesCount = activeLibrary?.sources.length ?? 0;

  return (
    <SidebarInset className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/60"
      >
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-semibold">Agents &amp; Skills</h1>
          {environments.length > 1 ? (
            <div className="flex items-center gap-1 border-l pl-3">
              {environments.map((env) => (
                <Button
                  key={env.environmentId}
                  size="xs"
                  variant={env.environmentId === effectiveEnvironmentId ? "secondary" : "ghost"}
                  onClick={() => {
                    setLoading(true);
                    setSelectedEnvironmentId(env.environmentId);
                  }}
                >
                  {env.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ToggleGroup
            variant="segmented"
            value={[activeTab]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "agents" || next === "sets" || next === "sources" || next === "global") {
                setActiveTab(next);
              }
            }}
          >
            <Toggle value="agents">
              Agents
              {agentsCount > 0 ? (
                <span className="text-xs text-muted-foreground">{agentsCount}</span>
              ) : null}
              {agentIssues.length > 0 ? (
                <Badge variant="warning" size="sm">
                  {agentIssues.length}
                </Badge>
              ) : null}
            </Toggle>
            <Toggle value="sets">
              Skill Sets
              {setsCount > 0 ? (
                <span className="text-xs text-muted-foreground">{setsCount}</span>
              ) : null}
            </Toggle>
            <Toggle value="sources">
              Sources
              {sourcesCount > 0 ? (
                <span className="text-xs text-muted-foreground">{sourcesCount}</span>
              ) : null}
            </Toggle>
            <Toggle value="global">Global Prompt</Toggle>
          </ToggleGroup>

          <Button
            size="xs"
            variant="ghost"
            aria-label="Refresh library"
            disabled={loading}
            onClick={() => {
              void refreshAll();
            }}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>

          <Button
            size="xs"
            variant="default"
            disabled={openingMaintainer || effectiveEnvironmentId === null}
            onClick={handleOpenMaintainer}
          >
            <MessageSquarePlusIcon className="size-3.5" />
            {openingMaintainer ? "Opening..." : "Maintainer"}
          </Button>
        </div>
      </WorkspacePageHeader>

      <main className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-6">
        <div className="mx-auto flex max-w-5xl flex-col gap-5">
          {activeErrorMessage ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive-foreground">
              {activeErrorMessage}
            </div>
          ) : null}

          {issues.length > 0 && activeTab !== "agents" && activeTab !== "global" ? (
            <div className="rounded-xl border border-warning/40 bg-warning/5 p-3">
              <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-warning-foreground">
                <ShieldAlertIcon className="size-4" />
                Library Validation Warnings ({issues.length})
              </div>
              <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                {issues.map((issue) => (
                  <li key={`${issue.file}:${issue.message}`} className="font-mono">
                    {issue.message} ({issue.file})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {activeTab === "agents" ? (
            <AgentsPanel
              key={effectiveEnvironmentId ?? "primary"}
              environmentId={effectiveEnvironmentId}
              agentsDir={activeAgentsSnapshot?.agentsDir ?? "~/.unify/agents"}
              agents={activeAgentsSnapshot?.agents ?? []}
              issues={agentIssues}
              skillSets={activeLibrary?.skillSets ?? []}
              onRefresh={refreshAll}
              onError={setErrorMessage}
              onOpenMaintainer={handleOpenMaintainer}
              openingMaintainer={openingMaintainer}
            />
          ) : null}

          {activeTab === "sets" ? (
            <SkillSetsPanel
              skillsDir={activeLibrary?.skillsDir ?? "~/.unify/skills"}
              skillSets={activeLibrary?.skillSets ?? []}
              onOpenMaintainer={handleOpenMaintainer}
              openingMaintainer={openingMaintainer}
            />
          ) : null}

          {activeTab === "sources" ? (
            <SourcesPanel
              environmentId={effectiveEnvironmentId}
              skillsDir={activeLibrary?.skillsDir ?? "~/.unify/skills"}
              sources={activeLibrary?.sources ?? []}
              categories={activeLibrary?.categories ?? []}
              onRefresh={refreshAll}
              onError={setErrorMessage}
              onOpenMaintainer={handleOpenMaintainer}
              openingMaintainer={openingMaintainer}
            />
          ) : null}

          {activeTab === "global" ? (
            <GlobalPromptPanel
              key={`${effectiveEnvironmentId ?? "primary"}:${activeGlobalPrompt?.filePath ?? "global"}:${activeGlobalPrompt?.content ?? ""}`}
              environmentId={effectiveEnvironmentId}
              filePath={activeGlobalPrompt?.filePath ?? "~/.unify/global.md"}
              savedContent={activeGlobalPrompt?.content ?? ""}
              onSaved={(content, filePath) => {
                setGlobalPrompt({ content, filePath });
              }}
              onError={setErrorMessage}
            />
          ) : null}
        </div>
      </main>
    </SidebarInset>
  );
}
