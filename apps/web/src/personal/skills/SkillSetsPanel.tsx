/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { BookOpenIcon, FileTextIcon, PlusIcon, ShieldAlertIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { deleteSkillProfile, saveSkillProfile } from "./api";
import type { AgentProfile, SkillSetEntry, ValidationIssue } from "./types";

interface SkillSetsPanelProps {
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly profiles: ReadonlyArray<AgentProfile>;
  readonly issues: ReadonlyArray<ValidationIssue>;
  readonly onRefresh: () => Promise<void>;
  readonly onError: (message: string) => void;
}

export function SkillSetsPanel({
  skillSets,
  profiles,
  issues,
  onRefresh,
  onError,
}: SkillSetsPanelProps) {
  const [expandedSetName, setExpandedSetName] = useState<string | null>(null);
  const [profileName, setProfileName] = useState("");
  const [profileDescription, setProfileDescription] = useState("");
  const [profileSets, setProfileSets] = useState<ReadonlyArray<string>>([]);
  const [profileRoleInstructions, setProfileRoleInstructions] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const toggleProfileSet = (setName: string) => {
    setProfileSets((current) =>
      current.includes(setName)
        ? current.filter((item) => item !== setName)
        : [...current, setName],
    );
  };

  const handleSaveProfile = async () => {
    if (!profileName.trim()) return;
    setSavingProfile(true);
    try {
      await saveSkillProfile({
        name: profileName.trim(),
        description: profileDescription.trim(),
        skillSets: profileSets,
        roleInstructions: profileRoleInstructions.trim(),
      });
      setProfileName("");
      setProfileDescription("");
      setProfileSets([]);
      setProfileRoleInstructions("");
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    setSavingProfile(false);
  };

  const handleDeleteProfile = async (profileId: string) => {
    try {
      await deleteSkillProfile(profileId);
      await onRefresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {issues.length > 0 ? (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-warning-foreground">
            <ShieldAlertIcon className="size-4" />
            Library Validation Warnings ({issues.length})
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

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Curated Skill Sets</h2>
            <p className="text-xs text-muted-foreground">
              Named bundles in collections/&lt;set-name&gt;/ with optional always-on rules.md and
              SOURCES.md provenance.
            </p>
          </div>
          <Badge variant="outline" size="sm">
            {skillSets.length} sets
          </Badge>
        </div>

        {skillSets.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            No curated Skill Sets yet. Use the Skill Maintainer tab to curate skills from raw/ into
            collections/.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {skillSets.map((set) => {
              const isExpanded = expandedSetName === set.name;
              return (
                <div key={set.name} className="rounded-lg border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <BookOpenIcon className="size-4 text-muted-foreground" />
                      <span className="text-sm font-semibold">{set.name}</span>
                      <Badge variant="secondary" size="sm">
                        {set.skills.length} skills
                      </Badge>
                      {set.hasRules ? (
                        <Badge variant="info" size="sm">
                          rules.md
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setExpandedSetName(isExpanded ? null : set.name)}
                    >
                      {isExpanded ? "Collapse" : "Inspect"}
                    </Button>
                  </div>

                  {set.skills.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {set.skills.map((skill) => (
                        <Badge key={skill.name} variant="outline" size="sm">
                          {skill.name}
                        </Badge>
                      ))}
                    </div>
                  ) : null}

                  {isExpanded ? (
                    <div className="mt-3 flex flex-col gap-3 border-t pt-3 text-xs">
                      {set.skills.map((skill) => (
                        <div key={skill.name} className="rounded-md bg-muted/40 p-2">
                          <div className="flex items-center justify-between gap-2 font-medium">
                            <span>{skill.name}</span>
                            {skill.hasSupportingFiles ? (
                              <Badge variant="outline" size="sm">
                                + supporting files
                              </Badge>
                            ) : null}
                          </div>
                          {skill.description ? (
                            <p className="mt-1 text-muted-foreground">{skill.description}</p>
                          ) : null}
                        </div>
                      ))}

                      {set.rulesPreview ? (
                        <div>
                          <div className="mb-1 flex items-center gap-1 font-semibold">
                            <FileTextIcon className="size-3.5" />
                            rules.md (always-on)
                          </div>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs whitespace-pre-wrap">
                            {set.rulesPreview}
                          </pre>
                        </div>
                      ) : null}

                      {set.sourcesMd ? (
                        <div>
                          <div className="mb-1 flex items-center gap-1 font-semibold">
                            <FileTextIcon className="size-3.5" />
                            SOURCES.md (provenance)
                          </div>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs whitespace-pre-wrap">
                            {set.sourcesMd}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold">Agent Profiles (Skill Set Presets)</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Define reusable presets pairing default Skill Sets with Layer 4 role instructions.
        </p>

        <div className="mt-3 flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              placeholder="Profile name (e.g. Strict Reviewer)"
              value={profileName}
              onChange={(event) => setProfileName(event.target.value)}
            />
            <Input
              placeholder="Short description (optional)"
              value={profileDescription}
              onChange={(event) => setProfileDescription(event.target.value)}
            />
          </div>

          {skillSets.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Attach sets:</span>
              {skillSets.map((set) => {
                const selected = profileSets.includes(set.name);
                return (
                  <Button
                    key={set.name}
                    size="sm"
                    variant={selected ? "default" : "outline"}
                    onClick={() => toggleProfileSet(set.name)}
                  >
                    {set.name}
                  </Button>
                );
              })}
            </div>
          ) : null}

          <Textarea
            placeholder="Role instructions (Layer 4, optional markdown injected after Skill Set rules.md)"
            value={profileRoleInstructions}
            onChange={(event) => setProfileRoleInstructions(event.target.value)}
          />

          <div>
            <Button
              size="sm"
              disabled={savingProfile || !profileName.trim()}
              onClick={() => {
                void handleSaveProfile();
              }}
            >
              <PlusIcon className="size-3.5" />
              {savingProfile ? "Saving..." : "Save Profile"}
            </Button>
          </div>
        </div>

        {profiles.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2 border-t pt-3">
            {profiles.map((profile) => (
              <div
                key={profile.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{profile.name}</span>
                    {profile.skillSets.map((setName) => (
                      <Badge key={setName} variant="secondary" size="sm">
                        {setName}
                      </Badge>
                    ))}
                  </div>
                  {profile.description ? (
                    <p className="text-xs text-muted-foreground">{profile.description}</p>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete profile ${profile.name}`}
                  onClick={() => {
                    void handleDeleteProfile(profile.id);
                  }}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
