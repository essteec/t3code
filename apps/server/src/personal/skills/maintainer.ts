/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node runner for locked Skill Maintainer */
/* oxlint-disable effecttsgo/global-date -- standalone Node runner timing */
/* oxlint-disable effecttsgo/global-timers -- standalone Node process timeout and SIGKILL grace timer */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { isRecord } from "./config.ts";
import { ensureSkillsGitRepo } from "./git.ts";
import type { MaintainerCliDescriptor, PersonalMaintainerCli } from "./types.ts";

const MODEL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const DEFAULT_MAINTAINER_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_CHARS_PER_STREAM = 2 * 1024 * 1024;
const KILL_GRACE_MS = 3_000;

const activeMaintainerDirs = new Set<string>();

export const LOCKED_MAINTAINER_INSTRUCTIONS = `You are the built-in Skill Maintainer for the personal Skills Library.

HARD SCOPE & CONTRACT (NON-EDITABLE):
1. Working directory is strictly the personal Skills Library root (skillsDir). Never read, modify, or write files outside this directory.
2. Never edit files inside raw/: raw/ holds read-only upstream git mirrors.
3. Curate skills strictly inside collections/<skill-set-name>/:
   - collections/<skill-set-name>/skills/<skill-name>/SKILL.md (plus optional supporting files)
   - collections/<skill-set-name>/SOURCES.md (provenance log)
   - collections/<skill-set-name>/rules.md (optional always-on instructions injected when mounted)
4. Provenance discipline: whenever you add, update, merge, or remove a skill, update collections/<skill-set-name>/SOURCES.md clearly marking each skill as either:
   - **Tracked (verbatim):** copied verbatim from raw/<mirror>/<path> at commit <sha>
   - **Synthesized (distilled):** adapted/merged from one or more sources (list source mirror paths + commits)
5. Never run git commit, git push, or git reset. Leave all curation edits as clean uncommitted working-tree changes so the human can review the diff and Commit or Revert from the Skills page.
6. Keep curated skills concise, well-structured, and free of duplicate skill names across sets.`;

export const MAINTAINER_CLI_DESCRIPTORS: ReadonlyArray<MaintainerCliDescriptor> = [
  {
    id: "claude-code",
    label: "Claude Code",
    sandboxed: false,
    defaultModelHint: "claude-sonnet-4-5",
  },
  {
    id: "codex",
    label: "Codex",
    sandboxed: true,
    defaultModelHint: "gpt-5.3-codex",
  },
  {
    id: "agy",
    label: "Antigravity (agy)",
    sandboxed: false,
    defaultModelHint: "gemini-2.5-pro",
  },
  {
    id: "opencode",
    label: "OpenCode",
    sandboxed: false,
    defaultModelHint: "anthropic/claude-sonnet-4-5",
  },
  {
    id: "pi",
    label: "Pi",
    sandboxed: false,
    defaultModelHint: "claude-sonnet-4-5",
  },
];

export function isSupportedMaintainerCli(value: unknown): value is PersonalMaintainerCli {
  return (
    typeof value === "string" &&
    MAINTAINER_CLI_DESCRIPTORS.some((descriptor) => descriptor.id === value)
  );
}

export interface MaintainerRunRequest {
  readonly cli: PersonalMaintainerCli;
  readonly model?: string | null;
  readonly prompt: string;
  readonly timeoutMs?: number;
}

export interface MaintainerRunResult {
  readonly cli: PersonalMaintainerCli;
  readonly model: string | null;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}

export interface MaintainerLaunchSpec {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cleanup: () => Promise<void>;
}

function validateModel(rawModel: string | null | undefined): string | null {
  const trimmed = rawModel?.trim() || "";
  if (trimmed.length === 0) {
    return null;
  }
  if (!MODEL_NAME_PATTERN.test(trimmed)) {
    throw new Error(`Invalid model identifier: "${rawModel}".`);
  }
  return trimmed;
}

function mergeOpenCodeConfigContent(
  existingRaw: string | undefined,
  instructionFile: string,
): string {
  let parsed: Record<string, unknown> = {};
  if (existingRaw) {
    try {
      const candidate: unknown = JSON.parse(existingRaw);
      if (isRecord(candidate)) {
        parsed = { ...candidate };
      }
    } catch {
      parsed = {};
    }
  }
  const existingInstructions = Array.isArray(parsed.instructions)
    ? parsed.instructions.filter((entry): entry is string => typeof entry === "string")
    : [];
  parsed.instructions = [...existingInstructions, instructionFile];
  return JSON.stringify(parsed);
}

/**
 * Builds the CLI command for the locked Skill Maintainer.
 * Scope (skillsDir) and system instructions are strictly fixed server-side and cannot be overridden.
 */
