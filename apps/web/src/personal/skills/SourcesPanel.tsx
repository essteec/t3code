/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderOpenIcon,
  GitBranchIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { addSkillSource, deleteSkillSource } from "./api";
import type { SourceWithStatus } from "./types";

interface SourcesPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly skillsDir: string;
  readonly sources: ReadonlyArray<SourceWithStatus>;
  readonly categories: ReadonlyArray<string>;
  readonly onRefresh: () => Promise<void>;
  readonly onError: (message: string | null) => void;
  readonly onOpenMaintainer: () => void;
  readonly openingMaintainer: boolean;
}

function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export function SourcesPanel({
  environmentId,
  skillsDir,
  sources,
  categories,
  onRefresh,
  onError,
  onOpenMaintainer,
  openingMaintainer,
}: SourcesPanelProps) {
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("");
  const [adding, setAdding] = useState(false);
  const [busySourceIds, setBusySourceIds] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const handleAddSource = async () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl || adding) return;
    setAdding(true);
    onError(null);
    try {
      await addSkillSource(
        {
          url: trimmedUrl,
          category: category.trim() || null,
        },
        environmentId,
      );
      setUrl("");
      setCategory("");
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setAdding(false);
  };

  const handleDeleteSource = async (sourceId: string) => {
    setBusySourceIds((current) => new Set([...current, sourceId]));
    setConfirmDeleteId(null);
    onError(null);
    try {
      await deleteSkillSource(sourceId, environmentId);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setBusySourceIds((current) => {
      const next = new Set(current);
      next.delete(sourceId);
      return next;
    });
  };

  const toggleCategory = (catName: string) => {
    setCollapsedCategories((current) => {
      const next = new Set(current);
      if (next.has(catName)) {
        next.delete(catName);
      } else {
        next.add(catName);
      }
      return next;
    });
  };

  const rootSources = sources.filter((entry) => entry.source.category === null);
  const groupedByCategory = new Map<string, Array<SourceWithStatus>>();
  for (const entry of sources) {
    const cat = entry.source.category;
    if (!cat) continue;
    const bucket = groupedByCategory.get(cat);
    if (bucket) {
      bucket.push(entry);
    } else {
      groupedByCategory.set(cat, [entry]);
    }
  }
  const sortedCategoryNames = [...groupedByCategory.keys()].toSorted((a, b) => a.localeCompare(b));

  const renderRepoRow = (entry: SourceWithStatus, indented: boolean) => {
    const { source, headSha } = entry;
    const isBusy = busySourceIds.has(source.id);
    const isConfirming = confirmDeleteId === source.id;

    return (
      <div
        key={source.id}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35 ${
          indented ? "pl-9" : ""
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-medium">{source.name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                ./{source.relativePath}
              </span>
              {headSha ? (
                <Badge variant="outline" size="sm">
                  {headSha.slice(0, 7)}
                </Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isExternalHttpUrl(source.url) ? (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${source.name}`}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ExternalLinkIcon className="size-3.5" />
            </a>
          ) : null}

          {isConfirming ? (
            <>
              <Button
                size="xs"
                variant="destructive"
                disabled={isBusy}
                onClick={() => {
                  void handleDeleteSource(source.id);
                }}
              >
                Delete
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={isBusy}
                onClick={() => setConfirmDeleteId(null)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              disabled={isBusy}
              aria-label={`Delete ${source.name}`}
              onClick={() => setConfirmDeleteId(source.id)}
            >
              <Trash2Icon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-xl border bg-card p-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <Input
              placeholder="Repository URL or owner/repo (e.g. https://github.com/anthropics/skills)"
              value={url}
              disabled={adding}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleAddSource();
                }
              }}
            />
          </div>
          <div className="w-full sm:w-48">
            <Input
              list="unify-source-categories"
              placeholder="Category folder (optional)"
              value={category}
              disabled={adding}
              onChange={(event) => setCategory(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleAddSource();
                }
              }}
            />
            <datalist id="unify-source-categories">
              {categories.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
          </div>
          <Button
            size="sm"
            disabled={adding || !url.trim()}
            onClick={() => {
              void handleAddSource();
            }}
          >
            <PlusIcon className="size-3.5" />
            {adding ? "Cloning..." : "Add"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Clones into{" "}
          <span className="font-mono">
            {category.trim() ? `./${category.trim().toLowerCase()}/<repo>` : "./<repo>"}
          </span>{" "}
          inside <span className="font-mono">{skillsDir}/raw</span>. Or ask the{" "}
          <span className="font-medium text-foreground">unify</span> Maintainer to add, organize,
          and sync repos for you.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <span className="font-mono text-xs text-muted-foreground">{skillsDir}/raw/</span>
          <span className="text-xs text-muted-foreground">
            {sources.length} {sources.length === 1 ? "repository" : "repositories"}
          </span>
        </div>

        {sources.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              No upstream repositories yet. Paste a GitHub URL above or ask the{" "}
              <span className="font-medium text-foreground">unify</span> Maintainer to set up your
              sources.
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={openingMaintainer}
              onClick={onOpenMaintainer}
            >
              <MessageSquarePlusIcon className="size-3.5" />
              Open unify Maintainer
            </Button>
          </div>
        ) : (
          <div className="divide-y overflow-hidden rounded-xl border bg-card">
            {sortedCategoryNames.map((catName) => {
              const items = groupedByCategory.get(catName) ?? [];
              const collapsed = collapsedCategories.has(catName);
              return (
                <div key={catName} className="divide-y divide-border/60">
                  <button
                    type="button"
                    onClick={() => toggleCategory(catName)}
                    className="flex w-full items-center justify-between gap-2 bg-muted/20 px-3.5 py-2 text-left transition-colors hover:bg-muted/40"
                  >
                    <span className="flex items-center gap-2 text-xs font-medium">
                      {collapsed ? (
                        <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                      )}
                      {collapsed ? (
                        <FolderIcon className="size-3.5 text-muted-foreground" />
                      ) : (
                        <FolderOpenIcon className="size-3.5 text-muted-foreground" />
                      )}
                      <span className="font-mono">{catName}/</span>
                    </span>
                    <Badge variant="secondary" size="sm">
                      {items.length}
                    </Badge>
                  </button>
                  {!collapsed ? items.map((entry) => renderRepoRow(entry, true)) : null}
                </div>
              );
            })}

            {rootSources.map((entry) => renderRepoRow(entry, false))}
          </div>
        )}
      </section>
    </div>
  );
}
