/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import {
  BookOpenIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  MessageSquarePlusIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import type { SkillSetEntry } from "./types";

interface SkillSetsPanelProps {
  readonly skillsDir: string;
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly onOpenMaintainer: () => void;
  readonly openingMaintainer: boolean;
}

export function SkillSetsPanel({
  skillsDir,
  skillSets,
  onOpenMaintainer,
  openingMaintainer,
}: SkillSetsPanelProps) {
  const [expandedSetName, setExpandedSetName] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-sm font-semibold">Curated Skill Sets</h2>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{skillsDir}/collections/</p>
        </div>
        <span className="text-xs text-muted-foreground">
          {skillSets.length} {skillSets.length === 1 ? "set" : "sets"}
        </span>
      </div>

      {skillSets.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            No curated Skill Sets yet. Ask the{" "}
            <span className="font-medium text-foreground">unify</span> Maintainer to curate skills
            from <span className="font-mono">raw/</span> into{" "}
            <span className="font-mono">collections/</span>.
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
          {skillSets.map((set) => {
            const isExpanded = expandedSetName === set.name;
            return (
              <div key={set.name} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => setExpandedSetName(isExpanded ? null : set.name)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/35"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isExpanded ? (
                        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="text-sm font-medium">{set.name}</span>
                      <Badge variant="secondary" size="sm">
                        {set.skills.length} {set.skills.length === 1 ? "skill" : "skills"}
                      </Badge>
                      {set.hasRules ? (
                        <Badge variant="info" size="sm">
                          rules.md
                        </Badge>
                      ) : null}
                    </div>
                    {set.skills.length > 0 && !isExpanded ? (
                      <div className="mt-2 flex flex-wrap gap-1.5 pl-6">
                        {set.skills.map((skill) => (
                          <Badge key={skill.name} variant="outline" size="sm">
                            {skill.name}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </button>

                {isExpanded ? (
                  <div className="flex flex-col gap-3 border-t bg-muted/15 px-4 py-3.5 pl-10 text-xs">
                    {set.skills.map((skill) => (
                      <div key={skill.name} className="rounded-lg border bg-card px-3 py-2">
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
                        <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
                          <FileTextIcon className="size-3.5 text-muted-foreground" />
                          rules.md (always-on)
                        </div>
                        <pre className="max-h-40 overflow-auto rounded-lg border bg-card p-2.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
                          {set.rulesPreview}
                        </pre>
                      </div>
                    ) : null}

                    {set.sourcesMd ? (
                      <div>
                        <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
                          <FileTextIcon className="size-3.5 text-muted-foreground" />
                          SOURCES.md (provenance)
                        </div>
                        <pre className="max-h-40 overflow-auto rounded-lg border bg-card p-2.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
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
    </div>
  );
}
