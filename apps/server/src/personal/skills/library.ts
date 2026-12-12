/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for personal skills library */
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  isRealPathInsideDir,
  isRecord,
  isValidGitSha,
  normalizeAndValidateCategory,
  normalizeAndValidateWatchedPaths,
  parseSourceUrlMetadata,
  resolveUnifyHomeDir,
  sanitizeSlug,
  skillsCollectionsDir,
  skillsLockfilePath,
  skillsRawDir,
  skillsSourcesPath,
  withKeyLock,
  writeJsonAtomic,
} from "./config.ts";
import {
  autoCommitSkillsMetadata,
  cloneOrSyncSourceMirror,
  ensureSkillsGitRepo,
  pathExists,
  readHeadSha,
  readOriginUrl,
  resolveSourceMirrorDir,
  resolveSourceRelativePath,
} from "./git.ts";
import type {
  LibrarySnapshot,
  SkillEntry,
  SkillSetEntry,
  SkillSource,
  SourceWithStatus,
  SyncLockEntry,
  SyncLockfile,
  ValidationIssue,
} from "./types.ts";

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

    let derived: ReturnType<typeof parseSourceUrlMetadata> | null = null;
    try {
      derived = parseSourceUrlMetadata(rawUrl, { allowLocalPaths: true });
    } catch {
      derived = null;
    }

    const rawId =
      typeof item.id === "string" && item.id.trim().length > 0
        ? sanitizeSlug(item.id)
        : (derived?.id ?? `source-${index + 1}`);
    if (rawId.length === 0) {
      issues.push({ file: filePath, message: `sources[${index}] has an invalid source id.` });
      continue;
    }
    if (seenIds.has(rawId)) {
      issues.push({ file: filePath, message: `Duplicate source id "${rawId}" in sources.json.` });
      continue;
    }
    seenIds.add(rawId);

    const rawName =
      typeof item.name === "string" && item.name.trim().length > 0
        ? item.name.trim()
        : (derived?.name ?? rawUrl);

    let category: string | null = null;
    if (typeof item.category === "string" && item.category.trim().length > 0) {
      try {
        category = normalizeAndValidateCategory(item.category);
      } catch (error) {
        issues.push({
          file: filePath,
          message: error instanceof Error ? error.message : `Invalid category for "${rawId}".`,
        });
        continue;
      }
    }

    const watchedPaths = Array.isArray(item.watchedPaths)
      ? item.watchedPaths
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0)
      : [];

    sources.push({
      id: rawId,
      name: rawName,
      url: derived?.url ?? rawUrl,
      category,
      relativePath: resolveSourceRelativePath({ id: rawId, category }),
      watchedPaths,
    });
  }

  return { sources, issues };
}

