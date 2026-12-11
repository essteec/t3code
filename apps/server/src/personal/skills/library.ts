/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for personal skills library */
/* oxlint-disable effecttsgo/global-date -- standalone Node module timestamping */
/* oxlint-disable effecttsgo/global-random -- temp file suffix */
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  assertValidGitRef,
  assertValidGitSha,
  assertValidSourceUrl,
  isRealPathInsideDir,
  isRecord,
  isValidGitSha,
  normalizeAndValidateWatchedPaths,
  sanitizeSlug,
  skillsCollectionsDir,
  skillsLockfilePath,
  skillsSourcesPath,
  withKeyLock,
} from "./config.ts";
import {
  computeWatchedPathDiff,
  ensureSkillsGitRepo,
  pathExists,
  readHeadSha,
  resolveSourceMirrorDir,
  syncSourceMirror,
} from "./git.ts";
import type {
  LibrarySnapshot,
  SkillEntry,
  SkillSetEntry,
  SkillSource,
  SourceSyncDelta,
  SourceWithStatus,
  SyncLockEntry,
  SyncLockfile,
  ValidationIssue,
} from "./types.ts";

async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await NodeFSP.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function readSafeContainedTextFile(
  rootDir: string,
  targetPath: string,
): Promise<
  | { readonly ok: true; readonly content: string }
  | { readonly ok: false; readonly reason: "missing" | "escape" | "error" }
> {
  try {
    await NodeFSP.lstat(targetPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { ok: false, reason: code === "ENOENT" ? "missing" : "error" };
  }

  if (!(await isRealPathInsideDir(rootDir, targetPath))) {
    return { ok: false, reason: "escape" };
  }

  try {
    const content = await NodeFSP.readFile(targetPath, "utf8");
    return { ok: true, content };
  } catch {
    return { ok: false, reason: "error" };
  }
}

function parseSourcesPayload(
  raw: string,
  filePath: string,
): {
  readonly sources: ReadonlyArray<SkillSource>;
  readonly issues: ReadonlyArray<ValidationIssue>;
} {
  const issues: ValidationIssue[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    issues.push({
      file: filePath,
      message: `Invalid JSON in sources.json: ${error instanceof Error ? error.message : String(error)}`,
    });
    return { sources: [], issues };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.sources)
      ? parsed.sources
      : null;
  if (list === null) {
    issues.push({
      file: filePath,
      message: "sources.json must be a JSON array of Skill Source entries.",
    });
    return { sources: [], issues };
  }

  const sources: SkillSource[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < list.length; index++) {
    const item = list[index];
    if (!isRecord(item)) {
      issues.push({ file: filePath, message: `sources[${index}] is not an object.` });
      continue;
    }
    const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
    if (rawUrl.length === 0) {
      issues.push({ file: filePath, message: `sources[${index}] is missing a non-empty "url".` });
      continue;
    }
    const rawName =
      typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : rawUrl;
    const rawId =
      typeof item.id === "string" && item.id.trim().length > 0
        ? sanitizeSlug(item.id)
        : sanitizeSlug(rawName) || `source-${index + 1}`;
    if (rawId.length === 0) {
      issues.push({ file: filePath, message: `sources[${index}] has an invalid source id.` });
      continue;
    }
    if (seenIds.has(rawId)) {
      issues.push({ file: filePath, message: `Duplicate source id "${rawId}" in sources.json.` });
      continue;
    }
    seenIds.add(rawId);

    const ref = typeof item.ref === "string" && item.ref.trim().length > 0 ? item.ref.trim() : null;
    const watchedPaths = Array.isArray(item.watchedPaths)
      ? item.watchedPaths
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0)
      : [];

    sources.push({
      id: rawId,
      name: rawName,
      url: rawUrl,
      ref,
      watchedPaths,
    });
  }

  return { sources, issues };
}

