export interface PersonalSkillOverlay {
  readonly overlayId: string;
  readonly threadId: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly skillNames: ReadonlyArray<string>;
  readonly skillRoots: ReadonlyArray<string>;
  readonly renderedInstructions: string;
  readonly instructionsFilePath: string | null;
  readonly claudeAddDir: string | null;
  readonly agyAddDir: string | null;
  readonly opencodeSkillDirs: ReadonlyArray<string>;
  readonly workspaceDir: string | null;
  readonly tempDir: string;
}
