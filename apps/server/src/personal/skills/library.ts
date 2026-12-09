// @effect-diagnostics nodeBuiltinImport:off - standalone Node module shared with CLI entrypoint
// @effect-diagnostics globalDate:off - standalone Node module shared with CLI entrypoint
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  sanitizeSlug,
  skillsCollectionsDir,
  skillsLockfilePath,
  skillsSourcesPath,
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
    if (typeof entry === "string" && entry.trim().length > 0) {
      result[sourceId] = { sha: entry.trim(), pinnedAt: "" };
      continue;
    }
    if (isRecord(entry) && typeof entry.sha === "string" && entry.sha.trim().length > 0) {
      result[sourceId] = {
        sha: entry.sha.trim(),
        pinnedAt: typeof entry.pinnedAt === "string" ? entry.pinnedAt : "",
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
  await ensureSkillsGitRepo(skillsDir);
  const filePath = skillsSourcesPath(skillsDir);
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
  const filePath = skillsSourcesPath(skillsDir);
  await NodeFSP.writeFile(filePath, `${JSON.stringify(sources, null, 2)}\n`, "utf8");
}

async function readLockfile(skillsDir: string): Promise<{
  readonly lockfile: SyncLockfile;
  readonly issues: ReadonlyArray<ValidationIssue>;
}> {
  await ensureSkillsGitRepo(skillsDir);
  const filePath = skillsLockfilePath(skillsDir);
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
  const filePath = skillsLockfilePath(skillsDir);
  await NodeFSP.writeFile(filePath, `${JSON.stringify(lockfile, null, 2)}\n`, "utf8");
}

export async function upsertSource(
  skillsDir: string,
  input: {
    readonly id?: string;
    readonly name: string;
    readonly url: string;
    readonly ref?: string | null;
    readonly watchedPaths: ReadonlyArray<string>;
  },
): Promise<SkillSource> {
  const { sources } = await readSources(skillsDir);
  const url = input.url.trim();
  const name = input.name.trim() || url;
  if (url.length === 0) {
    throw new Error("Skill Source URL is required.");
  }
  const id = sanitizeSlug(input.id?.trim() || name);
  if (id.length === 0) {
    throw new Error("Skill Source ID/name must contain alphanumeric characters.");
  }

  const normalized: SkillSource = {
    id,
    name,
    url,
    ref: input.ref && input.ref.trim().length > 0 ? input.ref.trim() : null,
    watchedPaths: input.watchedPaths
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  };

  const existingIndex = sources.findIndex((source) => source.id === id);
  const next =
    existingIndex >= 0
      ? sources.map((source, index) => (index === existingIndex ? normalized : source))
      : [...sources, normalized];
  await writeSources(skillsDir, next);
  return normalized;
}

export async function removeSource(skillsDir: string, sourceId: string): Promise<boolean> {
  const { sources } = await readSources(skillsDir);
  const next = sources.filter((source) => source.id !== sourceId);
  if (next.length === sources.length) {
    return false;
  }
  await writeSources(skillsDir, next);
  const { lockfile } = await readLockfile(skillsDir);
  if (sourceId in lockfile) {
    const rest = Object.fromEntries(Object.entries(lockfile).filter(([key]) => key !== sourceId));
    await writeLockfile(skillsDir, rest);
  }
  return true;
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
  await ensureSkillsGitRepo(skillsDir);
  const collectionsDir = skillsCollectionsDir(skillsDir);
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
    const skillsSubdir = NodePath.join(setPath, "skills");
    const rulesPath = NodePath.join(setPath, "rules.md");
    const sourcesPath = NodePath.join(setPath, "SOURCES.md");

    let hasRules = false;
    let rulesPreview: string | null = null;
    try {
      const rulesContent = await NodeFSP.readFile(rulesPath, "utf8");
      if (rulesContent.trim().length > 0) {
        hasRules = true;
        rulesPreview = rulesContent.trim().slice(0, 400);
      }
    } catch {
      // Optional rules.md not present.
    }

    let sourcesMd: string | null = null;
    try {
      sourcesMd = await NodeFSP.readFile(sourcesPath, "utf8");
    } catch {
      // Optional or not yet populated SOURCES.md.
    }

    const skills: SkillEntry[] = [];
    if (await pathExists(skillsSubdir)) {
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
        const skillMdPath = NodePath.join(skillPath, "SKILL.md");
        try {
          const content = await NodeFSP.readFile(skillMdPath, "utf8");
          if (content.trim().length === 0) {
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
            description: extractSkillDescription(content),
            hasSupportingFiles: innerEntries.some((name) => name !== "SKILL.md"),
          });
        } catch {
          issues.push({
            file: skillPath,
            message: `Skill folder "${skillDir.name}" in set "${setDir.name}" is missing SKILL.md.`,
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

async function inspectSourceDelta(
  skillsDir: string,
  source: SkillSource,
  lockfile: SyncLockfile,
): Promise<SourceSyncDelta> {
  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const pinnedSha = lockfile[source.id]?.sha ?? null;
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

  try {
    const diffResult = await computeWatchedPathDiff({
      mirrorDir,
      pinnedSha,
      headSha,
      watchedPaths: source.watchedPaths,
    });
    return {
      sourceId: source.id,
      mirrorDir,
      headSha,
      pinnedSha,
      hasChanges: diffResult.hasChanges,
      changedFiles: diffResult.changedFiles,
      diff: diffResult.diff,
      syncedAt: new Date().toISOString(),
      error: null,
    };
  } catch (error) {
    return {
      sourceId: source.id,
      mirrorDir,
      headSha,
      pinnedSha,
      hasChanges: false,
      changedFiles: [],
      diff: "",
      syncedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function syncSourceById(
  skillsDir: string,
  sourceId: string,
): Promise<SourceSyncDelta> {
  const { sources } = await readSources(skillsDir);
  const { lockfile } = await readLockfile(skillsDir);
  const source = sources.find((entry) => entry.id === sourceId);
  if (!source) {
    throw new Error(`Unknown Skill Source "${sourceId}".`);
  }

  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const pinnedSha = lockfile[source.id]?.sha ?? null;

  try {
    const { headSha } = await syncSourceMirror(skillsDir, source);
    const diffResult = await computeWatchedPathDiff({
      mirrorDir,
      pinnedSha,
      headSha,
      watchedPaths: source.watchedPaths,
    });
    return {
      sourceId: source.id,
      mirrorDir,
      headSha,
      pinnedSha,
      hasChanges: diffResult.hasChanges,
      changedFiles: diffResult.changedFiles,
      diff: diffResult.diff,
      syncedAt: new Date().toISOString(),
      error: null,
    };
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
}

export async function syncAllSources(skillsDir: string): Promise<ReadonlyArray<SourceSyncDelta>> {
  const { sources } = await readSources(skillsDir);
  const results: SourceSyncDelta[] = [];
  for (const source of sources) {
    results.push(await syncSourceById(skillsDir, source.id));
  }
  return results;
}

export async function pinSourceById(
  skillsDir: string,
  sourceId: string,
  explicitSha?: string,
): Promise<{ readonly sourceId: string; readonly sha: string; readonly pinnedAt: string }> {
  const { sources } = await readSources(skillsDir);
  const { lockfile } = await readLockfile(skillsDir);
  const source = sources.find((entry) => entry.id === sourceId);
  if (!source) {
    throw new Error(`Unknown Skill Source "${sourceId}".`);
  }

  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const targetSha = explicitSha?.trim() || (await readHeadSha(mirrorDir));
  if (!targetSha) {
    throw new Error(`Source "${sourceId}" has not been synced yet; sync before pinning.`);
  }

  const pinnedAt = new Date().toISOString();
  const nextLockfile: SyncLockfile = {
    ...lockfile,
    [sourceId]: { sha: targetSha, pinnedAt },
  };
  await writeLockfile(skillsDir, nextLockfile);
  return { sourceId, sha: targetSha, pinnedAt };
}

export async function loadLibrarySnapshot(skillsDir: string): Promise<LibrarySnapshot> {
  await ensureSkillsGitRepo(skillsDir);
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
    const lockEntry = lockfileResult.lockfile[source.id];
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