function parseLockfilePayload(
  raw: string,
  filePath: string,
): { readonly lockfile: SyncLockfile; readonly issues: ReadonlyArray<ValidationIssue> } {
  const issues: ValidationIssue[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    issues.push({
      file: filePath,
      message: `Invalid JSON in .sync-lock.json: ${error instanceof Error ? error.message : String(error)}`,
    });
    return { lockfile: {}, issues };
  }

  if (!isRecord(parsed)) {
    issues.push({ file: filePath, message: ".sync-lock.json must be a JSON object." });
    return { lockfile: {}, issues };
  }

  const result: Record<string, SyncLockEntry> = {};
  for (const [sourceId, entry] of Object.entries(parsed)) {
    const rawSha =
      typeof entry === "string"
        ? entry.trim()
        : isRecord(entry) && typeof entry.sha === "string"
          ? entry.sha.trim()
          : "";
    if (rawSha.length > 0 && isValidGitSha(rawSha)) {
      result[sourceId] = {
        sha: rawSha,
        pinnedAt: isRecord(entry) && typeof entry.pinnedAt === "string" ? entry.pinnedAt : "",
      };
      continue;
    }
    issues.push({
      file: filePath,
      message: `Malformed lockfile entry for source "${sourceId}".`,
    });
  }

  return { lockfile: result, issues };
}

async function readSources(skillsDir: string): Promise<{
  readonly sources: ReadonlyArray<SkillSource>;
  readonly issues: ReadonlyArray<ValidationIssue>;
}> {
  const filePath = skillsSourcesPath(skillsDir);
  if (!(await pathExists(filePath))) {
    return { sources: [], issues: [] };
  }
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return parseSourcesPayload(raw, filePath);
  } catch (error) {
    return {
      sources: [],
      issues: [
        {
          file: filePath,
          message: `Could not read sources.json: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
}

async function writeSources(skillsDir: string, sources: ReadonlyArray<SkillSource>): Promise<void> {
  await ensureSkillsGitRepo(skillsDir);
  await writeJsonAtomic(skillsSourcesPath(skillsDir), sources);
}

async function readLockfile(skillsDir: string): Promise<{
  readonly lockfile: SyncLockfile;
  readonly issues: ReadonlyArray<ValidationIssue>;
}> {
  const filePath = skillsLockfilePath(skillsDir);
  if (!(await pathExists(filePath))) {
    return { lockfile: {}, issues: [] };
  }
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return parseLockfilePayload(raw, filePath);
  } catch (error) {
    return {
      lockfile: {},
      issues: [
        {
          file: filePath,
          message: `Could not read .sync-lock.json: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
}

async function writeLockfile(skillsDir: string, lockfile: SyncLockfile): Promise<void> {
  await ensureSkillsGitRepo(skillsDir);
  await writeJsonAtomic(skillsLockfilePath(skillsDir), lockfile);
}

function getLockEntry(lockfile: SyncLockfile, sourceId: string): SyncLockEntry | undefined {
  return Object.hasOwn(lockfile, sourceId) ? lockfile[sourceId] : undefined;
}

export async function upsertSource(
  skillsDir: string,
  input: {
    readonly id?: string;
    readonly name: string;
    readonly url: string;
    readonly ref?: string | null;
    readonly watchedPaths: ReadonlyArray<string>;
    readonly allowLocalPaths?: boolean;
  },
): Promise<SkillSource> {
  return withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    const { sources, issues } = await readSources(skillsDir);
    if (issues.length > 0) {
      throw new Error(
        `Cannot modify sources.json while it has validation errors: ${issues[0]?.message}`,
      );
    }

    const url = assertValidSourceUrl(input.url, {
      allowLocalPaths: input.allowLocalPaths ?? true,
    });
    const name = input.name.trim() || url;
    const id = sanitizeSlug(input.id?.trim() || name);
    if (id.length === 0) {
      throw new Error("Skill Source ID/name must contain alphanumeric characters.");
    }
    const ref = input.ref && input.ref.trim().length > 0 ? assertValidGitRef(input.ref) : null;
    const watchedPaths = normalizeAndValidateWatchedPaths(input.watchedPaths);

    const normalized: SkillSource = {
      id,
      name,
      url,
      ref,
      watchedPaths,
    };

    const existingIndex = sources.findIndex((source) => source.id === id);
    const next =
      existingIndex >= 0
        ? sources.map((source, index) => (index === existingIndex ? normalized : source))
        : [...sources, normalized];
    await writeSources(skillsDir, next);
    return normalized;
  });
}

export async function removeSource(skillsDir: string, sourceId: string): Promise<boolean> {
  return withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    const { sources, issues: sourceIssues } = await readSources(skillsDir);
    if (sourceIssues.length > 0) {
      throw new Error(
        `Cannot modify sources.json while it has validation errors: ${sourceIssues[0]?.message}`,
      );
    }

    const next = sources.filter((source) => source.id !== sourceId);
    if (next.length === sources.length) {
      return false;
    }
    await writeSources(skillsDir, next);

    const { lockfile, issues: lockIssues } = await readLockfile(skillsDir);
    if (lockIssues.length === 0 && Object.hasOwn(lockfile, sourceId)) {
      const rest = Object.fromEntries(Object.entries(lockfile).filter(([key]) => key !== sourceId));
      await writeLockfile(skillsDir, rest);
    }
    return true;
  });
}

