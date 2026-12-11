/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node git helper for personal skills */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  COLLECTIONS_DIR_NAME,
  SOURCES_FILENAME,
  SYNC_LOCK_FILENAME,
  assertValidGitRef,
  assertValidGitSha,
  assertValidSourceUrl,
  deriveMirrorFolderName,
  ensureSkillsDirectoryStructure,
  isRealPathInsideDir,
  isValidGitSha,
  normalizeAndValidateWatchedPaths,
  skillsRawDir,
  withKeyLock,
} from "./config.ts";
import type { CuratedGitStatus, SkillSource, WatchedFileDelta } from "./types.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const MAX_DIFF_CHARS = 200_000;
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

export function resolveSourceMirrorDir(skillsDir: string, source: SkillSource): string {
  const rawRoot = NodePath.resolve(skillsRawDir(skillsDir));
  const folderName = deriveMirrorFolderName(source.id);
  const candidate = NodePath.resolve(rawRoot, folderName);
  const relative = NodePath.relative(rawRoot, candidate);
  if (relative === "" || relative.startsWith("..") || NodePath.isAbsolute(relative)) {
    throw new Error(`Mirror directory escapes raw/ for source "${source.id}".`);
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

async function resolveRemoteTargetRef(mirrorDir: string, ref: string | null): Promise<string> {
  if (ref && ref.trim().length > 0) {
    const validatedRef = assertValidGitRef(ref);
    try {
      const { stdout } = await runGit(mirrorDir, [
        "rev-parse",
        "--verify",
        "--end-of-options",
        `refs/remotes/origin/${validatedRef}^{commit}`,
      ]);
      if (isValidGitSha(stdout.trim())) return stdout.trim();
    } catch {
      // Fall through to FETCH_HEAD / direct commit resolution.
    }
    try {
      const { stdout } = await runGit(mirrorDir, [
        "rev-parse",
        "--verify",
        "--end-of-options",
        "FETCH_HEAD^{commit}",
      ]);
      if (isValidGitSha(stdout.trim())) return stdout.trim();
    } catch {
      // Fall through to direct ref/commit resolution.
    }
    const { stdout } = await runGit(mirrorDir, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${validatedRef}^{commit}`,
    ]);
    return assertValidGitSha(stdout.trim(), "resolved ref");
  }

  try {
    const { stdout } = await runGit(mirrorDir, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    const sym = stdout.trim();
    if (sym) {
      const resolved = await runGit(mirrorDir, [
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${sym}^{commit}`,
      ]);
      if (isValidGitSha(resolved.stdout.trim())) return resolved.stdout.trim();
    }
  } catch {
    // Fallback to FETCH_HEAD or HEAD.
  }

  try {
    const { stdout } = await runGit(mirrorDir, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      "FETCH_HEAD^{commit}",
    ]);
    if (isValidGitSha(stdout.trim())) return stdout.trim();
  } catch {
    // Fallback to HEAD.
  }

  const { stdout } = await runGit(mirrorDir, ["rev-parse", "--verify", "HEAD^{commit}"]);
  return assertValidGitSha(stdout.trim(), "HEAD");
}

export async function syncSourceMirror(
  skillsDir: string,
  source: SkillSource,
  options?: { readonly allowLocalPaths?: boolean },
): Promise<{ readonly mirrorDir: string; readonly headSha: string }> {
  const safeUrl = assertValidSourceUrl(source.url, {
    allowLocalPaths: options?.allowLocalPaths ?? true,
  });
  const safeRef = source.ref && source.ref.trim().length > 0 ? assertValidGitRef(source.ref) : null;

  await ensureSkillsGitRepo(skillsDir);
  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const exists = await pathExists(NodePath.join(mirrorDir, ".git"));

  if (!exists) {
    await NodeFSP.mkdir(NodePath.dirname(mirrorDir), { recursive: true });
    if (safeRef && isValidGitSha(safeRef)) {
      await runGit(skillsRawDir(skillsDir), [
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--",
        safeUrl,
        mirrorDir,
      ]);
      await runGit(mirrorDir, ["fetch", "--prune", "origin", safeRef]);
      const targetSha = await resolveRemoteTargetRef(mirrorDir, safeRef);
      await runGit(mirrorDir, ["checkout", "--detach", "--end-of-options", targetSha]);
      return { mirrorDir, headSha: targetSha };
    }

    const cloneArgs = ["clone", "--filter=blob:none"];
    if (safeRef) {
      cloneArgs.push("--branch", safeRef);
    }
    cloneArgs.push("--", safeUrl, mirrorDir);
    await runGit(skillsRawDir(skillsDir), cloneArgs);
    const headSha = (await readHeadSha(mirrorDir)) ?? "";
    return { mirrorDir, headSha };
  }

  await runGit(mirrorDir, ["remote", "set-url", "origin", safeUrl]);
  const fetchArgs = ["fetch", "--prune", "origin"];
  if (safeRef) {
    fetchArgs.push(safeRef);
  }
  await runGit(mirrorDir, fetchArgs);
  const targetSha = await resolveRemoteTargetRef(mirrorDir, safeRef);
  await runGit(mirrorDir, ["checkout", "--detach", "--end-of-options", targetSha]);
  return { mirrorDir, headSha: targetSha };
}

