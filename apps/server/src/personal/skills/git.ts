/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node git helper for personal skills */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  SOURCES_FILENAME,
  SYNC_LOCK_FILENAME,
  assertValidGitSha,
  assertValidSourceUrl,
  ensureSkillsDirectoryStructure,
  isValidGitSha,
  normalizeAndValidateCategory,
  sanitizeSlug,
  skillsRawDir,
  withKeyLock,
} from "./config.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const HARDENED_GIT_FLAGS = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "protocol.ext.allow=never",
] as const;

export interface GitCommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

export async function runGit(
  cwd: string,
  args: ReadonlyArray<string>,
  timeoutMs = 120_000,
): Promise<GitCommandResult> {
  const { stdout, stderr } = await execFileAsync("git", [...HARDENED_GIT_FLAGS, ...args], {
    cwd,
    timeout: timeoutMs,
    maxBuffer: GIT_MAX_BUFFER_BYTES,
    env: {
      ...globalThis.process?.env,
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  return { stdout, stderr };
}

export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await NodeFSP.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureSkillsGitRepo(skillsDir: string): Promise<void> {
  await withKeyLock(`repo-init:${NodePath.resolve(skillsDir)}`, async () => {
    await ensureSkillsDirectoryStructure(skillsDir);
    const gitDir = NodePath.join(skillsDir, ".git");
    if (await pathExists(gitDir)) {
      return;
    }

    await runGit(skillsDir, ["init"]);
    try {
      await runGit(skillsDir, ["config", "user.name"]);
    } catch {
      await runGit(skillsDir, ["config", "user.name", "Skills Library"]);
    }
    try {
      await runGit(skillsDir, ["config", "user.email"]);
    } catch {
      await runGit(skillsDir, ["config", "user.email", "skills@local"]);
    }
    await runGit(skillsDir, ["add", "--", ".gitignore", SOURCES_FILENAME, SYNC_LOCK_FILENAME]);
    try {
      await runGit(skillsDir, [
        "commit",
        "--no-verify",
        "-m",
        "chore: initialize personal skills library",
      ]);
    } catch {
      // Nothing staged or already initialized.
    }
  });
}

export async function autoCommitSkillsMetadata(skillsDir: string, message: string): Promise<void> {
  try {
    await ensureSkillsGitRepo(skillsDir);
    const metadataFiles = [".gitignore", SOURCES_FILENAME, SYNC_LOCK_FILENAME] as const;
    await runGit(skillsDir, ["add", "--", ...metadataFiles]);
    const diff = await runGit(skillsDir, [
      "diff",
      "--no-ext-diff",
      "--cached",
      "--name-only",
      "--",
      ...metadataFiles,
    ]);
    if (diff.stdout.trim().length === 0) {
      return;
    }
    await runGit(skillsDir, [
      "commit",
      "--no-verify",
      "--only",
      "-m",
      message,
      "--",
      ...metadataFiles,
    ]);
  } catch {
    // Metadata auto-commit is a best-effort safety net and must not block source operations.
  }
}

export function resolveSourceRelativePath(input: {
  readonly id: string;
  readonly category?: string | null;
}): string {
  const folderName = sanitizeSlug(input.id);
  if (folderName.length === 0) {
    throw new Error(`Invalid source folder name for "${input.id}".`);
  }
  const category = normalizeAndValidateCategory(input.category);
  return category ? `${category}/${folderName}` : folderName;
}

export function resolveSourceMirrorDir(
  skillsDir: string,
  input: { readonly id: string; readonly category?: string | null },
): string {
  const rawRoot = NodePath.resolve(skillsRawDir(skillsDir));
  const relativePath = resolveSourceRelativePath(input);
  const candidate = NodePath.resolve(rawRoot, relativePath);
  const relative = NodePath.relative(rawRoot, candidate);
  if (relative === "" || relative.startsWith("..") || NodePath.isAbsolute(relative)) {
    throw new Error(`Mirror directory escapes raw/ for source "${input.id}".`);
  }
  return candidate;
}

export async function readHeadSha(repoDir: string): Promise<string | null> {
  if (!(await pathExists(NodePath.join(repoDir, ".git")))) {
    return null;
  }
  try {
    const { stdout } = await runGit(repoDir, ["rev-parse", "--verify", "HEAD"]);
    const sha = stdout.trim();
    return isValidGitSha(sha) ? sha : null;
  } catch {
    return null;
  }
}

export async function readOriginUrl(repoDir: string): Promise<string | null> {
  if (!(await pathExists(NodePath.join(repoDir, ".git")))) {
    return null;
  }
  try {
    const { stdout } = await runGit(repoDir, ["remote", "get-url", "origin"]);
    const url = stdout.trim();
    return url.length > 0 ? url : null;
  } catch {
    return null;
  }
}

export async function cloneOrSyncSourceMirror(
  skillsDir: string,
  input: {
    readonly id: string;
    readonly url: string;
    readonly category: string | null;
    readonly allowLocalPaths?: boolean;
  },
): Promise<{ readonly mirrorDir: string; readonly headSha: string }> {
  const safeUrl = assertValidSourceUrl(input.url, {
    allowLocalPaths: input.allowLocalPaths ?? true,
  });

  await ensureSkillsGitRepo(skillsDir);
  const mirrorDir = resolveSourceMirrorDir(skillsDir, {
    id: input.id,
    category: input.category,
  });
  const normalizedCategory = normalizeAndValidateCategory(input.category);
  if (normalizedCategory) {
    const categoryDir = NodePath.resolve(skillsRawDir(skillsDir), normalizedCategory);
    if (await pathExists(NodePath.join(categoryDir, ".git"))) {
      throw new Error(
        `Category "${normalizedCategory}" collides with an existing root repository at raw/${normalizedCategory}.`,
      );
    }
  } else if (
    (await pathExists(mirrorDir)) &&
    !(await pathExists(NodePath.join(mirrorDir, ".git")))
  ) {
    throw new Error(
      `Repository folder "${input.id}" collides with an existing category folder at raw/${input.id}/.`,
    );
  }
  const exists = await pathExists(NodePath.join(mirrorDir, ".git"));

  if (!exists) {
    await NodeFSP.mkdir(NodePath.dirname(mirrorDir), { recursive: true });
    await runGit(skillsRawDir(skillsDir), [
      "clone",
      "--filter=blob:none",
      "--",
      safeUrl,
      mirrorDir,
    ]);
    const headSha = await readHeadSha(mirrorDir);
    if (!headSha) {
      throw new Error(`Cloned repository "${safeUrl}" has no readable HEAD commit.`);
    }
    return { mirrorDir, headSha };
  }

  await runGit(mirrorDir, ["remote", "set-url", "origin", safeUrl]);
  await runGit(mirrorDir, ["fetch", "--filter=blob:none", "--prune", "origin", "HEAD"]);
  const fetchHead = await runGit(mirrorDir, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"]);
  const targetSha = assertValidGitSha(fetchHead.stdout.trim(), "FETCH_HEAD");
  await runGit(mirrorDir, ["checkout", "--detach", "--end-of-options", targetSha]);
  return { mirrorDir, headSha: targetSha };
}