function extractSkillDescription(markdown: string): string | null {
  const frontmatterMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (frontmatterMatch) {
    const descMatch = frontmatterMatch[1]?.match(/^description:\s*(.+)$/m);
    if (descMatch?.[1]) {
      return descMatch[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed === "---") continue;
    return trimmed.slice(0, 180);
  }
  return null;
}

export async function discoverSkillSets(skillsDir: string): Promise<{
  readonly skillSets: ReadonlyArray<SkillSetEntry>;
  readonly issues: ReadonlyArray<ValidationIssue>;
}> {
  const collectionsDir = skillsCollectionsDir(skillsDir);
  if (!(await pathExists(collectionsDir))) {
    return { skillSets: [], issues: [] };
  }

  const issues: ValidationIssue[] = [];
  const skillSets: SkillSetEntry[] = [];

  let entries: Array<NodeFS.Dirent>;
  try {
    entries = await NodeFSP.readdir(collectionsDir, { withFileTypes: true });
  } catch (error) {
    issues.push({
      file: collectionsDir,
      message: `Unable to read collections directory: ${error instanceof Error ? error.message : String(error)}`,
    });
    return { skillSets: [], issues };
  }

  const sortedDirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .toSorted((a, b) => a.name.localeCompare(b.name));

  for (const setDir of sortedDirs) {
    const setPath = NodePath.join(collectionsDir, setDir.name);
    if (!(await isRealPathInsideDir(skillsDir, setPath))) {
      issues.push({
        file: setPath,
        message: `Skill Set "${setDir.name}" escapes skillsDir via symlink and was skipped.`,
      });
      continue;
    }

    const skillsSubdir = NodePath.join(setPath, "skills");
    const rulesPath = NodePath.join(setPath, "rules.md");
    const sourcesPath = NodePath.join(setPath, "SOURCES.md");

    let hasRules = false;
    let rulesPreview: string | null = null;
    const rulesRead = await readSafeContainedTextFile(skillsDir, rulesPath);
    if (rulesRead.ok) {
      if (rulesRead.content.trim().length > 0) {
        hasRules = true;
        rulesPreview = rulesRead.content.trim().slice(0, 400);
      }
    } else if (rulesRead.reason === "escape") {
      issues.push({
        file: rulesPath,
        message: `rules.md in Skill Set "${setDir.name}" resolves outside skillsDir and was ignored.`,
      });
    }

    let sourcesMd: string | null = null;
    const sourcesRead = await readSafeContainedTextFile(skillsDir, sourcesPath);
    if (sourcesRead.ok) {
      sourcesMd = sourcesRead.content;
    } else if (sourcesRead.reason === "escape") {
      issues.push({
        file: sourcesPath,
        message: `SOURCES.md in Skill Set "${setDir.name}" resolves outside skillsDir and was ignored.`,
      });
    }

    const skills: SkillEntry[] = [];
    if (await pathExists(skillsSubdir)) {
      if (!(await isRealPathInsideDir(skillsDir, skillsSubdir))) {
        issues.push({
          file: skillsSubdir,
          message: `skills/ folder in Skill Set "${setDir.name}" resolves outside skillsDir and was skipped.`,
        });
      } else {
        let skillDirs: Array<NodeFS.Dirent> = [];
        try {
          skillDirs = await NodeFSP.readdir(skillsSubdir, { withFileTypes: true });
        } catch (error) {
          issues.push({
            file: skillsSubdir,
            message: `Cannot read skills folder for set "${setDir.name}": ${error instanceof Error ? error.message : String(error)}`,
          });
        }

        for (const skillDir of skillDirs
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
          .toSorted((a, b) => a.name.localeCompare(b.name))) {
          const skillPath = NodePath.join(skillsSubdir, skillDir.name);
          if (!(await isRealPathInsideDir(skillsDir, skillPath))) {
            issues.push({
              file: skillPath,
              message: `Skill "${skillDir.name}" in set "${setDir.name}" resolves outside skillsDir and was skipped.`,
            });
            continue;
          }
          const skillMdPath = NodePath.join(skillPath, "SKILL.md");
          const skillRead = await readSafeContainedTextFile(skillsDir, skillMdPath);
          if (!skillRead.ok) {
            issues.push({
              file: skillRead.reason === "escape" ? skillMdPath : skillPath,
              message:
                skillRead.reason === "escape"
                  ? `SKILL.md in "${skillDir.name}" (${setDir.name}) resolves outside skillsDir.`
                  : `Skill folder "${skillDir.name}" in set "${setDir.name}" is missing SKILL.md.`,
            });
            continue;
          }
          if (skillRead.content.trim().length === 0) {
            issues.push({
              file: skillMdPath,
              message: `Skill "${skillDir.name}" in set "${setDir.name}" has an empty SKILL.md.`,
            });
            continue;
          }
          const innerEntries = await NodeFSP.readdir(skillPath);
          skills.push({
            name: skillDir.name,
            dirPath: skillPath,
            skillMdPath,
            description: extractSkillDescription(skillRead.content),
            hasSupportingFiles: innerEntries.some((name) => name !== "SKILL.md"),
          });
        }
      }
    } else if (!hasRules) {
      issues.push({
        file: setPath,
        message: `Skill Set "${setDir.name}" has neither a skills/ directory nor rules.md.`,
      });
    }

    skillSets.push({
      name: setDir.name,
      dirPath: setPath,
      skills,
      hasRules,
      rulesPreview,
      sourcesMd,
    });
  }

  return { skillSets, issues };
}

async function computeDeltaForSource(input: {
  readonly source: SkillSource;
  readonly mirrorDir: string;
  readonly headSha: string;
  readonly pinnedSha: string | null;
}): Promise<SourceSyncDelta> {
  try {
    const diffResult = await computeWatchedPathDiff({
      mirrorDir: input.mirrorDir,
      pinnedSha: input.pinnedSha,
      headSha: input.headSha,
      watchedPaths: input.source.watchedPaths,
    });
    return {
      sourceId: input.source.id,
      mirrorDir: input.mirrorDir,
      headSha: input.headSha,
      pinnedSha: input.pinnedSha,
      hasChanges: diffResult.hasChanges,
      changedFiles: diffResult.changedFiles,
      diff: diffResult.diff,
      syncedAt: new Date().toISOString(),
      error: null,
    };
  } catch (error) {
    return {
      sourceId: input.source.id,
      mirrorDir: input.mirrorDir,
      headSha: input.headSha,
      pinnedSha: input.pinnedSha,
      hasChanges: false,
      changedFiles: [],
      diff: "",
      syncedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function inspectSourceDelta(
  skillsDir: string,
  source: SkillSource,
  lockfile: SyncLockfile,
): Promise<SourceSyncDelta> {
  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const pinnedSha = getLockEntry(lockfile, source.id)?.sha ?? null;
  const headSha = await readHeadSha(mirrorDir);
  if (headSha === null) {
    return {
      sourceId: source.id,
      mirrorDir,
      headSha: null,
      pinnedSha,
      hasChanges: false,
      changedFiles: [],
      diff: "",
      syncedAt: null,
      error: null,
    };
  }
  return computeDeltaForSource({ source, mirrorDir, headSha, pinnedSha });
}

export async function syncSourceById(
  skillsDir: string,
  sourceId: string,
  options?: { readonly allowLocalPaths?: boolean },
): Promise<SourceSyncDelta> {
  return withKeyLock(`sync:${NodePath.resolve(skillsDir)}:${sourceId}`, async () => {
    const { sources } = await readSources(skillsDir);
    const { lockfile } = await readLockfile(skillsDir);
    const source = sources.find((entry) => entry.id === sourceId);
    if (!source) {
      throw new Error(`Unknown Skill Source "${sourceId}".`);
    }

    const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
    const pinnedSha = getLockEntry(lockfile, source.id)?.sha ?? null;

    try {
      const { headSha } = await syncSourceMirror(skillsDir, source, options);
      return await computeDeltaForSource({ source, mirrorDir, headSha, pinnedSha });
    } catch (error) {
      return {
        sourceId: source.id,
        mirrorDir,
        headSha: await readHeadSha(mirrorDir),
        pinnedSha,
        hasChanges: false,
        changedFiles: [],
        diff: "",
        syncedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

export async function syncAllSources(
  skillsDir: string,
  options?: { readonly allowLocalPaths?: boolean },
): Promise<ReadonlyArray<SourceSyncDelta>> {
  const { sources } = await readSources(skillsDir);
  const results: SourceSyncDelta[] = [];
  for (const source of sources) {
    results.push(await syncSourceById(skillsDir, source.id, options));
  }
  return results;
}

export async function pinSourceById(
  skillsDir: string,
  sourceId: string,
  explicitSha?: string,
): Promise<{ readonly sourceId: string; readonly sha: string; readonly pinnedAt: string }> {
  return withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    const { sources, issues: sourceIssues } = await readSources(skillsDir);
    if (sourceIssues.length > 0) {
      throw new Error(
        `Cannot pin while sources.json has validation errors: ${sourceIssues[0]?.message}`,
      );
    }
    const { lockfile, issues: lockIssues } = await readLockfile(skillsDir);
    if (lockIssues.length > 0) {
      throw new Error(
        `Cannot pin while .sync-lock.json has validation errors: ${lockIssues[0]?.message}`,
      );
    }

    const source = sources.find((entry) => entry.id === sourceId);
    if (!source) {
      throw new Error(`Unknown Skill Source "${sourceId}".`);
    }

    const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
    const rawTargetSha = explicitSha?.trim() || (await readHeadSha(mirrorDir));
    if (!rawTargetSha) {
      throw new Error(`Source "${sourceId}" has not been synced yet; sync before pinning.`);
    }
    const targetSha = assertValidGitSha(rawTargetSha, "pin SHA");

    const pinnedAt = new Date().toISOString();
    const nextLockfile: SyncLockfile = {
      ...lockfile,
      [sourceId]: { sha: targetSha, pinnedAt },
    };
    await writeLockfile(skillsDir, nextLockfile);
    return { sourceId, sha: targetSha, pinnedAt };
  });
}

export async function loadLibrarySnapshot(skillsDir: string): Promise<LibrarySnapshot> {
  const [sourcesResult, lockfileResult, skillSetsResult] = await Promise.all([
    readSources(skillsDir),
    readLockfile(skillsDir),
    discoverSkillSets(skillsDir),
  ]);

  const sourcesWithStatus: SourceWithStatus[] = [];
  for (const source of sourcesResult.sources) {
    const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
    const mirrorExists = await pathExists(NodePath.join(mirrorDir, ".git"));
    const headSha = mirrorExists ? await readHeadSha(mirrorDir) : null;
    const lockEntry = getLockEntry(lockfileResult.lockfile, source.id);
    const delta = mirrorExists
      ? await inspectSourceDelta(skillsDir, source, lockfileResult.lockfile)
      : null;

    sourcesWithStatus.push({
      source,
      pinnedSha: lockEntry?.sha ?? null,
      pinnedAt: lockEntry?.pinnedAt ?? null,
      mirrorExists,
      headSha,
      delta,
    });
  }

  return {
    skillsDir,
    sources: sourcesWithStatus,
    skillSets: skillSetsResult.skillSets,
    issues: [...sourcesResult.issues, ...lockfileResult.issues, ...skillSetsResult.issues],
  };
}
