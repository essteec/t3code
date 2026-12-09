/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { BookMarkedIcon, EyeIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import {
  fetchSkillProfiles,
  fetchSkillsLibrary,
  fetchThreadSkills,
  updateThreadSkillsSelection,
} from "./api";
import type {
  AgentProfile,
  EffectiveOverlaySnapshot,
  SkillSetEntry,
  ThreadSkillSelection,
} from "./types";

interface ThreadSkillsControlProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export function ThreadSkillsControl({ environmentId, threadId }: ThreadSkillsControlProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [skillSets, setSkillSets] = useState<ReadonlyArray<SkillSetEntry>>([]);
  const [profiles, setProfiles] = useState<ReadonlyArray<AgentProfile>>([]);
  const [selection, setSelection] = useState<ThreadSkillSelection>({
    threadId,
    profileId: null,
    skillSets: [],
    updatedAt: "",
  });
  const [overlays, setOverlays] = useState<ReadonlyArray<EffectiveOverlaySnapshot>>([]);
  const [selectedOverlayIndex, setSelectedOverlayIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadThreadState = async () => {
    try {
      const [threadData, libData, profData] = await Promise.all([
        fetchThreadSkills(threadId, environmentId),
        fetchSkillsLibrary(environmentId),
        fetchSkillProfiles(environmentId),
      ]);
      setSelection(threadData.selection);
      setOverlays(threadData.overlays);
      setSkillSets(libData.skillSets);
      setProfiles(profData.profiles);
      setErrorText(null);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : String(error));
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches thread skill selection and overlay snapshots when active thread changes
  useEffect(() => {
    let cancelled = false;
    void fetchThreadSkills(threadId, environmentId)
      .then((data) => {
        if (cancelled) return;
        setSelection(data.selection);
        setOverlays(data.overlays);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [environmentId, threadId]);

  const persistSelection = async (next: {
    readonly profileId: string | null;
    readonly skillSets: ReadonlyArray<string>;
  }) => {
    setSaving(true);
    try {
      const updated = await updateThreadSkillsSelection(threadId, next, environmentId);
      setSelection(updated.selection);
      setErrorText(null);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : String(error));
    }
    setSaving(false);
  };

  const toggleSkillSet = (setName: string) => {
    const exists = selection.skillSets.includes(setName);
    const nextSets = exists
      ? selection.skillSets.filter((name) => name !== setName)
      : [...selection.skillSets, setName];
    void persistSelection({ profileId: selection.profileId, skillSets: nextSets });
  };

  const selectProfile = (profileId: string | null) => {
    void persistSelection({ profileId, skillSets: selection.skillSets });
  };

  const activeCount = selection.skillSets.length + (selection.profileId ? 1 : 0);
  const activeOverlay = overlays[selectedOverlayIndex] ?? overlays[0] ?? null;

  return (
    <>
      <Popover
        open={popoverOpen}
        onOpenChange={(nextOpen) => {
          setPopoverOpen(nextOpen);
          if (nextOpen) {
            void loadThreadState();
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              size="xs"
              variant={activeCount > 0 ? "secondary" : "ghost"}
              aria-label="Configure thread Skill Sets and inspect effective overlay"
            />
          }
        >
          <BookMarkedIcon className="size-3.5" />
          <span>Skills</span>
          {activeCount > 0 ? (
            <Badge variant="outline" size="sm">
              {activeCount}
            </Badge>
          ) : null}
        </PopoverTrigger>

        <PopoverPopup align="end" className="w-80">
          <div className="flex flex-col gap-3 p-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Thread Skill Sets</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setPopoverOpen(false);
                  setInspectorOpen(true);
                  void loadThreadState();
                }}
              >
                <EyeIcon className="size-3" />
                Inspect Overlay ({overlays.length})
              </Button>
            </div>

            {errorText ? (
              <div className="rounded border border-destructive/40 bg-destructive/5 p-2 text-destructive-foreground">
                {errorText}
              </div>
            ) : null}

            {profiles.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">Agent Profile</span>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="xs"
                    variant={selection.profileId === null ? "default" : "outline"}
                    disabled={saving}
                    onClick={() => selectProfile(null)}
                  >
                    None
                  </Button>
                  {profiles.map((profile) => (
                    <Button
                      key={profile.id}
                      size="xs"
                      variant={selection.profileId === profile.id ? "default" : "outline"}
                      disabled={saving}
                      onClick={() => selectProfile(profile.id)}
                    >
                      {profile.name}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground">Attached Skill Sets (next session)</span>
              {skillSets.length === 0 ? (
                <p className="text-muted-foreground">
                  No Skill Sets found. Curate sets on the /skills page.
                </p>
              ) : (
                <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                  {skillSets.map((set) => {
                    const checked = selection.skillSets.includes(set.name);
                    return (
                      <label
                        key={set.name}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 hover:bg-muted/40"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={saving}
                            onChange={() => toggleSkillSet(set.name)}
                          />
                          <span className="font-medium">{set.name}</span>
                        </span>
                        <span className="text-muted-foreground">{set.skills.length} skills</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </PopoverPopup>
      </Popover>

      <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
        <DialogPopup className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Effective Instructions &amp; Skills</DialogTitle>
            <DialogDescription>
              Read-only snapshot of the exact ephemeral overlay delivered to agent sessions in this
              thread.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 text-xs">
              {overlays.length === 0 ? (
                <div className="rounded-md border border-dashed p-6 text-center text-muted-foreground">
                  No Effective Overlay has been recorded for this thread yet. Attach Skill Sets or a
                  Profile and start a session to capture its snapshot.
                </div>
              ) : (
                <>
                  {overlays.length > 1 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {overlays.map((item, idx) => (
                        <Button
                          key={item.overlayId}
                          size="xs"
                          variant={idx === selectedOverlayIndex ? "default" : "outline"}
                          onClick={() => setSelectedOverlayIndex(idx)}
                        >
                          {item.driver} ({new Date(item.createdAt).toLocaleTimeString()})
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  {activeOverlay ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" size="sm">
                          Driver: {activeOverlay.driver}
                        </Badge>
                        <Badge variant="secondary" size="sm">
                          Overlay: {activeOverlay.overlayId}
                        </Badge>
                        {activeOverlay.profileName ? (
                          <Badge variant="info" size="sm">
                            Profile: {activeOverlay.profileName}
                          </Badge>
                        ) : null}
                        {activeOverlay.workspaceDir ? (
                          <Badge variant="outline" size="sm">
                            UNIFY_WORKSPACE_DIR: {activeOverlay.workspaceDir}
                          </Badge>
                        ) : null}
                      </div>

                      <div>
                        <div className="mb-1 font-semibold">Mounted Skill Sets &amp; Skills</div>
                        {activeOverlay.skills.length === 0 ? (
                          <p className="text-muted-foreground">No Skill Sets mounted.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {activeOverlay.skills.map((skill) => (
                              <Badge
                                key={`${skill.skillSet}:${skill.name}`}
                                variant="outline"
                                size="sm"
                              >
                                {skill.skillSet}/{skill.name}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="mb-1 font-semibold">
                          Instruction Layers (Deterministic Order)
                        </div>
                        {activeOverlay.instructionLayers.length === 0 ? (
                          <p className="text-muted-foreground">No layered instructions injected.</p>
                        ) : (
                          <ol className="flex list-decimal flex-col gap-1 pl-4">
                            {activeOverlay.instructionLayers.map((layer) => (
                              <li key={`${layer.layer}:${layer.label}`}>
                                <span className="font-medium">{layer.label}</span>
                                {layer.sourcePath ? (
                                  <span className="ml-1 font-mono text-muted-foreground">
                                    ({layer.sourcePath})
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>

                      {activeOverlay.renderedInstructions ? (
                        <div>
                          <div className="mb-1 font-semibold">Rendered Effective Instructions</div>
                          <pre className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                            {activeOverlay.renderedInstructions}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
