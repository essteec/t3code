/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts";
import { BookMarkedIcon, RefreshCwIcon, ShieldAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useEnvironments } from "../../state/environments";
import { AgentsPanel } from "../agents/AgentsPanel";
import { fetchPersonalAgents } from "../agents/api";
import type { AgentsSnapshot } from "../agents/types";
import { fetchCuratedGitStatus, fetchMaintainerConfig, fetchSkillsLibrary } from "./api";
import { MaintainerPanel } from "./MaintainerPanel";
import { SkillSetsPanel } from "./SkillSetsPanel";
import { SourcesPanel } from "./SourcesPanel";
import type { CuratedGitStatus, LibrarySnapshot, MaintainerConfig } from "./types";

type SkillsTab = "agents" | "sources" | "sets" | "maintainer";

export function SkillsPage() {
  const { environments } = useEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [activeTab, setActiveTab] = useState<SkillsTab>("agents");
  const [loadedEnvironmentId, setLoadedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [agentsSnapshot, setAgentsSnapshot] = useState<AgentsSnapshot | null>(null);
  const [gitStatus, setGitStatus] = useState<CuratedGitStatus | null>(null);
  const [maintainerConfig, setMaintainerConfig] = useState<MaintainerConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);

  const effectiveEnvironmentId: EnvironmentId | null =
    selectedEnvironmentId && environments.some((env) => env.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (environments[0]?.environmentId ?? null);

  const isCurrentEnvironmentLoaded = loadedEnvironmentId === effectiveEnvironmentId;
  const activeLibrary = isCurrentEnvironmentLoaded ? library : null;
  const activeAgentsSnapshot = isCurrentEnvironmentLoaded ? agentsSnapshot : null;
  const activeGitStatus = isCurrentEnvironmentLoaded ? gitStatus : null;
  const activeMaintainerConfig = isCurrentEnvironmentLoaded ? maintainerConfig : null;
  const activeErrorMessage = isCurrentEnvironmentLoaded ? errorMessage : null;

  const applyLoadedResults = (
    results: readonly [
      PromiseSettledResult<LibrarySnapshot>,
      PromiseSettledResult<AgentsSnapshot>,
      PromiseSettledResult<CuratedGitStatus>,
      PromiseSettledResult<MaintainerConfig>,
    ],
  ) => {
    const errors: string[] = [];
    const [libRes, agentsRes, gitRes, maintRes] = results;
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
    if (gitRes.status === "fulfilled") {
      setGitStatus(gitRes.value);
    } else {
      errors.push(gitRes.reason instanceof Error ? gitRes.reason.message : String(gitRes.reason));
    }
    if (maintRes.status === "fulfilled") {
      setMaintainerConfig(maintRes.value);
    } else {
      errors.push(
        maintRes.reason instanceof Error ? maintRes.reason.message : String(maintRes.reason),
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
      fetchCuratedGitStatus(effectiveEnvironmentId),
      fetchMaintainerConfig(effectiveEnvironmentId),
    ]);
    if (seq !== refreshSeqRef.current) return;
    applyLoadedResults(results);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads personal skills and agents snapshots when target environment changes
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++refreshSeqRef.current;
    void Promise.allSettled([
      fetchSkillsLibrary(effectiveEnvironmentId, controller.signal),
      fetchPersonalAgents(effectiveEnvironmentId, controller.signal),
      fetchCuratedGitStatus(effectiveEnvironmentId, controller.signal),
      fetchMaintainerConfig(effectiveEnvironmentId, controller.signal),
    ]).then((results) => {
      if (controller.signal.aborted || seq !== refreshSeqRef.current) return;
      const errors: string[] = [];
      const [libRes, agentsRes, gitRes, maintRes] = results;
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
      if (gitRes.status === "fulfilled") {
        setGitStatus(gitRes.value);
      } else {
        setGitStatus(null);
        errors.push(gitRes.reason instanceof Error ? gitRes.reason.message : String(gitRes.reason));
      }
      if (maintRes.status === "fulfilled") {
        setMaintainerConfig(maintRes.value);
      } else {
        setMaintainerConfig(null);
        errors.push(
          maintRes.reason instanceof Error ? maintRes.reason.message : String(maintRes.reason),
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

  const watchedDeltaCount = (activeLibrary?.sources ?? []).filter(
    (entry) => entry.delta?.hasChanges === true,
  ).length;
  const issues = activeLibrary?.issues ?? [];
  const agentIssues = activeAgentsSnapshot?.issues ?? [];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
        <div className="flex items-center gap-3">
          <BookMarkedIcon className="size-5 text-muted-foreground" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold">Agents &amp; Skills</h1>
              {activeGitStatus?.dirty ? (
                <Badge variant="warning" size="sm">
                  Uncommitted edits
                </Badge>
              ) : null}
            </div>
            <p className="font-mono text-xs text-muted-foreground">
              {activeLibrary?.skillsDir ?? "~/.unify/skills"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {environments.length > 1 ? (
            <div className="flex items-center gap-1 border-r pr-2">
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

          <Button
            size="sm"
            variant={activeTab === "agents" ? "default" : "outline"}
            onClick={() => setActiveTab("agents")}
          >
            Agents ({activeAgentsSnapshot?.agents.length ?? 0})
            {agentIssues.length > 0 ? (
              <Badge variant="warning" size="sm">
                {agentIssues.length}
              </Badge>
            ) : null}
          </Button>
          <Button
            size="sm"
            variant={activeTab === "sources" ? "default" : "outline"}
            onClick={() => setActiveTab("sources")}
          >
            Sources
            {watchedDeltaCount > 0 ? (
              <Badge variant="warning" size="sm">
                {watchedDeltaCount}
              </Badge>
            ) : null}
          </Button>
          <Button
            size="sm"
            variant={activeTab === "sets" ? "default" : "outline"}
            onClick={() => setActiveTab("sets")}
          >
            Skill Sets ({activeLibrary?.skillSets.length ?? 0})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "maintainer" ? "default" : "outline"}
            onClick={() => setActiveTab("maintainer")}
          >
            Skill Maintainer
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => {
              void refreshAll();
            }}
          >
            <RefreshCwIcon className="size-3.5" />
            Refresh
          </Button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-5">
        <div className="mx-auto flex max-w-6xl flex-col gap-4">
          {activeErrorMessage ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive-foreground">
              {activeErrorMessage}
            </div>
          ) : null}

          {issues.length > 0 && activeTab !== "agents" ? (
            <div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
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
            />
          ) : null}

          {activeTab === "sources" ? (
            <SourcesPanel
              environmentId={effectiveEnvironmentId}
              sources={activeLibrary?.sources ?? []}
              onRefresh={refreshAll}
              onError={setErrorMessage}
            />
          ) : null}

          {activeTab === "sets" ? (
            <SkillSetsPanel skillSets={activeLibrary?.skillSets ?? []} />
          ) : null}

          {/* Keep MaintainerPanel mounted across tab switches so in-flight runs and output persist. */}
          <div className={activeTab === "maintainer" ? "" : "hidden"}>
            <MaintainerPanel
              environmentId={effectiveEnvironmentId}
              config={activeMaintainerConfig}
              gitStatus={activeGitStatus}
              onRefresh={refreshAll}
              onError={setErrorMessage}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
