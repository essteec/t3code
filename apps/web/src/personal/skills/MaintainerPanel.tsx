/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts";
import { AlertTriangleIcon, CheckIcon, LockIcon, PlayIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { commitCuratedDiff, revertCuratedDiff, runSkillMaintainer } from "./api";
import type {
  CuratedGitStatus,
  MaintainerConfig,
  MaintainerRunResult,
  PersonalMaintainerCli,
} from "./types";

interface MaintainerPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly config: MaintainerConfig | null;
  readonly gitStatus: CuratedGitStatus | null;
  readonly onRefresh: () => Promise<void>;
  readonly onError: (message: string) => void;
}

interface MaintainerHistoryEntry {
  readonly id: string;
  readonly prompt: string;
  readonly result: MaintainerRunResult;
}

export function MaintainerPanel({
  environmentId,
  config,
  gitStatus,
  onRefresh,
  onError,
}: MaintainerPanelProps) {
  const [selectedCli, setSelectedCli] = useState<PersonalMaintainerCli>("claude-code");
  const [model, setModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [history, setHistory] = useState<ReadonlyArray<MaintainerHistoryEntry>>([]);
  const [commitMessage, setCommitMessage] = useState("");
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [gitBusy, setGitBusy] = useState(false);

  const selectedDescriptor = config?.clis.find((cli) => cli.id === selectedCli) ?? null;

  const handleRun = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setRunning(true);
    try {
      const result = await runSkillMaintainer(
        {
          cli: selectedCli,
          model: model.trim() || null,
          prompt: trimmed,
        },
        environmentId,
      );
      setHistory((prev) => [{ id: `${Date.now()}`, prompt: trimmed, result }, ...prev]);
      setPrompt("");
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setRunning(false);
  };

  const handleCommit = async () => {
    const message = commitMessage.trim();
    if (!message) return;
    setGitBusy(true);
    try {
      await commitCuratedDiff(message, environmentId);
      setCommitMessage("");
      setConfirmRevert(false);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setGitBusy(false);
  };

  const handleRevert = async () => {
    setGitBusy(true);
    try {
      await revertCuratedDiff(environmentId);
      setConfirmRevert(false);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setGitBusy(false);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <LockIcon className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Locked Skill Maintainer</h2>
            <Badge variant="outline" size="sm">
              Scope locked
            </Badge>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setShowInstructions((open) => !open)}>
            {showInstructions ? "Hide Locked Instructions" : "View Locked Instructions"}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Strictly scoped to{" "}
          <span className="font-mono">{config?.skillsDir ?? "~/.unify/skills"}</span>. Only CLI and
          model can be selected; system instructions and provenance discipline are enforced
          server-side.
        </p>

        {showInstructions && config ? (
          <pre className="max-h-52 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
            {config.instructions}
          </pre>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          {(config?.clis ?? []).map((descriptor) => {
            const active = descriptor.id === selectedCli;
            return (
              <Button
                key={descriptor.id}
                size="sm"
                variant={active ? "default" : "outline"}
                onClick={() => setSelectedCli(descriptor.id)}
              >
                {descriptor.label}
                {!descriptor.sandboxed ? (
                  <Badge variant="warning" size="sm">
                    not sandboxed
                  </Badge>
                ) : null}
              </Button>
            );
          })}
        </div>

        {selectedDescriptor && !selectedDescriptor.sandboxed ? (
          <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning-foreground">
            <AlertTriangleIcon className="size-4 shrink-0" />
            <span>
              {selectedDescriptor.label} runs without a filesystem sandbox. Review all diffs before
              committing.
            </span>
          </div>
        ) : null}

        <Input
          placeholder={
            selectedDescriptor
              ? `Model override (optional, e.g. ${selectedDescriptor.defaultModelHint})`
              : "Model override (optional)"
          }
          value={model}
          onChange={(event) => setModel(event.target.value)}
        />

        <Textarea
          placeholder="Describe what to curate (e.g. Copy raw/repo/skills/tdd into collections/core as Tracked and update SOURCES.md)"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />

        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={running || !prompt.trim()}
            onClick={() => {
              void handleRun();
            }}
          >
            <PlayIcon className="size-3.5" />
            {running ? "Running Maintainer..." : "Run Maintainer"}
          </Button>
        </div>

        {history.length > 0 ? (
          <div className="flex flex-col gap-3 border-t pt-3">
            {history.map((entry) => (
              <div key={entry.id} className="rounded-md border bg-muted/20 p-3 text-xs">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{entry.prompt}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" size="sm">
                      {entry.result.cli}
                    </Badge>
                    <Badge variant={entry.result.exitCode === 0 ? "success" : "error"} size="sm">
                      exit {entry.result.exitCode}
                    </Badge>
                  </div>
                </div>
                {entry.result.stdout ? (
                  <pre className="max-h-56 overflow-auto rounded bg-background p-2 font-mono text-xs whitespace-pre-wrap">
                    {entry.result.stdout}
                  </pre>
                ) : null}
                {entry.result.stderr ? (
                  <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-destructive/5 p-2 font-mono text-xs text-destructive-foreground whitespace-pre-wrap">
                    {entry.result.stderr}
                  </pre>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Curated Changes (Git Review)</h2>
            <p className="text-xs text-muted-foreground">
              Review all edits inside collections/ before committing or reverting.
            </p>
          </div>
          <Badge variant={gitStatus?.dirty ? "warning" : "success"} size="sm">
            {gitStatus?.dirty ? `${gitStatus.files.length} changed` : "Clean"}
          </Badge>
        </div>

        {gitStatus?.dirty ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {gitStatus.files.map((file) => (
                <Badge key={`${file.status}:${file.path}`} variant="outline" size="sm">
                  {file.status} {file.path}
                </Badge>
              ))}
            </div>

            <pre className="max-h-96 flex-1 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
              {gitStatus.diff || "(No textual diff available)"}
            </pre>

            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <div className="min-w-48 flex-1">
                <Input
                  placeholder="Commit message (e.g. feat: curate core/tdd skill)"
                  value={commitMessage}
                  onChange={(event) => setCommitMessage(event.target.value)}
                />
              </div>
              <Button
                size="sm"
                disabled={gitBusy || !commitMessage.trim()}
                onClick={() => {
                  void handleCommit();
                }}
              >
                <CheckIcon className="size-3.5" />
                Commit
              </Button>
              {confirmRevert ? (
                <>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={gitBusy}
                    onClick={() => {
                      void handleRevert();
                    }}
                  >
                    <RotateCcwIcon className="size-3.5" />
                    Confirm Revert
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={gitBusy}
                    onClick={() => setConfirmRevert(false)}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={gitBusy}
                  onClick={() => setConfirmRevert(true)}
                >
                  <RotateCcwIcon className="size-3.5" />
                  Revert
                </Button>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center rounded-md border border-dashed p-8 text-center text-xs text-muted-foreground">
            Working tree is clean. Run the Skill Maintainer or edit collections/ to preview diffs
            here.
          </div>
        )}
      </div>
    </div>
  );
}
