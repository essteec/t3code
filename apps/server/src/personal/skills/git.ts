// @effect-diagnostics nodeBuiltinImport:off - standalone Node module shared with CLI entrypoint
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  COLLECTIONS_DIR_NAME,
  SOURCES_FILENAME,
  SYNC_LOCK_FILENAME,
  deriveMirrorFolderName,
  ensureSkillsDirectoryStructure,
  skillsRawDir,
} from "./config.ts";
import type { CuratedGitStatus, SkillSource, WatchedFileDelta } from "./types.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const MAX_DIFF_CHARS = 200_000;

export interface GitCommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

export async function runGit(
  cwd: string,
  args: ReadonlyArray<string>,
  timeoutMs = 120_000,
): Promise<GitCommandResult> {
  const { stdout, stderr } = await execFileAsync("git", [...args], {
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
  await runGit(skillsDir, ["add", ".gitignore", SOURCES_FILENAME, SYNC_LOCK_FILENAME]);
  try {
    await runGit(skillsDir, ["commit", "-m", "chore: initialize personal skills library"]);
  } catch {
    // Nothing staged or already initialized.
  }
}

export function resolveSourceMirrorDir(skillsDir: string, source: SkillSource): string {
  return NodePath.join(skillsRawDir(skillsDir), deriveMirrorFolderName(source.id, source.url));
}

export async function readHeadSha(repoDir: string): Promise<string | null> {
  if (!(await pathExists(NodePath.join(repoDir, ".git")))) {
    return null;
  }
  try {
    const { stdout } = await runGit(repoDir, ["rev-parse", "HEAD"]);
    const sha = stdout.trim();
    return sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

async function resolveRemoteTargetRef(mirrorDir: string, ref: string | null): Promise<string> {
  if (ref && ref.trim().length > 0) {
    const trimmed = ref.trim();
    try {
      const { stdout } = await runGit(mirrorDir, ["rev-parse", `refs/remotes/origin/${trimmed}`]);
      if (stdout.trim()) return stdout.trim();
    } catch {
      // Fallback to direct rev (tag or commit SHA).
    }
    const { stdout } = await runGit(mirrorDir, ["rev-parse", trimmed]);
    return stdout.trim();
  }

  try {
    const { stdout } = await runGit(mirrorDir, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    const sym = stdout.trim();
    if (sym) {
      const resolved = await runGit(mirrorDir, ["rev-parse", sym]);
      if (resolved.stdout.trim()) return resolved.stdout.trim();
    }
  } catch {
    // Fallback to FETCH_HEAD or HEAD.
  }

  try {
    const { stdout } = await runGit(mirrorDir, ["rev-parse", "FETCH_HEAD"]);
    if (stdout.trim()) return stdout.trim();
  } catch {
    // Fallback to HEAD.
  }

  const { stdout } = await runGit(mirrorDir, ["rev-parse", "HEAD"]);
  return stdout.trim();
}

export async function syncSourceMirror(
  skillsDir: string,
  source: SkillSource,
): Promise<{ readonly mirrorDir: string; readonly headSha: string }> {
  await ensureSkillsGitRepo(skillsDir);
  const mirrorDir = resolveSourceMirrorDir(skillsDir, source);
  const exists = await pathExists(NodePath.join(mirrorDir, ".git"));

  if (!exists) {
    await NodeFSP.mkdir(NodePath.dirname(mirrorDir), { recursive: true });
    const cloneArgs = ["clone", "--filter=blob:none"];
    if (source.ref && source.ref.trim().length > 0) {
      cloneArgs.push("--branch", source.ref.trim());
    }
    cloneArgs.push(source.url, mirrorDir);
    await runGit(skillsRawDir(skillsDir), cloneArgs);
    const headSha = (await readHeadSha(mirrorDir)) ?? "";
    return { mirrorDir, headSha };
  }

  await runGit(mirrorDir, ["remote", "set-url", "origin", source.url]);
  const fetchArgs = ["fetch", "--prune", "origin"];
  if (source.ref && source.ref.trim().length > 0) {
    fetchArgs.push(source.ref.trim());
  }
  await runGit(mirrorDir, fetchArgs);
  const targetSha = await resolveRemoteTargetRef(mirrorDir, source.ref);
  await runGit(mirrorDir, ["checkout", "--detach", targetSha]);
  return { mirrorDir, headSha: targetSha };
}

function normalizeWatchedPaths(watchedPaths: ReadonlyArray<string>): ReadonlyArray<string> {
  return watchedPaths
    .map((entry) =>
      entry
        .trim()
        .replace(/^\.\/+/, "")
        .replace(/^\/+/, ""),
    )
    .filter((entry) => entry.length > 0 && !entry.includes(".."));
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
  const paths = normalizeWatchedPaths(input.watchedPaths);
  const pathspec = paths.length > 0 ? ["--", ...paths] : [];

  if (input.pinnedSha === null) {
    const lsArgs = ["ls-tree", "-r", "--name-only", input.headSha, ...pathspec];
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
      "diff",
      "--no-color",
      emptyTreeSha,
      input.headSha,
      ...pathspec,
    ]);
    return {
      hasChanges: true,
      changedFiles: files,
      diff: truncateDiff(diffRes.stdout),
    };
  }

  if (input.pinnedSha === input.headSha) {
    return { hasChanges: false, changedFiles: [], diff: "" };
  }

  const nameStatusRes = await runGit(input.mirrorDir, [
    "diff",
    "--name-status",
    input.pinnedSha,
    input.headSha,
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
    "diff",
    "--no-color",
    input.pinnedSha,
    input.headSha,
    ...pathspec,
  ]);
  return {
    hasChanges: true,
    changedFiles,
    diff: truncateDiff(diffRes.stdout),
  };
}

export async function getCuratedGitStatus(skillsDir: string): Promise<CuratedGitStatus> {
  await ensureSkillsGitRepo(skillsDir);
  let branch = "main";
  try {
    const branchRes = await runGit(skillsDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (branchRes.stdout.trim()) branch = branchRes.stdout.trim();
  } catch {
    branch = "HEAD";
  }

  const statusRes = await runGit(skillsDir, ["status", "--porcelain", "-uall"]);
  const files = statusRes.stdout
    .split(/\r?\n/)
    .filter((line) => line.length >= 4)
    .map((line) => ({
      status: line.slice(0, 2).trim() || "M",
      path: line.slice(3).trim(),
    }))
    .filter((entry) => !entry.path.startsWith("raw/"));

  const diffParts: string[] = [];
  const trackedDiff = await runGit(skillsDir, ["diff", "--no-color", "HEAD"]);
  if (trackedDiff.stdout.trim().length > 0) {
    diffParts.push(trackedDiff.stdout.trimEnd());
  }

  for (const entry of files) {
    if (entry.status !== "??") continue;
    const absPath = NodePath.join(skillsDir, entry.path);
    try {
      const stat = await NodeFSP.stat(absPath);
      if (!stat.isFile()) continue;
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
  const status = await runGit(skillsDir, ["diff", "--cached", "--name-only"]);
  if (status.stdout.trim().length === 0) {
    throw new Error("No curated changes to commit.");
  }

  const commitRes = await runGit(skillsDir, ["commit", "-m", trimmed]);
  const head = (await readHeadSha(skillsDir)) ?? "";
  return { sha: head, summary: commitRes.stdout.trim() };
}

export async function revertCuratedChanges(skillsDir: string): Promise<void> {
  await ensureSkillsGitRepo(skillsDir);
  await runGit(skillsDir, [
    "checkout",
    "HEAD",
    "--",
    COLLECTIONS_DIR_NAME,
    SOURCES_FILENAME,
    SYNC_LOCK_FILENAME,
    ".gitignore",
  ]).catch(async () => {
    await runGit(skillsDir, ["checkout", "--", "."]);
  });
  await runGit(skillsDir, ["clean", "-fd", "--", COLLECTIONS_DIR_NAME]);
}
