/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { BookMarkedIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  fetchCuratedGitStatus,
  fetchMaintainerConfig,
  fetchSkillProfiles,
  fetchSkillsLibrary,
} from "./api";
import { MaintainerPanel } from "./MaintainerPanel";
import { SkillSetsPanel } from "./SkillSetsPanel";
import { SourcesPanel } from "./SourcesPanel";
import type { AgentProfile, CuratedGitStatus, LibrarySnapshot, MaintainerConfig } from "./types";

type SkillsTab = "sources" | "sets" | "maintainer";

export function SkillsPage() {
  const [activeTab, setActiveTab] = useState<SkillsTab>("sources");
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [profiles, setProfiles] = useState<ReadonlyArray<AgentProfile>>([]);
  const [gitStatus, setGitStatus] = useState<CuratedGitStatus | null>(null);
  const [maintainerConfig, setMaintainerConfig] = useState<MaintainerConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const refreshAll = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [lib, profs, git, maint] = await Promise.all([
        fetchSkillsLibrary(),
        fetchSkillProfiles(),
        fetchCuratedGitStatus(),
        fetchMaintainerConfig(),
      ]);
      setLibrary(lib);
      setProfiles(profs.profiles);
      setGitStatus(git);
      setMaintainerConfig(maint);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
    setLoading(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads initial personal skills library snapshot from the server on page mount
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchSkillsLibrary(),
      fetchSkillProfiles(),
      fetchCuratedGitStatus(),
      fetchMaintainerConfig(),
    ])
      .then(([lib, profs, git, maint]) => {
        if (cancelled) return;
        setLibrary(lib);
        setProfiles(profs.profiles);
        setGitStatus(git);
        setMaintainerConfig(maint);
        setErrorMessage(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setErrorMessage(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const watchedDeltaCount = (library?.sources ?? []).filter(
    (entry) => entry.delta?.hasChanges === true,
  ).length;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
        <div className="flex items-center gap-3">
          <BookMarkedIcon className="size-5 text-muted-foreground" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold">Curated Skills</h1>
              {gitStatus?.dirty ? (
                <Badge variant="warning" size="sm">
                  Uncommitted edits
                </Badge>
              ) : null}
            </div>
            <p className="font-mono text-xs text-muted-foreground">
              {library?.skillsDir ?? "~/.unify/skills"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            Skill Sets & Profiles ({library?.skillSets.length ?? 0})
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
          {errorMessage ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive-foreground">
              {errorMessage}
            </div>
          ) : null}

          {activeTab === "sources" ? (
            <SourcesPanel
              sources={library?.sources ?? []}
              onRefresh={refreshAll}
              onError={setErrorMessage}
            />
          ) : null}

          {activeTab === "sets" ? (
            <SkillSetsPanel
              skillSets={library?.skillSets ?? []}
              profiles={profiles}
              issues={library?.issues ?? []}
              onRefresh={refreshAll}
              onError={setErrorMessage}
            />
          ) : null}

          {activeTab === "maintainer" ? (
            <MaintainerPanel
              config={maintainerConfig}
              gitStatus={gitStatus}
              onRefresh={refreshAll}
              onError={setErrorMessage}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
