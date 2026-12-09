/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts";
import {
  GitBranchIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { deleteSkillSource, pinSkillSource, saveSkillSource, syncSkillSources } from "./api";
import type { SkillSource, SourceWithStatus } from "./types";

interface SourcesPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly sources: ReadonlyArray<SourceWithStatus>;
  readonly onRefresh: () => Promise<void>;
  readonly onError: (message: string) => void;
}

export function SourcesPanel({ environmentId, sources, onRefresh, onError }: SourcesPanelProps) {
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [ref, setRef] = useState("");
  const [watchedPathsInput, setWatchedPathsInput] = useState("skills/");
  const [saving, setSaving] = useState(false);
  const [busySourceIds, setBusySourceIds] = useState<ReadonlySet<string>>(() => new Set());
  const [syncingAll, setSyncingAll] = useState(false);
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);

  const setSourceBusy = (sourceId: string, busy: boolean) => {
    setBusySourceIds((current) => {
      const next = new Set(current);
      if (busy) {
        next.add(sourceId);
      } else {
        next.delete(sourceId);
      }
      return next;
    });
  };

  const resetForm = () => {
    setEditingSourceId(null);
    setName("");
    setUrl("");
    setRef("");
    setWatchedPathsInput("skills/");
  };

  const startEditSource = (source: SkillSource) => {
    setEditingSourceId(source.id);
    setName(source.name);
    setUrl(source.url);
    setRef(source.ref ?? "");
    setWatchedPathsInput(source.watchedPaths.join(", "));
  };

  const handleSaveSource = async () => {
    if (!url.trim()) return;
    setSaving(true);
    try {
      const watchedPaths = watchedPathsInput
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      await saveSkillSource(
        {
          ...(editingSourceId ? { id: editingSourceId } : {}),
          name: name.trim() || url.trim(),
          url: url.trim(),
          ref: ref.trim() || null,
          watchedPaths,
        },
        environmentId,
      );
      resetForm();
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSaving(false);
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      await syncSkillSources(undefined, environmentId);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSyncingAll(false);
  };

  const handleSyncOne = async (sourceId: string) => {
    setSourceBusy(sourceId, true);
    try {
      await syncSkillSources(sourceId, environmentId);
      await onRefresh();
      setExpandedDiffId(sourceId);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSourceBusy(sourceId, false);
  };

  const handlePinOne = async (sourceId: string) => {
    setSourceBusy(sourceId, true);
    try {
      await pinSkillSource(sourceId, undefined, environmentId);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSourceBusy(sourceId, false);
  };

  const handleDeleteOne = async (sourceId: string) => {
    setSourceBusy(sourceId, true);
    try {
      await deleteSkillSource(sourceId, environmentId);
      if (editingSourceId === sourceId) {
        resetForm();
      }
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSourceBusy(sourceId, false);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">
              {editingSourceId
                ? `Edit Skill Source (${editingSourceId})`
                : "Register Upstream Skill Source"}
            </h2>
            <p className="text-xs text-muted-foreground">
              Zero-token deterministic mirrors (blobless clones) filtered strictly to watched paths.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={syncingAll || busySourceIds.size > 0 || sources.length === 0}
            onClick={() => {
              void handleSyncAll();
            }}
          >
            <RefreshCwIcon className="size-3.5" />
            {syncingAll ? "Syncing..." : "Sync All"}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            placeholder="Name (e.g. mattpocock-skills)"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            placeholder="Git URL (https://github.com/owner/repo.git)"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Input
            placeholder="Watched paths, comma-separated (e.g. skills/, rules/)"
            value={watchedPathsInput}
            onChange={(event) => setWatchedPathsInput(event.target.value)}
          />
          <div className="flex gap-2">
            <Input
              placeholder="Branch or ref (optional)"
              value={ref}
              onChange={(event) => setRef(event.target.value)}
            />
            <Button
              size="sm"
              disabled={saving || !url.trim()}
              onClick={() => {
                void handleSaveSource();
              }}
            >
              <PlusIcon className="size-3.5" />
              {saving ? "Saving..." : editingSourceId ? "Update" : "Add"}
            </Button>
            {editingSourceId ? (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                <XIcon className="size-3.5" />
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {sources.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No upstream Skill Sources registered yet. Add a repository above to start mirroring.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {sources.map((entry) => {
            const { source, delta } = entry;
            const isBusy = syncingAll || busySourceIds.has(source.id);
            const hasWatchedChanges = delta?.hasChanges === true;
            const isExpanded = expandedDiffId === source.id;

            return (
              <div key={source.id} className="rounded-lg border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{source.name}</span>
                      <Badge variant="outline" size="sm">
                        {source.id}
                      </Badge>
                      {delta?.error ? (
                        <Badge variant="error" size="sm">
                          Sync error
                        </Badge>
                      ) : hasWatchedChanges ? (
                        <Badge variant="warning" size="sm">
                          {delta.changedFiles.length} watched changes
                        </Badge>
                      ) : entry.pinnedSha ? (
                        <Badge variant="success" size="sm">
                          Up to date
                        </Badge>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          Unpinned
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                      {source.url}
                      {source.ref ? ` (${source.ref})` : ""}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <GitBranchIcon className="size-3" />
                        HEAD: {entry.headSha ? entry.headSha.slice(0, 10) : "not synced"}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <PinIcon className="size-3" />
                        Pinned: {entry.pinnedSha ? entry.pinnedSha.slice(0, 10) : "none"}
                      </span>
                      <span>
                        Watch:{" "}
                        {source.watchedPaths.length > 0 ? source.watchedPaths.join(", ") : "(all)"}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => {
                        void handleSyncOne(source.id);
                      }}
                    >
                      <RefreshCwIcon className="size-3.5" />
                      Sync
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy || !entry.headSha || entry.headSha === entry.pinnedSha}
                      onClick={() => {
                        void handlePinOne(source.id);
                      }}
                    >
                      <PinIcon className="size-3.5" />
                      Pin
                    </Button>
                    {hasWatchedChanges ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setExpandedDiffId(isExpanded ? null : source.id)}
                      >
                        {isExpanded ? "Hide Diff" : "View Diff"}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      aria-label={`Edit ${source.name}`}
                      onClick={() => startEditSource(source)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      aria-label={`Remove ${source.name}`}
                      onClick={() => {
                        void handleDeleteOne(source.id);
                      }}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>

                {delta?.error ? (
                  <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive-foreground">
                    Sync error: {delta.error}
                  </div>
                ) : null}

                {isExpanded && delta && delta.hasChanges ? (
                  <div className="mt-3 flex flex-col gap-2 border-t pt-3">
                    <div className="flex flex-wrap gap-1.5">
                      {delta.changedFiles.map((file) => (
                        <Badge key={`${file.status}:${file.path}`} variant="outline" size="sm">
                          {file.status} {file.path}
                        </Badge>
                      ))}
                    </div>
                    <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
                      {delta.diff || "(No textual diff available)"}
                    </pre>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