function truncateDiff(raw: string): string {
  if (raw.length <= MAX_DIFF_CHARS) {
    return raw;
  }
  return `${raw.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncated at ${MAX_DIFF_CHARS} characters]`;
}

export async function computeWatchedPathDiff(input: {
  readonly mirrorDir: string;
  readonly pinnedSha: string | null;
  readonly headSha: string;
  readonly watchedPaths: ReadonlyArray<string>;
}): Promise<{
  readonly hasChanges: boolean;
  readonly changedFiles: ReadonlyArray<WatchedFileDelta>;
  readonly diff: string;
}> {
  const safeHeadSha = assertValidGitSha(input.headSha, "headSha");
  const safePinnedSha =
    input.pinnedSha !== null ? assertValidGitSha(input.pinnedSha, "pinnedSha") : null;
  const paths = normalizeAndValidateWatchedPaths(input.watchedPaths);
  const pathspec = paths.length > 0 ? ["--", ...paths] : [];

  if (safePinnedSha === null) {
    const lsArgs = [
      "-c",
      "core.quotePath=false",
      "ls-tree",
      "-r",
      "--name-only",
      "--end-of-options",
      safeHeadSha,
      ...pathspec,
    ];
    const { stdout } = await runGit(input.mirrorDir, lsArgs);
    const files = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((filePath): WatchedFileDelta => ({ status: "A", path: filePath }));

    if (files.length === 0) {
      return { hasChanges: false, changedFiles: [], diff: "" };
    }

    const emptyTreeSha = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
    const diffRes = await runGit(input.mirrorDir, [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--end-of-options",
      emptyTreeSha,
      safeHeadSha,
      ...pathspec,
    ]);
    return {
      hasChanges: true,
      changedFiles: files,
      diff: truncateDiff(diffRes.stdout),
    };
  }

  if (safePinnedSha === safeHeadSha) {
    return { hasChanges: false, changedFiles: [], diff: "" };
  }

  const nameStatusRes = await runGit(input.mirrorDir, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--name-status",
    "--end-of-options",
    safePinnedSha,
    safeHeadSha,
    ...pathspec,
  ]);
  const changedFiles = nameStatusRes.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line): WatchedFileDelta => {
      const [status = "M", ...rest] = line.split("\t");
      return { status, path: rest.join(" -> ") };
    });

  if (changedFiles.length === 0) {
    return { hasChanges: false, changedFiles: [], diff: "" };
  }

  const diffRes = await runGit(input.mirrorDir, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-color",
    "--end-of-options",
    safePinnedSha,
    safeHeadSha,
    ...pathspec,
  ]);
  return {
    hasChanges: true,
    changedFiles,
    diff: truncateDiff(diffRes.stdout),
  };
}

