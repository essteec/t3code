// @effect-diagnostics nodeBuiltinImport:off - standalone Node runner for locked Skill Maintainer
// @effect-diagnostics globalDate:off - standalone Node runner timing
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ensureSkillsGitRepo } from "./git.ts";
import type { MaintainerCliDescriptor, PersonalMaintainerCli } from "./types.ts";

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
    sandboxed: true,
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
    sandboxed: true,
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
  const model = request.model?.trim() || null;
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
      const args = [
        "-p",
        trimmedPrompt,
        "--append-system-prompt-file",
        promptFile,
        "--permission-mode",
        "acceptEdits",
      ];
      if (model) args.push("--model", model);
      return { command: "claude", args, env: baseEnv, cleanup };
    }
    case "codex": {
      const combinedPrompt = `${LOCKED_MAINTAINER_INSTRUCTIONS}\n\n---\nUSER CURATION REQUEST:\n${trimmedPrompt}`;
      const args = ["exec", "--sandbox", "workspace-write", "--cd", skillsDir];
      if (model) args.push("--model", model);
      args.push(combinedPrompt);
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
      args.push(trimmedPrompt);
      return {
        command: "opencode",
        args,
        env: {
          ...baseEnv,
          OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: [promptFile] }),
        },
        cleanup,
      };
    }
    case "pi": {
      const args = ["-p", "--append-system-prompt", promptFile];
      if (model) args.push("--model", model);
      args.push(trimmedPrompt);
      return { command: "pi", args, env: baseEnv, cleanup };
    }
  }
}

export async function runLockedMaintainer(
  skillsDir: string,
  request: MaintainerRunRequest,
  onChunk?: (chunk: { readonly stream: "stdout" | "stderr"; readonly text: string }) => void,
  signal?: AbortSignal,
): Promise<MaintainerRunResult> {
  await ensureSkillsGitRepo(skillsDir);
  const spec = await buildMaintainerLaunchSpec(skillsDir, request);
  const startedAt = Date.now();

  try {
    return await new Promise<MaintainerRunResult>((resolve, reject) => {
      const child = NodeChildProcess.spawn(spec.command, [...spec.args], {
        cwd: skillsDir,
        env: spec.env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let settled = false;

      const onAbort = () => {
        if (!child.killed) {
          child.kill("SIGTERM");
        }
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
        stdout += chunk;
        onChunk?.({ stream: "stdout", text: chunk });
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        onChunk?.({ stream: "stderr", text: chunk });
      });

      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        reject(
          new Error(`Failed to launch Skill Maintainer CLI "${spec.command}": ${error.message}`),
        );
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve({
          cli: request.cli,
          model: request.model?.trim() || null,
          exitCode: code ?? 1,
          stdout,
          stderr,
          durationMs: Date.now() - startedAt,
        });
      });
    });
  } finally {
    await spec.cleanup();
  }
}
