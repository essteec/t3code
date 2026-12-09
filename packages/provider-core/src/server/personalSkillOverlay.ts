export interface PersonalSkillOverlay {
  readonly overlayId: string;
  readonly threadId: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly skillNames: ReadonlyArray<string>;
  readonly skillRoots: ReadonlyArray<string>;
  readonly stagedSkillsDir: string | null;
  readonly renderedInstructions: string;
  readonly instructionsFilePath: string | null;
  readonly workspaceDir: string | null;
  readonly tempDir: string;
}
