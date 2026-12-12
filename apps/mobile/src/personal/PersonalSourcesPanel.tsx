/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useState } from "react";
import { View } from "react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Dialog from "../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { deleteSkillSource, pinSkillSource, saveSkillSource, syncSkillSources } from "./api";
import type { LibrarySnapshot, SkillSource, SourceWithStatus } from "./types";

interface SourceFormState {
  readonly editingId: string | null;
  readonly name: string;
  readonly url: string;
  readonly ref: string;
  readonly watchedPathsInput: string;
}

const EMPTY_SOURCE_FORM: SourceFormState = {
  editingId: null,
  name: "",
  url: "",
  ref: "",
  watchedPathsInput: "skills/",
};

function describeSourceStatus(entry: SourceWithStatus): {
  readonly label: string;
  readonly isError: boolean;
} {
  if (entry.delta?.error) {
    return { label: `Sync error: ${entry.delta.error}`, isError: true };
  }
  if (entry.delta?.hasChanges) {
    return {
      label: `${entry.delta.changedFiles.length} watched change(s)`,
      isError: false,
    };
  }
  if (entry.pinnedSha) {
    return { label: "Up to date", isError: false };
  }
  if (entry.headSha) {
    return { label: "Unpinned", isError: false };
  }
  return { label: "Not synced", isError: false };
}

export function PersonalSourcesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly library: LibrarySnapshot | null;
  readonly busy: boolean;
  readonly run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [form, setForm] = useState<SourceFormState | null>(null);

  const openAddForm = () => setForm(EMPTY_SOURCE_FORM);
  const openEditForm = (source: SkillSource) =>
    setForm({
      editingId: source.id,
      name: source.name,
      url: source.url,
      ref: source.ref ?? "",
      watchedPathsInput: source.watchedPaths.join(", "),
    });

  const updateForm = (patch: Partial<SourceFormState>) =>
    setForm((current) => (current ? { ...current, ...patch } : current));

  const saveForm = async () => {
    if (!form || !form.url.trim()) return;
    const watchedPaths = form.watchedPathsInput
      .split(",")
      .map((path) => path.trim())
      .filter((path) => path.length > 0);
    const ok = await props.run(() =>
      saveSkillSource(props.environmentId, {
        ...(form.editingId ? { id: form.editingId } : {}),
        name: form.name.trim() || form.url.trim(),
        url: form.url.trim(),
        ref: form.ref.trim() || null,
        watchedPaths,
      }),
    );
    if (ok) setForm(null);
  };

  const sources = props.library?.sources ?? [];

  return (
    <>
      {form ? (
        <ListSection
          title={form.editingId ? `Edit Source (${form.editingId})` : "Add Skill Source"}
        >
          <View className="gap-3 p-4">
            <AppTextInput
              placeholder="Source name (e.g. mattpocock-skills)"
              value={form.name}
              onChangeText={(name) => updateForm({ name })}
            />
            <AppTextInput
              placeholder="Git URL (https://github.com/owner/repo.git)"
              value={form.url}
              onChangeText={(url) => updateForm({ url })}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <AppTextInput
              placeholder="Branch or ref (optional)"
              value={form.ref}
              onChangeText={(ref) => updateForm({ ref })}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <AppTextInput
              placeholder="Watched paths, comma-separated (e.g. skills/, rules/)"
              value={form.watchedPathsInput}
              onChangeText={(watchedPathsInput) => updateForm({ watchedPathsInput })}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View className="flex-row gap-2">
              <Button
                label={form.editingId ? "Update Source" : "Add Source"}
                tone="primary"
                disabled={props.busy || !form.url.trim()}
                loading={props.busy}
                onPress={() => void saveForm()}
              />
              <Button label="Cancel" disabled={props.busy} onPress={() => setForm(null)} />
            </View>
          </View>
        </ListSection>
      ) : null}
      <ListSection
        title="Upstream Skill Sources"
        trailing={
          <Button
            label="Add"
            icon="plus"
            size="compact"
            disabled={props.busy}
            onPress={openAddForm}
          />
        }
      >
        <View className="p-3">
          <Button
            label="Sync All"
            icon="arrow.clockwise"
            loading={props.busy}
            disabled={props.busy || sources.length === 0}
            onPress={() => void props.run(() => syncSkillSources(props.environmentId))}
          />
        </View>
        {sources.length === 0 ? (
          <Text className="px-4 pb-4 text-sm text-foreground-muted">
            No upstream Skill Sources registered yet. Tap Add to register a Git repository.
          </Text>
        ) : null}
        {sources.map((entry) => {
          const { source, pinnedSha, headSha, delta } = entry;
          const status = describeSourceStatus(entry);
          return (
            <View key={source.id} className="gap-2 border-t border-separator p-4">
              <Text className="font-t3-semibold text-foreground">{source.name}</Text>
              <Text className="text-xs text-foreground-muted">
                {source.url} · {source.ref ?? "default ref"}
              </Text>
              <Text
                className={
                  status.isError ? "text-danger-foreground" : "text-sm text-foreground-muted"
                }
              >
                {status.label} · HEAD {headSha?.slice(0, 12) ?? "none"} · pinned{" "}
                {pinnedSha?.slice(0, 12) ?? "none"}
              </Text>
              <Text className="text-xs text-foreground-muted">
                Watched: {source.watchedPaths.length > 0 ? source.watchedPaths.join(", ") : "(all)"}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  label="Sync"
                  size="compact"
                  loading={props.busy}
                  disabled={props.busy}
                  onPress={() =>
                    void props.run(() => syncSkillSources(props.environmentId, source.id))
                  }
                />
                <Button
                  label="Edit"
                  size="compact"
                  disabled={props.busy}
                  onPress={() => openEditForm(source)}
                />
                <Button
                  label="Pin HEAD"
                  size="compact"
                  disabled={props.busy || !headSha || headSha === pinnedSha}
                  onPress={() =>
                    void props.run(() => pinSkillSource(props.environmentId, source.id))
                  }
                />
                {delta?.hasChanges ? (
                  <Button
                    label={expandedSourceId === source.id ? "Hide diff" : "View diff"}
                    size="compact"
                    onPress={() =>
                      setExpandedSourceId(expandedSourceId === source.id ? null : source.id)
                    }
                  />
                ) : null}
                <Button
                  label="Delete"
                  size="compact"
                  tone="danger"
                  disabled={props.busy}
                  onPress={() =>
                    Dialog.confirm({
                      title: `Delete ${source.name}?`,
                      message: "The source configuration will be removed.",
                      confirmText: "Delete",
                      destructive: true,
                      onConfirm: () => {
                        void props.run(async () => {
                          await deleteSkillSource(props.environmentId, source.id);
                          setForm((current) => (current?.editingId === source.id ? null : current));
                        });
                      },
                    })
                  }
                />
              </View>
              {expandedSourceId === source.id && delta?.hasChanges ? (
                <>
                  {delta.changedFiles.map((file) => (
                    <Text
                      key={`${file.status}:${file.path}`}
                      className="text-xs text-foreground-muted"
                    >
                      {file.status} {file.path}
                    </Text>
                  ))}
                  {delta.diff ? (
                    <Text selectable className="font-mono text-xs text-foreground">
                      {delta.diff}
                    </Text>
                  ) : null}
                </>
              ) : null}
            </View>
          );
        })}
      </ListSection>
    </>
  );
}
