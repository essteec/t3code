// @effect-diagnostics nodeBuiltinImport:off - standalone Node module shared with CLI entrypoint
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const UNIFY_HOME_DIR_NAME = ".unify";
const DEFAULT_SKILLS_SUBDIR = "skills";
export const SOURCES_FILENAME = "sources.json";
export const SYNC_LOCK_FILENAME = ".sync-lock.json";
const RAW_DIR_NAME = "raw";
export const COLLECTIONS_DIR_NAME = "collections";

function expandTilde(filePath: string): string {
  if (filePath === "~") {
    return NodeOS.homedir();
  }
  if (filePath.startsWith("~/") || filePath.startsWith("~\\")) {
    return NodePath.join(NodeOS.homedir(), filePath.slice(2));
  }
  return filePath;
}

function resolveUnifyHomeDir(): string {
  const fromEnv = globalThis.process?.env?.UNIFY_HOME?.trim();
  if (fromEnv) {
    return NodePath.resolve(expandTilde(fromEnv));
  }
  return NodePath.join(NodeOS.homedir(), UNIFY_HOME_DIR_NAME);
}

export function resolveGlobalAgentsMdPath(): string {
  return NodePath.join(resolveUnifyHomeDir(), "AGENTS.md");
}

export async function resolveSkillsDir(): Promise<string> {
  const fromEnv = globalThis.process?.env?.UNIFY_SKILLS_DIR?.trim();
  if (fromEnv) {
    return NodePath.resolve(expandTilde(fromEnv));
  }

  const configPath = NodePath.join(resolveUnifyHomeDir(), "config.json");
  try {
    const raw = await NodeFSP.readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "skillsDir" in parsed &&
      typeof parsed.skillsDir === "string" &&
      parsed.skillsDir.trim().length > 0
    ) {
      return NodePath.resolve(expandTilde(parsed.skillsDir.trim()));
    }
  } catch {
    // Missing or unreadable ~/.unify/config.json falls back to the default library directory.
  }

  return NodePath.join(resolveUnifyHomeDir(), DEFAULT_SKILLS_SUBDIR);
}

export function skillsSourcesPath(skillsDir: string): string {
  return NodePath.join(skillsDir, SOURCES_FILENAME);
}

export function skillsLockfilePath(skillsDir: string): string {
  return NodePath.join(skillsDir, SYNC_LOCK_FILENAME);
}

export function skillsRawDir(skillsDir: string): string {
  return NodePath.join(skillsDir, RAW_DIR_NAME);
}

export function skillsCollectionsDir(skillsDir: string): string {
  return NodePath.join(skillsDir, COLLECTIONS_DIR_NAME);
}

export function sanitizeSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function deriveMirrorFolderName(sourceId: string, repoUrl: string): string {
  const cleanedUrl = repoUrl.replace(/\.git$/i, "").replace(/\/+$/g, "");
  const parts = cleanedUrl.split(/[/:]/).filter((segment) => segment.length > 0);
  if (parts.length >= 2) {
    const candidate = sanitizeSlug(`${parts[parts.length - 2]}-${parts[parts.length - 1]}`);
    if (candidate.length > 0) {
      return candidate;
    }
  }
  const fallback = sanitizeSlug(sourceId);
  return fallback.length > 0 ? fallback : "source";
}

export async function ensureSkillsDirectoryStructure(skillsDir: string): Promise<void> {
  await NodeFSP.mkdir(skillsDir, { recursive: true });
  await NodeFSP.mkdir(skillsRawDir(skillsDir), { recursive: true });
  await NodeFSP.mkdir(skillsCollectionsDir(skillsDir), { recursive: true });

  const gitignorePath = NodePath.join(skillsDir, ".gitignore");
  try {
    const existing = await NodeFSP.readFile(gitignorePath, "utf8");
    const lines = existing.split(/\r?\n/);
    if (!lines.some((line) => line.trim() === "raw/" || line.trim() === "/raw/")) {
      const suffix = existing.endsWith("\n") || existing.length === 0 ? "" : "\n";
      await NodeFSP.writeFile(gitignorePath, `${existing}${suffix}raw/\n`, "utf8");
    }
  } catch {
    await NodeFSP.writeFile(gitignorePath, "raw/\n", "utf8");
  }

  const sourcesFile = skillsSourcesPath(skillsDir);
  try {
    await NodeFSP.access(sourcesFile);
  } catch {
    await NodeFSP.writeFile(sourcesFile, "[]\n", "utf8");
  }

  const lockFile = skillsLockfilePath(skillsDir);
  try {
    await NodeFSP.access(lockFile);
  } catch {
    await NodeFSP.writeFile(lockFile, "{}\n", "utf8");
  }
}
