/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for personal skills config */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const UNIFY_HOME_DIR_NAME = ".unify";
const DEFAULT_SKILLS_SUBDIR = "skills";
const DEFAULT_AGENTS_SUBDIR = "agents";
export const SOURCES_FILENAME = "sources.json";
export const SYNC_LOCK_FILENAME = ".sync-lock.json";
const RAW_DIR_NAME = "raw";
export const COLLECTIONS_DIR_NAME = "collections";

const GIT_SHA_PATTERN = /^[0-9a-f]{40,64}$/i;
const GIT_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const SCP_GIT_URL_PATTERN = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$/;

const keyLocks = new Map<string, Promise<unknown>>();

export async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = keyLocks.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  keyLocks.set(key, tail);
  try {
    return await next;
  } finally {
    if (keyLocks.get(key) === tail) {
      keyLocks.delete(key);
    }
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

async function resolveUnifyConfiguredDir(
  envVarName: "UNIFY_SKILLS_DIR" | "UNIFY_AGENTS_DIR",
  configKey: "skillsDir" | "agentsDir",
  defaultSubdir: string,
): Promise<string> {
  const fromEnv = globalThis.process?.env?.[envVarName]?.trim();
  if (fromEnv) {
    return NodePath.resolve(expandTilde(fromEnv));
  }

  const configPath = NodePath.join(resolveUnifyHomeDir(), "config.json");
  try {
    const raw = await NodeFSP.readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const configured = parsed[configKey];
      if (typeof configured === "string" && configured.trim().length > 0) {
        return NodePath.resolve(expandTilde(configured.trim()));
      }
    }
  } catch {
    // Missing or unreadable ~/.unify/config.json falls back to the default directory.
  }

  return NodePath.join(resolveUnifyHomeDir(), defaultSubdir);
}

export function resolveSkillsDir(): Promise<string> {
  return resolveUnifyConfiguredDir("UNIFY_SKILLS_DIR", "skillsDir", DEFAULT_SKILLS_SUBDIR);
}

export function resolveAgentsDir(): Promise<string> {
  return resolveUnifyConfiguredDir("UNIFY_AGENTS_DIR", "agentsDir", DEFAULT_AGENTS_SUBDIR);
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
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return "";
  }
  return cleaned;
}

export function isValidGitSha(value: string): boolean {
  return GIT_SHA_PATTERN.test(value.trim());
}

export function assertValidGitSha(value: string, label = "SHA"): string {
  const trimmed = value.trim();
  if (!isValidGitSha(trimmed)) {
    throw new Error(`Invalid git ${label}: "${value}". Expected a 40-64 character hex commit SHA.`);
  }
  return trimmed;
}

export function assertValidGitRef(value: string): string {
  const trimmed = value.trim();
  if (
    !GIT_REF_PATTERN.test(trimmed) ||
    trimmed.includes("..") ||
    trimmed.includes("//") ||
    trimmed.includes("@{") ||
    trimmed.endsWith("/") ||
    trimmed.endsWith(".lock")
  ) {
    throw new Error(`Invalid git ref: "${value}".`);
  }
  return trimmed;
}

export function assertValidSourceUrl(
  value: string,
  options?: { readonly allowLocalPaths?: boolean },
): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error("Skill Source URL is required.");
  }
  if (trimmed.startsWith("-") || /[\r\n\0]/.test(trimmed)) {
    throw new Error(`Invalid Skill Source URL: "${value}".`);
  }
  if (/^ext::/i.test(trimmed)) {
    throw new Error("The git ext:: remote helper protocol is not allowed.");
  }
  const allowLocal = options?.allowLocalPaths ?? false;
  if (/^(https?|ssh):\/\//i.test(trimmed) || SCP_GIT_URL_PATTERN.test(trimmed)) {
    return trimmed;
  }
  if (allowLocal && (/^file:\/\//i.test(trimmed) || NodePath.isAbsolute(trimmed))) {
    return trimmed;
  }
  throw new Error(
    `Unsupported Skill Source URL "${value}". Use https://, http://, ssh://, or git@host:owner/repo.`,
  );
}

export function normalizeAndValidateWatchedPaths(
  watchedPaths: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const normalized: string[] = [];
  for (const rawEntry of watchedPaths) {
    const trimmed = rawEntry.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.includes("\0") || trimmed.startsWith("-")) {
      throw new Error(`Invalid watched path: "${rawEntry}".`);
    }
    const stripped = trimmed.replace(/^\.\/+/, "");
    if (stripped.startsWith("/") || stripped.startsWith("\\")) {
      throw new Error(`Watched path must be repository-relative: "${rawEntry}".`);
    }
    const segments = stripped.split(/[\\/]+/).filter((part) => part.length > 0);
    if (segments.length === 0 || segments.some((part) => part === "." || part === "..")) {
      throw new Error(`Watched path cannot contain "." or ".." segments: "${rawEntry}".`);
    }
    normalized.push(stripped.replace(/\\/g, "/"));
  }
  return normalized;
}

export function deriveMirrorFolderName(sourceId: string): string {
  const slug = sanitizeSlug(sourceId);
  if (slug.length === 0) {
    throw new Error(`Invalid source ID for mirror directory: "${sourceId}".`);
  }
  return slug;
}

export async function isRealPathInsideDir(parentDir: string, targetPath: string): Promise<boolean> {
  try {
    const [realParent, realTarget] = await Promise.all([
      NodeFSP.realpath(parentDir),
      NodeFSP.realpath(targetPath),
    ]);
    const relative = NodePath.relative(realParent, realTarget);
    return relative !== "" && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
  } catch {
    return false;
  }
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
