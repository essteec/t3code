/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CheckIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { saveGlobalPrompt } from "./api";

interface GlobalPromptPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly filePath: string;
  readonly savedContent: string;
  readonly onSaved: (content: string, filePath: string) => void;
  readonly onError: (message: string | null) => void;
}

export function GlobalPromptPanel({
  environmentId,
  filePath,
  savedContent,
  onSaved,
  onError,
}: GlobalPromptPanelProps) {
  const [draft, setDraft] = useState(savedContent);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const isDirty = draft !== savedContent;

  const handleSave = async () => {
    setSaving(true);
    onError(null);
    setJustSaved(false);
    try {
      const saved = await saveGlobalPrompt(draft, environmentId);
      setDraft(saved.content);
      onSaved(saved.content, saved.filePath);
      setJustSaved(true);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSaving(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Global Prompt (Layer 1)</h2>
            {isDirty ? (
              <Badge variant="warning" size="sm">
                Unsaved
              </Badge>
            ) : justSaved ? (
              <Badge variant="success" size="sm">
                Saved
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Injected into every ST Code session. Put machine-wide context here (OS environment,
            installed CLI tools like <span className="font-mono">rg</span>,{" "}
            <span className="font-mono">fd</span>, <span className="font-mono">jq</span>,{" "}
            <span className="font-mono">yq</span>, or universal habits).
          </p>
        </div>
        <span className="font-mono text-xs text-muted-foreground">{filePath}</span>
      </div>

      <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <Textarea
          rows={14}
          placeholder={`## System & Tooling\n- Environment: Arch Linux\n- CLI utilities available: rg, fd, jq, yq, gh, ast-grep, bat, uv\n- Always prefer rg and fd for searching and file inspection.`}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setJustSaved(false);
          }}
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {draft.trim().length > 0 ? `${draft.length} characters` : "Empty (not injected)"}
          </span>
          <div className="flex items-center gap-2">
            {isDirty ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraft(savedContent);
                  setJustSaved(false);
                }}
              >
                <RotateCcwIcon className="size-3.5" />
                Revert
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={saving || !isDirty}
              onClick={() => {
                void handleSave();
              }}
            >
              <CheckIcon className="size-3.5" />
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
