/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BotIcon,
  CopyIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { primaryServerProvidersAtom, providersIgnoringCheckedAtAtom } from "../../state/server";
import type { SkillSetEntry } from "../skills/types";
import { deletePersonalAgent, savePersonalAgent } from "./api";
import {
  PERSONAL_AGENT_PROVIDER_CHOICES,
  findMatchingServerProvider,
  formatProviderLabel,
  formatRuntimeModeLabel,
  formatWorkspaceModeLabel,
} from "./providerMapping";
import type {
  AgentValidationIssue,
  PersonalAgent,
  PersonalAgentRuntimeMode,
  PersonalAgentWorkspaceMode,
} from "./types";

const KEEP_CURRENT_VALUE = "__keep__";

interface AgentFormState {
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

const EMPTY_FORM: AgentFormState = {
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

function agentToForm(agent: PersonalAgent): AgentFormState {
  return {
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
  };
}

function nextDuplicateSlug(baseId: string, existingIds: ReadonlySet<string>): string {
  const first = `${baseId}-copy`;
  if (!existingIds.has(first)) return first;
  for (let index = 2; index < 1000; index++) {
    const candidate = `${baseId}-copy-${index}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${baseId}-copy-${Date.now()}`;
}

interface AgentsPanelProps {
  readonly environmentId: EnvironmentId | null;
  readonly agentsDir: string;
  readonly agents: ReadonlyArray<PersonalAgent>;
  readonly issues: ReadonlyArray<AgentValidationIssue>;
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly onRefresh: () => Promise<void>;
  readonly onError: (message: string | null) => void;
  readonly onOpenMaintainer: () => void;
  readonly openingMaintainer: boolean;
}

export function AgentsPanel({
  environmentId,
  agentsDir,
  agents,
  issues,
  skillSets,
  onRefresh,
  onError,
  onOpenMaintainer,
  openingMaintainer,
}: AgentsPanelProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<AgentFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyAgentIds, setBusyAgentIds] = useState<ReadonlySet<string>>(() => new Set());

  const availableProviders = useAtomValue(
    environmentId !== null
      ? providersIgnoringCheckedAtAtom(environmentId)
      : primaryServerProvidersAtom,
  );

  const extraProviderChoices = availableProviders
    .filter(
      (provider) =>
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
    }));

  const providerChoices = [...PERSONAL_AGENT_PROVIDER_CHOICES, ...extraProviderChoices];
  if (form.provider && !providerChoices.some((choice) => choice.value === form.provider)) {
    providerChoices.push({
      value: form.provider,
      label: form.provider,
      driver: form.provider,
    });
  }

  const matchedProvider =
    form.provider !== null ? findMatchingServerProvider(availableProviders, form.provider) : null;
  const suggestedModels = (matchedProvider?.models ?? []).slice(0, 8);

  const availableSkillSetNames = new Set(skillSets.map((set) => set.name));
  const missingSelectedSkillSets = form.skillSets.filter(
    (name) => !availableSkillSetNames.has(name),
  );

  const openCreateDialog = () => {
    setForm(EMPTY_FORM);
    onError(null);
    setEditorOpen(true);
  };

  const openEditDialog = (agent: PersonalAgent) => {
    setForm(agentToForm(agent));
    onError(null);
    setEditorOpen(true);
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setForm(EMPTY_FORM);
  };

