/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useState } from "react";
import { View } from "react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Dialog from "../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ListSection } from "../components/ui/ListSection";
import { commitCuratedDiff, revertCuratedDiff, runSkillMaintainer } from "./api";
import type { CuratedGitStatus, MaintainerConfig, PersonalMaintainerCli } from "./types";

export function PersonalMaintainerPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly config: MaintainerConfig | null;
  readonly git: CuratedGitStatus | null;
  readonly cli: PersonalMaintainerCli;
  readonly setCli: (cli: PersonalMaintainerCli) => void;
  readonly busy: boolean;
  readonly run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState("");
  const [commitMessage, setCommitMessage] = useState("");
  const [output, setOutput] = useState("");
  const [showInstructions, setShowInstructions] = useState(false);

  const selectedDescriptor = props.config?.clis.find((item) => item.id === props.cli) ?? null;

  const handleRun = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    let succeeded = false;
    const ok = await props.run(async () => {
      const result = await runSkillMaintainer(props.environmentId, {
        cli: props.cli,
        prompt: trimmed,
        model: model.trim() || null,
      });
      const header = `[${result.cli}] exit ${result.exitCode} (${result.durationMs}ms)`;
      const body = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
      setOutput(body ? `${header}\n${body}` : header);
      succeeded = result.exitCode === 0;
    });
    if (ok && succeeded) setPrompt("");
  };

  const handleCommit = async () => {
    const trimmed = commitMessage.trim();
    if (!trimmed) return;
    const ok = await props.run(() => commitCuratedDiff(props.environmentId, trimmed));
    if (ok) setCommitMessage("");
  };

  return (
    <>
      <ListSection
        title="Locked Skill Maintainer"
        footer={props.config?.skillsDir}
        trailing={
          props.config ? (
            <Button
              label={showInstructions ? "Hide instructions" : "View instructions"}
              size="compact"
              onPress={() => setShowInstructions((open) => !open)}
            />
          ) : null
        }
      >
        {props.config ? (
          <View className="gap-3 p-4">
            <Text className="text-sm text-foreground-muted">
              Scope and instructions are locked by the server.
            </Text>
            {showInstructions ? (
              <Text
                selectable
                className="rounded-xl bg-screen p-3 font-mono text-xs text-foreground"
              >
                {props.config.instructions}
              </Text>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {props.config.clis.map((item) => (
                <Button
                  key={item.id}
                  label={`${item.label}${item.sandboxed ? "" : " · not sandboxed"}`}
                  size="compact"
                  disabled={props.busy}
                  tone={props.cli === item.id ? "primary" : "secondary"}
                  onPress={() => props.setCli(item.id)}
                />
              ))}
            </View>
            {selectedDescriptor && !selectedDescriptor.sandboxed ? (
              <Text className="text-sm text-danger-foreground">
                {selectedDescriptor.label} runs without a filesystem sandbox. Review all diffs
                before committing.
              </Text>
            ) : null}
            <AppTextInput
              placeholder={
                selectedDescriptor
                  ? `Optional model override (e.g. ${selectedDescriptor.defaultModelHint})`
                  : "Optional model override"
              }
              value={model}
              onChangeText={setModel}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <AppTextInput
              placeholder="Prompt for the Skill Maintainer"
              value={prompt}
              onChangeText={setPrompt}
              multiline
              textAlignVertical="top"
              className="min-h-28"
            />
            <Button
              label="Run Maintainer"
              icon="play.fill"
              loading={props.busy}
              disabled={props.busy || !prompt.trim()}
              onPress={() => void handleRun()}
            />
          </View>
        ) : null}
      </ListSection>
      {output ? (
        <Text
          selectable
          className="rounded-xl bg-grouped-card p-4 font-mono text-xs text-foreground"
        >
          {output}
        </Text>
      ) : null}
      <ListSection
        title="Curated collections diff"
        footer={
          props.git
            ? `${props.git.branch} · ${props.git.dirty ? "uncommitted changes" : "clean"}`
            : undefined
        }
      >
        <View className="gap-3 p-4">
          <Text selectable className="font-mono text-xs text-foreground">
            {props.git?.diff || "No curated changes."}
          </Text>
          {props.git?.files.map((file) => (
            <Text key={`${file.status}:${file.path}`} className="text-xs text-foreground-muted">
              {file.status} {file.path}
            </Text>
          ))}
          <AppTextInput
            placeholder="Commit message"
            value={commitMessage}
            onChangeText={setCommitMessage}
          />
          <View className="flex-row flex-wrap gap-2">
            <Button
              label="Commit"
              icon="checkmark"
              loading={props.busy}
              disabled={props.busy || !commitMessage.trim() || !props.git?.dirty}
              onPress={() => void handleCommit()}
            />
            <Button
              label="Revert"
              icon="arrow.uturn.backward"
              tone="danger"
              disabled={props.busy || !props.git?.dirty}
              onPress={() =>
                Dialog.confirm({
                  title: "Revert curated changes?",
                  message: "Uncommitted changes under collections/ will be discarded.",
                  confirmText: "Revert",
                  destructive: true,
                  onConfirm: () => void props.run(() => revertCuratedDiff(props.environmentId)),
                })
              }
            />
          </View>
        </View>
      </ListSection>
    </>
  );
}
