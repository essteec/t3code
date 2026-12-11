/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { BookOpenIcon, FileTextIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import type { SkillSetEntry } from "./types";

interface SkillSetsPanelProps {
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
}

export function SkillSetsPanel({ skillSets }: SkillSetsPanelProps) {
  const [expandedSetName, setExpandedSetName] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-5">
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
    </div>
  );
}