export async function getCuratedGitStatus(skillsDir: string): Promise<CuratedGitStatus> {
  if (!(await pathExists(NodePath.join(skillsDir, ".git")))) {
    return {
      branch: "main",
      dirty: false,
      files: [],
      diff: "",
    };
  }

  let branch = "main";
  try {
    const branchRes = await runGit(skillsDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (branchRes.stdout.trim()) branch = branchRes.stdout.trim();
  } catch {
    branch = "HEAD";
  }

  const statusRes = await runGit(skillsDir, [
    "-c",
    "core.quotePath=false",
    "status",
    "--porcelain",
    "-uall",
  ]);
  const files = statusRes.stdout
    .split(/\r?\n/)
    .filter((line) => line.length >= 4)
    .map((line) => ({
      status: line.slice(0, 2).trim() || "M",
      path: line.slice(3).trim(),
    }))
    .filter((entry) => !entry.path.startsWith("raw/"));

  const diffParts: string[] = [];
  const headSha = await readHeadSha(skillsDir);
  if (headSha !== null) {
    const trackedDiff = await runGit(skillsDir, [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-ext-diff",
      "--no-color",
      "HEAD",
    ]);
    if (trackedDiff.stdout.trim().length > 0) {
      diffParts.push(trackedDiff.stdout.trimEnd());
    }
  } else {
    const cachedDiff = await runGit(skillsDir, [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-ext-diff",
      "--cached",
      "--no-color",
    ]);
    if (cachedDiff.stdout.trim().length > 0) {
      diffParts.push(cachedDiff.stdout.trimEnd());
    }
  }

  for (const entry of files) {
    if (entry.status !== "??") continue;
    const absPath = NodePath.join(skillsDir, entry.path);
    try {
      const lstat = await NodeFSP.lstat(absPath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
      if (!(await isRealPathInsideDir(skillsDir, absPath))) continue;
      const content = await NodeFSP.readFile(absPath, "utf8");
      const previewLines = content
        .split(/\r?\n/)
        .map((line) => `+${line}`)
        .join("\n");
      diffParts.push(
        `diff --git a/${entry.path} b/${entry.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${entry.path}\n${previewLines}`,
      );
    } catch {
      // Skip unreadable or binary untracked files.
    }
  }

  return {
    branch,
    dirty: files.length > 0,
    files,
    diff: truncateDiff(diffParts.join("\n\n")),
  };
}

export async function commitCuratedChanges(
  skillsDir: string,
  message: string,
): Promise<{ readonly sha: string; readonly summary: string }> {
  return withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    await ensureSkillsGitRepo(skillsDir);
    const trimmed = message.trim();
    if (trimmed.length === 0) {
      throw new Error("Commit message must not be empty.");
    }

    await runGit(skillsDir, [
      "add",
      "-A",
      "--",
      COLLECTIONS_DIR_NAME,
      SOURCES_FILENAME,
      SYNC_LOCK_FILENAME,
      ".gitignore",
    ]);
    const status = await runGit(skillsDir, ["diff", "--no-ext-diff", "--cached", "--name-only"]);
    if (status.stdout.trim().length === 0) {
      throw new Error("No curated changes to commit.");
    }

    const commitRes = await runGit(skillsDir, ["commit", "--no-verify", "-m", trimmed]);
    const head = (await readHeadSha(skillsDir)) ?? "";
    return { sha: head, summary: commitRes.stdout.trim() };
  });
}

export async function revertCuratedChanges(skillsDir: string): Promise<void> {
  await withKeyLock(`repo-write:${NodePath.resolve(skillsDir)}`, async () => {
    await ensureSkillsGitRepo(skillsDir);
    const headSha = await readHeadSha(skillsDir);
    let collectionsInHead = false;
    if (headSha !== null) {
      try {
        const treeRes = await runGit(skillsDir, [
          "ls-tree",
          "-d",
          "--name-only",
          "HEAD",
          "--",
          COLLECTIONS_DIR_NAME,
        ]);
        collectionsInHead = treeRes.stdout.trim().length > 0;
      } catch {
        collectionsInHead = false;
      }
    }

    // Strictly scope Revert to collections/ so sources.json and .sync-lock.json are never destroyed.
    try {
      await runGit(skillsDir, ["reset", "HEAD", "--", COLLECTIONS_DIR_NAME]);
    } catch {
      // Nothing staged under collections/ or unborn HEAD.
    }
    if (collectionsInHead) {
      await runGit(skillsDir, ["checkout", "HEAD", "--", COLLECTIONS_DIR_NAME]);
    }
    await runGit(skillsDir, ["clean", "-fd", "--", COLLECTIONS_DIR_NAME]);
  });
}