  const toggleSkillSet = (setName: string) => {
    setForm((current) => ({
      ...current,
      skillSets: current.skillSets.includes(setName)
        ? current.skillSets.filter((item) => item !== setName)
        : [...current.skillSets, setName],
    }));
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    onError(null);
    try {
      await savePersonalAgent(
        {
          ...(form.editingId !== null
            ? { id: form.editingId, mode: "upsert" as const }
            : form.idInput.trim().length > 0
              ? { id: form.idInput.trim(), mode: "create" as const }
              : { mode: "create" as const }),
          name: form.name.trim(),
          description: form.description.trim(),
          skillSets: form.skillSets,
          runtimeMode: form.runtimeMode,
          workspaceMode: form.workspaceMode,
          provider: form.provider,
          model: form.model.trim() || null,
          roleInstructions: form.roleInstructions.trim(),
        },
        environmentId,
      );
      closeEditor();
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSaving(false);
  };

  const handleDuplicate = async (agent: PersonalAgent) => {
    setBusyAgentIds((current) => new Set([...current, agent.id]));
    onError(null);
    try {
      const existingIds = new Set(agents.map((entry) => entry.id));
      const copyId = nextDuplicateSlug(agent.id, existingIds);
      const saved = await savePersonalAgent(
        {
          id: copyId,
          mode: "create",
          name: `${agent.name} (Copy)`,
          description: agent.description,
          skillSets: agent.skillSets,
          runtimeMode: agent.runtimeMode,
          workspaceMode: agent.workspaceMode,
          provider: agent.provider,
          model: agent.model,
          roleInstructions: agent.roleInstructions,
        },
        environmentId,
      );
      await onRefresh();
      openEditDialog(saved.agent);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setBusyAgentIds((current) => {
      const next = new Set(current);
      next.delete(agent.id);
      return next;
    });
  };

  const handleDelete = async (agent: PersonalAgent) => {
    setBusyAgentIds((current) => new Set([...current, agent.id]));
    setConfirmDeleteId(null);
    onError(null);
    try {
      await deletePersonalAgent(agent.id, environmentId);
      if (form.editingId === agent.id) {
        closeEditor();
      }
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setBusyAgentIds((current) => {
      const next = new Set(current);
      next.delete(agent.id);
      return next;
    });
  };

  const selectedProviderLabel =
    form.provider !== null
      ? (providerChoices.find((choice) => choice.value === form.provider)?.label ??
        formatProviderLabel(form.provider))
      : formatProviderLabel(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-sm font-semibold">Personal Agents</h2>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{agentsDir}/</p>
        </div>
        <Button size="sm" onClick={openCreateDialog}>
          <PlusIcon className="size-3.5" />
          New Agent
        </Button>
      </div>

      {issues.length > 0 ? (
        <div className="rounded-xl border border-warning/40 bg-warning/5 p-3">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-warning-foreground">
            <ShieldAlertIcon className="size-4" />
            Agent Validation Warnings ({issues.length})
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

      {agents.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            No Personal Agents yet. Create one manually or ask the{" "}
            <span className="font-medium text-foreground">unify</span> Maintainer to author agents
            in <span className="font-mono">{agentsDir}/</span>.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" onClick={openCreateDialog}>
              <PlusIcon className="size-3.5" />
              New Agent
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={openingMaintainer}
              onClick={onOpenMaintainer}
            >
              <MessageSquarePlusIcon className="size-3.5" />
              Ask unify Maintainer
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {agents.map((agent) => {
            const isBusy = busyAgentIds.has(agent.id);
            return (
              <div
                key={agent.id}
                className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-4"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <BotIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="text-sm font-medium">{agent.name}</span>
                        <Badge variant="outline" size="sm">
                          {agent.id}.md
                        </Badge>
                      </div>
                      {agent.description ? (
                        <p className="mt-1 text-xs text-muted-foreground">{agent.description}</p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={isBusy}
                        aria-label={`Edit agent ${agent.name}`}
                        onClick={() => openEditDialog(agent)}
                      >
                        <PencilIcon className="size-3.5" />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={isBusy}
                        aria-label={`Duplicate agent ${agent.name}`}
                        onClick={() => {
                          void handleDuplicate(agent);
                        }}
                      >
                        <CopyIcon className="size-3.5" />
                      </Button>
                      {confirmDeleteId === agent.id ? (
                        <>
                          <Button
                            size="xs"
                            variant="destructive"
                            disabled={isBusy}
                            onClick={() => {
                              void handleDelete(agent);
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
                          aria-label={`Delete agent ${agent.name}`}
                          onClick={() => setConfirmDeleteId(agent.id)}
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {agent.skillSets.map((setName) => (
                      <Badge key={setName} variant="secondary" size="sm">
                        {setName}
                      </Badge>
                    ))}
                    {agent.runtimeMode ? (
                      <Badge variant="outline" size="sm">
                        {formatRuntimeModeLabel(agent.runtimeMode)}
                      </Badge>
                    ) : null}
                    {agent.workspaceMode ? (
                      <Badge variant="outline" size="sm">
                        {formatWorkspaceModeLabel(agent.workspaceMode)}
                      </Badge>
                    ) : null}
                    {agent.provider ? (
                      <Badge variant="info" size="sm">
                        {formatProviderLabel(agent.provider)}
                        {agent.model ? ` / ${agent.model}` : ""}
                      </Badge>
                    ) : agent.model ? (
                      <Badge variant="info" size="sm">
                        {agent.model}
                      </Badge>
                    ) : null}
                  </div>

                  {agent.roleInstructions ? (
                    <pre className="max-h-24 overflow-auto rounded-lg border bg-muted/25 p-2.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
                      {agent.roleInstructions}
                    </pre>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog
        open={editorOpen}
        onOpenChange={(open) => {
          if (!open) {
            closeEditor();
          }
        }}
      >
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {form.editingId !== null ? `Edit ${form.editingId}.md` : "New Personal Agent"}
            </DialogTitle>
            <DialogDescription>
              Saved as Markdown with YAML frontmatter in {agentsDir}/&lt;id&gt;.md.
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            <div className="flex flex-col gap-3.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Display name</span>
                  <Input
                    placeholder="e.g. Code Reviewer"
                    value={form.name}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, name: event.target.value }))
                    }
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    {form.editingId !== null
                      ? "File ID (fixed while editing)"
                      : "File ID slug (optional)"}
                  </span>
                  <Input
                    placeholder="e.g. code-reviewer"
                    value={form.idInput}
                    disabled={form.editingId !== null}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, idInput: event.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Description (optional)</span>
                <Input
                  placeholder="Short summary shown in the thread Agent picker"
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, description: event.target.value }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Runtime / permissions</span>
                  <Select
                    value={form.runtimeMode ?? KEEP_CURRENT_VALUE}
                    onValueChange={(value) => {
                      const next =
                        value === null || value === KEEP_CURRENT_VALUE
                          ? null
                          : (value as PersonalAgentRuntimeMode);
                      setForm((current) => ({ ...current, runtimeMode: next }));
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>{formatRuntimeModeLabel(form.runtimeMode)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={KEEP_CURRENT_VALUE}>Keep current</SelectItem>
                      <SelectItem value="approval-required">Approval required</SelectItem>
                      <SelectItem value="auto-accept-edits">Auto-accept edits</SelectItem>
                      <SelectItem value="auto">Auto</SelectItem>
                      <SelectItem value="full-access">Full access</SelectItem>
                    </SelectPopup>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Workspace mode</span>
                  <Select
                    value={form.workspaceMode ?? KEEP_CURRENT_VALUE}
                    onValueChange={(value) => {
                      const next =
                        value === null || value === KEEP_CURRENT_VALUE
                          ? null
                          : (value as PersonalAgentWorkspaceMode);
                      setForm((current) => ({ ...current, workspaceMode: next }));
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>{formatWorkspaceModeLabel(form.workspaceMode)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={KEEP_CURRENT_VALUE}>Keep current</SelectItem>
                      <SelectItem value="local">Local</SelectItem>
                      <SelectItem value="worktree">Worktree</SelectItem>
                    </SelectPopup>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Default provider</span>
                  <Select
                    value={form.provider ?? KEEP_CURRENT_VALUE}
                    onValueChange={(value) => {
                      const next = value === null || value === KEEP_CURRENT_VALUE ? null : value;
                      setForm((current) => ({ ...current, provider: next }));
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>{selectedProviderLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={KEEP_CURRENT_VALUE}>Keep current</SelectItem>
                      {providerChoices.map((choice) => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Default model (optional)</span>
                  <Input
                    placeholder="Leave blank to keep default"
                    value={form.model}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, model: event.target.value }))
                    }
                  />
                </div>
              </div>

              {suggestedModels.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Quick models:</span>
                  {suggestedModels.map((model) => (
                    <Button
                      key={model.slug}
                      size="xs"
                      variant={form.model === model.slug ? "default" : "outline"}
                      onClick={() => setForm((current) => ({ ...current, model: model.slug }))}
                    >
                      {model.name || model.slug}
                    </Button>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-muted-foreground">Default Skill Sets</span>
                {skillSets.length === 0 && missingSelectedSkillSets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No curated Skill Sets yet. You can attach Skill Sets later.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {skillSets.map((set) => {
                      const checked = form.skillSets.includes(set.name);
                      return (
                        <label
                          key={set.name}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs hover:bg-muted/40"
                        >
                          <span className="flex items-center gap-2">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={() => toggleSkillSet(set.name)}
                            />
                            <span className="font-medium">{set.name}</span>
                          </span>
                          <span className="text-muted-foreground">
                            {set.skills.length} skills{set.hasRules ? " + rules" : ""}
                          </span>
                        </label>
                      );
                    })}
                    {missingSelectedSkillSets.map((missingName) => (
                      <label
                        key={`missing:${missingName}`}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/5 px-2.5 py-1.5 text-xs"
                      >
                        <span className="flex items-center gap-2">
                          <Checkbox checked onCheckedChange={() => toggleSkillSet(missingName)} />
                          <span className="font-medium">{missingName}</span>
                        </span>
                        <Badge variant="warning" size="sm">
                          Missing
                        </Badge>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  Role instructions (Layer 4 Markdown body)
                </span>
                <Textarea
                  rows={5}
                  placeholder="Focus on correctness, edge cases, and invariants. Do not edit files unless asked."
                  value={form.roleInstructions}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, roleInstructions: event.target.value }))
                  }
                />
              </div>
            </div>
          </DialogPanel>

          <DialogFooter>
            <Button size="sm" variant="ghost" disabled={saving} onClick={closeEditor}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={saving || !form.name.trim()}
              onClick={() => {
                void handleSave();
              }}
            >
              {saving ? "Saving..." : form.editingId !== null ? "Update Agent" : "Save Agent"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