export function parseLockfilePayload(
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

  // Gracefully unwrap legacy { version: 1, sources: { ... } } lockfiles without misidentifying
  // a real source named "sources" whose entry has a string reviewed/sha field.
  const keys = Object.keys(parsed);
  const isLegacyWrapper =
    isRecord(parsed.sources) &&
    typeof parsed.sources.reviewed !== "string" &&
    typeof parsed.sources.sha !== "string" &&
    keys.every(
      (key) => key === "sources" || (key === "version" && typeof parsed.version === "number"),
    );
  const entriesObject = isLegacyWrapper ? (parsed.sources as Record<string, unknown>) : parsed;

  const result: Record<string, SyncLockEntry> = {};
  for (const [sourceKey, entry] of Object.entries(entriesObject)) {
    const rawSha =
      typeof entry === "string"
        ? entry.trim()
        : isRecord(entry) && typeof entry.reviewed === "string"
          ? entry.reviewed.trim()
          : isRecord(entry) && typeof entry.sha === "string"
            ? entry.sha.trim()
            : "";
    if (rawSha.length > 0 && isValidGitSha(rawSha)) {
      result[sourceKey] = { reviewed: rawSha };
      continue;
    }
    issues.push({
      file: filePath,
      message: `Malformed lockfile entry for source "${sourceKey}".`,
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
  const serialized = sources.map((source) => ({
    id: source.id,
    name: source.name,
    url: source.url,
    category: source.category,
    watchedPaths: source.watchedPaths,
  }));
  await writeJsonAtomic(skillsSourcesPath(skillsDir), serialized);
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
  const sorted = Object.fromEntries(
    Object.entries(lockfile).toSorted(([a], [b]) => a.localeCompare(b)),
  );
  await writeJsonAtomic(skillsLockfilePath(skillsDir), sorted);
}

function getReviewedSha(
  lockfile: SyncLockfile,
  source: { readonly name: string; readonly id: string },
): string | null {
  if (Object.hasOwn(lockfile, source.name)) {
    return lockfile[source.name]?.reviewed ?? null;
  }
  if (Object.hasOwn(lockfile, source.id)) {
    return lockfile[source.id]?.reviewed ?? null;
  }
  return null;
}

async function pruneEmptyCategoryDir(skillsDir: string, category: string | null): Promise<void> {
  if (!category) return;
  const rawRoot = NodePath.resolve(skillsRawDir(skillsDir));
  const categoryDir = NodePath.resolve(rawRoot, category);
  if (!(await isRealPathInsideDir(rawRoot, categoryDir))) return;
  try {
    const remaining = await NodeFSP.readdir(categoryDir);
    if (remaining.length === 0) {
      await NodeFSP.rmdir(categoryDir);
    }
  } catch {
    // Ignore if already removed or non-empty.
  }
}

interface DiscoveredRawMirror {
  readonly id: string;
  readonly category: string | null;
  readonly relativePath: string;
  readonly absPath: string;
  readonly headSha: string | null;
  readonly originUrl: string | null;
}

async function discoverRawMirrors(skillsDir: string): Promise<{
  readonly mirrors: ReadonlyArray<DiscoveredRawMirror>;
  readonly categoryFolders: ReadonlyArray<string>;
}> {
  const rawRoot = skillsRawDir(skillsDir);
  if (!(await pathExists(rawRoot))) {
    return { mirrors: [], categoryFolders: [] };
  }

  let topEntries: Array<NodeFS.Dirent>;
  try {
    topEntries = await NodeFSP.readdir(rawRoot, { withFileTypes: true });
  } catch {
    return { mirrors: [], categoryFolders: [] };
  }

  const mirrors: DiscoveredRawMirror[] = [];
  const categoryFolders = new Set<string>();

  for (const entry of topEntries
    .filter((item) => item.isDirectory() && !item.name.startsWith("."))
    .toSorted((a, b) => a.name.localeCompare(b.name))) {
    const entryPath = NodePath.join(rawRoot, entry.name);
    if (!(await isRealPathInsideDir(rawRoot, entryPath))) {
      continue;
    }

    if (await pathExists(NodePath.join(entryPath, ".git"))) {
      const [headSha, originUrl] = await Promise.all([
        readHeadSha(entryPath),
        readOriginUrl(entryPath),
      ]);
      mirrors.push({
        id: sanitizeSlug(entry.name) || entry.name,
        category: null,
        relativePath: entry.name,
        absPath: entryPath,
        headSha,
        originUrl,
      });
      continue;
    }

    let childEntries: Array<NodeFS.Dirent>;
    try {
      childEntries = await NodeFSP.readdir(entryPath, { withFileTypes: true });
    } catch {
      continue;
    }

    let foundChildMirror = false;
    for (const child of childEntries
      .filter((item) => item.isDirectory() && !item.name.startsWith("."))
      .toSorted((a, b) => a.name.localeCompare(b.name))) {
      const childPath = NodePath.join(entryPath, child.name);
      if (!(await isRealPathInsideDir(rawRoot, childPath))) {
        continue;
      }
      if (!(await pathExists(NodePath.join(childPath, ".git")))) {
        continue;
      }
      foundChildMirror = true;
      const [headSha, originUrl] = await Promise.all([
        readHeadSha(childPath),
        readOriginUrl(childPath),
      ]);
      mirrors.push({
        id: sanitizeSlug(child.name) || child.name,
        category: entry.name,
        relativePath: `${entry.name}/${child.name}`,
        absPath: childPath,
        headSha,
        originUrl,
      });
    }

    if (foundChildMirror) {
      categoryFolders.add(entry.name);
    }
  }

  return {
    mirrors,
    categoryFolders: [...categoryFolders].toSorted((a, b) => a.localeCompare(b)),
  };
}

export async function addSource(
  skillsDir: string,
  input: {
    readonly url: string;
    readonly category?: string | null;
    readonly watchedPaths?: ReadonlyArray<string>;
    readonly allowLocalPaths?: boolean;
  },
): Promise<{ readonly source: SkillSource; readonly headSha: string }> {
  return withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    const { sources, issues } = await readSources(skillsDir);
    if (issues.length > 0) {
      throw new Error(
        `Cannot modify sources.json while it has validation errors: ${issues[0]?.message}`,
      );
    }
    const { lockfile, issues: lockIssues } = await readLockfile(skillsDir);
    if (lockIssues.length > 0) {
      throw new Error(
        `Cannot modify .sync-lock.json while it has validation errors: ${lockIssues[0]?.message}`,
      );
    }

    const parsed = parseSourceUrlMetadata(input.url, {
      allowLocalPaths: input.allowLocalPaths ?? true,
    });
    const category = normalizeAndValidateCategory(input.category);
    const watchedPaths = input.watchedPaths
      ? normalizeAndValidateWatchedPaths(input.watchedPaths)
      : [];

    const existingIndex = sources.findIndex((source) => source.id === parsed.id);
    const existing = existingIndex >= 0 ? sources[existingIndex] : undefined;

    if (existing && existing.category !== category) {
      if (category) {
        const categoryDir = NodePath.resolve(skillsRawDir(skillsDir), category);
        if (await pathExists(NodePath.join(categoryDir, ".git"))) {
          throw new Error(
            `Category "${category}" collides with an existing root repository at raw/${category}.`,
          );
        }
      }
      const oldMirrorDir = resolveSourceMirrorDir(skillsDir, {
        id: existing.id,
        category: existing.category,
      });
      const newMirrorDir = resolveSourceMirrorDir(skillsDir, {
        id: parsed.id,
        category,
      });
      if (await pathExists(oldMirrorDir)) {
        if (await pathExists(newMirrorDir)) {
          throw new Error(
            `Destination folder raw/${resolveSourceRelativePath({ id: parsed.id, category })} already exists.`,
          );
        }
        await NodeFSP.mkdir(NodePath.dirname(newMirrorDir), { recursive: true });
        await NodeFSP.rename(oldMirrorDir, newMirrorDir);
        await pruneEmptyCategoryDir(skillsDir, existing.category);
      }
    }

    const { headSha } = await cloneOrSyncSourceMirror(skillsDir, {
      id: parsed.id,
      url: parsed.url,
      category,
      allowLocalPaths: input.allowLocalPaths ?? true,
    });

    const normalized: SkillSource = {
      id: parsed.id,
      name: parsed.name,
      url: parsed.url,
      category,
      relativePath: resolveSourceRelativePath({ id: parsed.id, category }),
      watchedPaths: watchedPaths.length > 0 ? watchedPaths : (existing?.watchedPaths ?? []),
    };

    const nextSources =
      existingIndex >= 0
        ? sources.map((source, index) => (index === existingIndex ? normalized : source))
        : [...sources, normalized];
    await writeSources(skillsDir, nextSources);

    // Auto-pin initial HEAD as reviewed baseline so a fresh clone never shows bogus diffs.
    const existingReviewed = getReviewedSha(lockfile, normalized);
    if (!existingReviewed) {
      const nextLock: Record<string, SyncLockEntry> = { ...lockfile };
      delete nextLock[normalized.id];
      nextLock[normalized.name] = { reviewed: headSha };
      await writeLockfile(skillsDir, nextLock);
    }

    await autoCommitSkillsMetadata(skillsDir, `chore(sources): add ${normalized.name}`);
    return { source: normalized, headSha };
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

    const { mirrors } = await discoverRawMirrors(skillsDir);
    const targetSource = sources.find((source) => source.id === sourceId);
    const matchingMirrors = mirrors.filter((mirror) => mirror.id === sourceId);

    if (!targetSource && matchingMirrors.length === 0) {
      return false;
    }

    const rawRoot = NodePath.resolve(skillsRawDir(skillsDir));
    const dirsToDelete = new Set<string>();
    const categoriesToPrune = new Set<string>();

    if (targetSource) {
      const expectedDir = resolveSourceMirrorDir(skillsDir, {
        id: targetSource.id,
        category: targetSource.category,
      });
      if (await pathExists(expectedDir)) {
        dirsToDelete.add(expectedDir);
        if (targetSource.category) {
          categoriesToPrune.add(targetSource.category);
        }
      } else if (matchingMirrors.length === 1) {
        // Handle a registered source that was moved on disk to a different category.
        const moved = matchingMirrors[0]!;
        dirsToDelete.add(moved.absPath);
        if (moved.category) {
          categoriesToPrune.add(moved.category);
        }
      }
    } else if (matchingMirrors.length === 1) {
      const single = matchingMirrors[0]!;
      dirsToDelete.add(single.absPath);
      if (single.category) {
        categoriesToPrune.add(single.category);
      }
    } else if (matchingMirrors.length > 1) {
      throw new Error(
        `Multiple repositories under raw/ share folder name "${sourceId}" (${matchingMirrors.map((m) => m.relativePath).join(", ")}). Remove one directly via scripts/sources.py or filesystem.`,
      );
    }

    for (const dirPath of dirsToDelete) {
      if (await isRealPathInsideDir(rawRoot, dirPath)) {
        await NodeFSP.rm(dirPath, { recursive: true, force: true });
      }
    }
    for (const category of categoriesToPrune) {
      await pruneEmptyCategoryDir(skillsDir, category);
    }

    if (targetSource) {
      const nextSources = sources.filter((source) => source.id !== sourceId);
      await writeSources(skillsDir, nextSources);
    }

    const { lockfile, issues: lockIssues } = await readLockfile(skillsDir);
    if (lockIssues.length === 0) {
      const keysToRemove = new Set<string>([sourceId]);
      if (targetSource) {
        keysToRemove.add(targetSource.name);
      }
      const nextEntries = Object.entries(lockfile).filter(([key]) => !keysToRemove.has(key));
      if (nextEntries.length !== Object.keys(lockfile).length) {
        await writeLockfile(skillsDir, Object.fromEntries(nextEntries));
      }
    }

    await autoCommitSkillsMetadata(
      skillsDir,
      `chore(sources): remove ${targetSource?.name ?? sourceId}`,
    );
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

export async function loadLibrarySnapshot(
  skillsDir: string,
  unifyDir = resolveUnifyHomeDir(),
): Promise<LibrarySnapshot> {
  const [sourcesResult, lockfileResult, skillSetsResult, rawScan] = await Promise.all([
    readSources(skillsDir),
    readLockfile(skillsDir),
    discoverSkillSets(skillsDir),
    discoverRawMirrors(skillsDir),
  ]);

  const mirrorById = new Map<string, DiscoveredRawMirror>();
  const duplicateMirrorIssues: ValidationIssue[] = [];
  for (const mirror of rawScan.mirrors) {
    const existing = mirrorById.get(mirror.id);
    if (existing) {
      duplicateMirrorIssues.push({
        file: mirror.absPath,
        message: `Duplicate mirror folder name "${mirror.id}" in raw/ (${existing.relativePath} and ${mirror.relativePath}).`,
      });
      continue;
    }
    mirrorById.set(mirror.id, mirror);
  }
  const seenIds = new Set<string>();
  const categories = new Set<string>(rawScan.categoryFolders);
  const sourcesWithStatus: SourceWithStatus[] = [];

  for (const registered of sourcesResult.sources) {
    seenIds.add(registered.id);
    const expectedPath = resolveSourceMirrorDir(skillsDir, {
      id: registered.id,
      category: registered.category,
    });
    const exactMatch = rawScan.mirrors.find((mirror) => mirror.absPath === expectedPath);
    const onDisk = exactMatch ?? mirrorById.get(registered.id);
    // Filesystem is source of truth if the Maintainer or user moved a repo folder on disk.
    const effectiveCategory = onDisk ? onDisk.category : registered.category;
    const effectiveRelativePath = onDisk
      ? onDisk.relativePath
      : resolveSourceRelativePath({ id: registered.id, category: effectiveCategory });
    if (effectiveCategory) {
      categories.add(effectiveCategory);
    }

    const effectiveSource: SkillSource = {
      ...registered,
      category: effectiveCategory,
      relativePath: effectiveRelativePath,
    };

    sourcesWithStatus.push({
      source: effectiveSource,
      reviewedSha: getReviewedSha(lockfileResult.lockfile, effectiveSource),
      mirrorExists: onDisk !== undefined,
      headSha: onDisk?.headSha ?? null,
    });
  }

  // Also surface any git repos cloned directly under raw/ by the Maintainer or user.
  for (const mirror of rawScan.mirrors) {
    if (seenIds.has(mirror.id)) continue;
    seenIds.add(mirror.id);
    let name = mirror.id;
    let url = mirror.originUrl ?? "";
    if (mirror.originUrl) {
      try {
        const parsed = parseSourceUrlMetadata(mirror.originUrl, { allowLocalPaths: true });
        name = parsed.name;
        url = parsed.url;
      } catch {
        // Keep raw origin URL if non-standard.
      }
    }
    if (mirror.category) {
      categories.add(mirror.category);
    }
    const source: SkillSource = {
      id: mirror.id,
      name,
      url,
      category: mirror.category,
      relativePath: mirror.relativePath,
      watchedPaths: [],
    };
    sourcesWithStatus.push({
      source,
      reviewedSha: getReviewedSha(lockfileResult.lockfile, source),
      mirrorExists: true,
      headSha: mirror.headSha,
    });
  }

  sourcesWithStatus.sort((a, b) => {
    const catA = a.source.category ?? "";
    const catB = b.source.category ?? "";
    if (catA !== catB) return catA.localeCompare(catB);
    return a.source.name.localeCompare(b.source.name);
  });

  return {
    unifyDir,
    skillsDir,
    sources: sourcesWithStatus,
    categories: [...categories].toSorted((a, b) => a.localeCompare(b)),
    skillSets: skillSetsResult.skillSets,
    issues: [
      ...sourcesResult.issues,
      ...lockfileResult.issues,
      ...skillSetsResult.issues,
      ...duplicateMirrorIssues,
    ],
  };
}
