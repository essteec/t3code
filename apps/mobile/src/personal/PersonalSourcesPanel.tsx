/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useState } from "react";
import { View } from "react-native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Dialog from "../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { addSkillSource, deleteSkillSource } from "./api";
import type { LibrarySnapshot, SourceWithStatus } from "./types";

export function PersonalSourcesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly library: LibrarySnapshot | null;
  readonly busy: boolean;
  readonly run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("");

  const handleAdd = async () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return;
    const ok = await props.run(() =>
      addSkillSource(props.environmentId, {
        url: trimmedUrl,
        category: category.trim() || null,
      }),
    );
    if (ok) {
      setUrl("");
      setCategory("");
    }
  };

  const sources = props.library?.sources ?? [];
  const rootSources = sources.filter((entry) => entry.source.category === null);
  const grouped = new Map<string, Array<SourceWithStatus>>();
  for (const entry of sources) {
    if (!entry.source.category) continue;
    const bucket = grouped.get(entry.source.category);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(entry.source.category, [entry]);
    }
  }
  const sortedCategories = [...grouped.keys()].sort((a, b) => a.localeCompare(b));

  const renderSourceRow = (entry: SourceWithStatus, indented: boolean) => {
    const { source, headSha } = entry;
    return (
      <View
        key={source.id}
        className={`gap-2 border-t border-separator py-3.5 pr-4 ${indented ? "pl-8" : "pl-4"}`}
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1 gap-0.5">
            <Text className="font-t3-semibold text-foreground">{source.name}</Text>
            <Text className="font-mono text-xs text-foreground-muted">
              ./{source.relativePath}
              {headSha ? ` · ${headSha.slice(0, 7)}` : ""}
            </Text>
          </View>
          <Button
            label="Delete"
            size="compact"
            tone="danger"
            disabled={props.busy}
            onPress={() =>
              Dialog.confirm({
                title: `Delete ${source.name}?`,
                message: `Removes ./${source.relativePath} from skills/raw/.`,
                confirmText: "Delete",
                destructive: true,
                onConfirm: () => {
                  void props.run(() => deleteSkillSource(props.environmentId, source.id));
                },
              })
            }
          />
        </View>
      </View>
    );
  };

  return (
    <>
      <ListSection title="Add Repository">
        <View className="gap-3 p-4">
          <AppTextInput
            placeholder="Repository URL or owner/repo"
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <AppTextInput
            placeholder="Category folder (optional)"
            value={category}
            onChangeText={setCategory}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button
            label="Add"
            icon="plus"
            tone="primary"
            disabled={props.busy || !url.trim()}
            loading={props.busy}
            onPress={() => void handleAdd()}
          />
        </View>
      </ListSection>

      <ListSection
        title="Upstream Repositories"
        footer={
          props.library?.skillsDir
            ? `${props.library.skillsDir}/raw/ · Use the unify project in your Projects list to sync or organize repos.`
            : undefined
        }
      >
        {sources.length === 0 ? (
          <Text className="p-4 text-sm text-foreground-muted">
            No upstream repositories yet. Add a repository URL above or ask the unify Maintainer.
          </Text>
        ) : null}

        {sortedCategories.map((cat) => (
          <View key={cat}>
            <View className="border-t border-separator bg-surface-raised px-4 py-2">
              <Text className="font-mono text-xs font-t3-semibold text-foreground-muted">
                {cat}/
              </Text>
            </View>
            {(grouped.get(cat) ?? []).map((entry) => renderSourceRow(entry, true))}
          </View>
        ))}

        {rootSources.length > 0 && sortedCategories.length > 0 ? (
          <View className="border-t border-separator bg-surface-raised px-4 py-2">
            <Text className="font-mono text-xs font-t3-semibold text-foreground-muted">./</Text>
          </View>
        ) : null}

        {rootSources.map((entry) => renderSourceRow(entry, false))}
      </ListSection>
    </>
  );
}