export async function buildMaintainerLaunchSpec(
  skillsDir: string,
  request: MaintainerRunRequest,
): Promise<MaintainerLaunchSpec> {
  const trimmedPrompt = request.prompt.trim();
  if (trimmedPrompt.length === 0) {
    throw new Error("Maintainer prompt must not be empty.");
  }
  const model = validateModel(request.model);
  const tempDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-maintainer-"));
  const promptFile = NodePath.join(tempDir, "maintainer-instructions.md");
  await NodeFSP.writeFile(promptFile, `${LOCKED_MAINTAINER_INSTRUCTIONS}\n`, "utf8");
  const cleanup = async () => {
    await NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  };

  const baseEnv: NodeJS.ProcessEnv = {
    ...globalThis.process?.env,
    UNIFY_SKILLS_DIR: skillsDir,
  };

  switch (request.cli) {
    case "claude-code": {
      const args = ["--append-system-prompt-file", promptFile, "--permission-mode", "acceptEdits"];
      if (model) args.push("--model", model);
      args.push("-p", "--", trimmedPrompt);
      return { command: "claude", args, env: baseEnv, cleanup };
    }
    case "codex": {
      const combinedPrompt = `${LOCKED_MAINTAINER_INSTRUCTIONS}\n\n---\nUSER CURATION REQUEST:\n${trimmedPrompt}`;
      const args = ["exec", "--sandbox", "workspace-write", "--cd", skillsDir];
      if (model) args.push("--model", model);
      args.push("--", combinedPrompt);
      return { command: "codex", args, env: baseEnv, cleanup };
    }
    case "agy": {
      const combinedPrompt = `${LOCKED_MAINTAINER_INSTRUCTIONS}\n\n---\nUSER CURATION REQUEST:\n${trimmedPrompt}`;
      const args = ["-p", combinedPrompt];
      if (model) args.push("--model", model);
      return { command: "agy", args, env: baseEnv, cleanup };
    }
    case "opencode": {
      const args = ["run"];
      if (model) args.push("--model", model);
      args.push("--", trimmedPrompt);
      return {
        command: "opencode",
        args,
        env: {
          ...baseEnv,
          OPENCODE_CONFIG_CONTENT: mergeOpenCodeConfigContent(
            baseEnv.OPENCODE_CONFIG_CONTENT,
            promptFile,
          ),
        },
        cleanup,
      };
    }
    case "pi": {
      const args = ["-p", "--append-system-prompt", promptFile];
      if (model) args.push("--model", model);
      args.push("--", trimmedPrompt);
      return { command: "pi", args, env: baseEnv, cleanup };
    }
  }
}

function terminateChildGroup(child: NodeChildProcess.ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    child.kill("SIGTERM");
    return;
  }
  try {
    globalThis.process.kill(-pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  const timer = globalThis.setTimeout(() => {
    try {
      globalThis.process.kill(-pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }, KILL_GRACE_MS);
  timer.unref();
}

function appendCapped(current: { text: string; truncated: boolean }, chunk: string): void {
  if (current.truncated) return;
  const remaining = MAX_OUTPUT_CHARS_PER_STREAM - current.text.length;
  if (chunk.length <= remaining) {
    current.text += chunk;
  } else {
    current.text += `${chunk.slice(0, Math.max(0, remaining))}\n... [output truncated at ${MAX_OUTPUT_CHARS_PER_STREAM} characters]`;
    current.truncated = true;
  }
}

export async function runLockedMaintainer(
  skillsDir: string,
  request: MaintainerRunRequest,
  onChunk?: (chunk: { readonly stream: "stdout" | "stderr"; readonly text: string }) => void,
  signal?: AbortSignal,
): Promise<MaintainerRunResult> {
  const lockKey = NodePath.resolve(skillsDir);
  if (activeMaintainerDirs.has(lockKey)) {
    throw new Error("A Skill Maintainer run is already in progress for this skills directory.");
  }
  activeMaintainerDirs.add(lockKey);

  try {
    await ensureSkillsGitRepo(skillsDir);
    const spec = await buildMaintainerLaunchSpec(skillsDir, request);
    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_MAINTAINER_TIMEOUT_MS;

    try {
      return await new Promise<MaintainerRunResult>((resolve, reject) => {
        const child = NodeChildProcess.spawn(spec.command, [...spec.args], {
          cwd: skillsDir,
          env: spec.env,
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });

        const stdoutBuf = { text: "", truncated: false };
        const stderrBuf = { text: "", truncated: false };
        let settled = false;
        let timedOut = false;

        const onAbort = () => {
          terminateChildGroup(child);
        };

        const timeoutTimer = globalThis.setTimeout(() => {
          timedOut = true;
          terminateChildGroup(child);
        }, timeoutMs);
        timeoutTimer.unref();

        const cleanupListeners = () => {
          globalThis.clearTimeout(timeoutTimer);
          signal?.removeEventListener("abort", onAbort);
        };

        if (signal) {
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        }

        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          appendCapped(stdoutBuf, chunk);
          onChunk?.({ stream: "stdout", text: chunk });
        });

        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk: string) => {
          appendCapped(stderrBuf, chunk);
          onChunk?.({ stream: "stderr", text: chunk });
        });

        child.on("error", (error) => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          reject(
            new Error(`Failed to launch Skill Maintainer CLI "${spec.command}": ${error.message}`),
          );
        });

        child.on("close", (code) => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          if (timedOut) {
            appendCapped(
              stderrBuf,
              `\nSkill Maintainer timed out after ${Math.round(timeoutMs / 1000)}s.`,
            );
          }
          resolve({
            cli: request.cli,
            model: request.model?.trim() || null,
            exitCode: timedOut ? 124 : (code ?? 1),
            stdout: stdoutBuf.text,
            stderr: stderrBuf.text,
            durationMs: Date.now() - startedAt,
          });
        });
      });
    } finally {
      await spec.cleanup();
    }
  } finally {
    activeMaintainerDirs.delete(lockKey);
  }
}
