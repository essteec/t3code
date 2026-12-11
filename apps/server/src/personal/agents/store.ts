/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for personal agents storage */
/* oxlint-disable effecttsgo/global-date -- standalone Node file timestamps */
/* oxlint-disable effecttsgo/global-random -- temp file suffix */
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { isRealPathInsideDir, isRecord, sanitizeSlug, withKeyLock } from "../skills/config.ts";
import {
  PERSONAL_AGENT_RUNTIME_MODES,
  PERSONAL_AGENT_WORKSPACE_MODES,
  type AgentValidationIssue,
  type AgentsSnapshot,
  type PersonalAgent,
  type PersonalAgentRuntimeMode,
  type PersonalAgentWorkspaceMode,
  type SavePersonalAgentInput,
} from "./types.ts";

const FRONTMATTER_REGEX = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const EMPTY_FRONTMATTER_REGEX = /^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)/;
const PROVIDER_SLUG_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SKILL_SET_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function isValidRuntimeMode(value: unknown): value is PersonalAgentRuntimeMode {
  return (
    typeof value === "string" &&
    (PERSONAL_AGENT_RUNTIME_MODES as ReadonlyArray<string>).includes(value)
  );
}

export function isValidWorkspaceMode(value: unknown): value is PersonalAgentWorkspaceMode {
  return (
    typeof value === "string" &&
    (PERSONAL_AGENT_WORKSPACE_MODES as ReadonlyArray<string>).includes(value)
  );
}

function normalizeOptionalProvider(value: unknown): {
  readonly ok: boolean;
  readonly value: string | null;
  readonly error?: string;
} {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, value: null, error: 'Field "provider" must be a string.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (!PROVIDER_SLUG_PATTERN.test(trimmed)) {
    return {
      ok: false,
      value: null,
      error: `Invalid provider "${trimmed}". Expected an alphanumeric slug (e.g. claude-code, codex, opencode, agy, pi).`,
    };
  }
  return { ok: true, value: trimmed };
}

function normalizeOptionalModel(value: unknown): {
  readonly ok: boolean;
  readonly value: string | null;
  readonly error?: string;
} {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, value: null, error: 'Field "model" must be a string.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (trimmed.startsWith("-") || /[\r\n\0]/.test(trimmed) || trimmed.length > 200) {
    return { ok: false, value: null, error: `Invalid model "${trimmed}".` };
  }
  return { ok: true, value: trimmed };
}

function normalizeSkillSets(value: unknown): {
  readonly ok: boolean;
  readonly value: ReadonlyArray<string>;
  readonly error?: string;
} {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return {
      ok: false,
      value: [],
      error: 'Field "skill_sets" must be a YAML list of Skill Set names.',
    };
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") {
      return { ok: false, value: [], error: 'Field "skill_sets" entries must all be strings.' };
    }
    const trimmed = item.trim();
    if (trimmed.length === 0) continue;
    if (!SKILL_SET_NAME_PATTERN.test(trimmed) || trimmed.includes("..")) {
      return { ok: false, value: [], error: `Invalid Skill Set name "${trimmed}" in skill_sets.` };
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  return { ok: true, value: normalized };
}

function parsePersonalAgentMarkdown(input: {
  readonly id: string;
  readonly filePath: string;
  readonly raw: string;
  readonly updatedAt: string;
}):
  | { readonly ok: true; readonly agent: PersonalAgent }
  | { readonly ok: false; readonly issue: AgentValidationIssue } {
  const text = input.raw.startsWith("\uFEFF") ? input.raw.slice(1) : input.raw;
  const match = text.match(FRONTMATTER_REGEX);

  let yamlText = "";
  let body = "";
  if (match) {
    yamlText = match[1] ?? "";
    body = text.slice(match[0].length).trim();
  } else if (EMPTY_FRONTMATTER_REGEX.test(text)) {
    return {
      ok: false,
      issue: {
        file: input.filePath,
        message: 'Agent frontmatter is empty; required field "name" is missing.',
      },
    };
  } else {
    return {
      ok: false,
      issue: {
        file: input.filePath,
        message: 'Missing YAML frontmatter delimited by "---" with required "name" field.',
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch (error) {
    return {
      ok: false,
      issue: {
        file: input.filePath,
        message: `Malformed YAML frontmatter: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      issue: {
        file: input.filePath,
        message: "YAML frontmatter must be a mapping of agent fields.",
      },
    };
  }

  const rawName = parsed.name;
  if (typeof rawName !== "string" || rawName.trim().length === 0 || /[\r\n\0]/.test(rawName)) {
    return {
      ok: false,
      issue: {
        file: input.filePath,
        message: 'Agent frontmatter requires a non-empty single-line "name" field.',
      },
    };
  }

  const rawDescription = parsed.description;
  if (
    rawDescription !== undefined &&
    rawDescription !== null &&
    typeof rawDescription !== "string"
  ) {
    return {
      ok: false,
      issue: { file: input.filePath, message: 'Field "description" must be a string.' },
    };
  }

  const skillSetsResult = normalizeSkillSets(parsed.skill_sets);
  if (!skillSetsResult.ok) {
    return {
      ok: false,
      issue: { file: input.filePath, message: skillSetsResult.error ?? "Invalid skill_sets." },
    };
  }

  let runtimeMode: PersonalAgentRuntimeMode | null = null;
  if (
    parsed.runtime_mode !== undefined &&
    parsed.runtime_mode !== null &&
    parsed.runtime_mode !== ""
  ) {
    if (!isValidRuntimeMode(parsed.runtime_mode)) {
      return {
        ok: false,
        issue: {
          file: input.filePath,
          message: `Invalid runtime_mode "${String(parsed.runtime_mode)}". Expected one of: ${PERSONAL_AGENT_RUNTIME_MODES.join(", ")}.`,
        },
      };
    }
    runtimeMode = parsed.runtime_mode;
  }

  let workspaceMode: PersonalAgentWorkspaceMode | null = null;
  if (
    parsed.workspace_mode !== undefined &&
    parsed.workspace_mode !== null &&
    parsed.workspace_mode !== ""
  ) {
    if (!isValidWorkspaceMode(parsed.workspace_mode)) {
      return {
        ok: false,
        issue: {
          file: input.filePath,
          message: `Invalid workspace_mode "${String(parsed.workspace_mode)}". Expected one of: ${PERSONAL_AGENT_WORKSPACE_MODES.join(", ")}.`,
        },
      };
    }
    workspaceMode = parsed.workspace_mode;
  }

  const providerResult = normalizeOptionalProvider(parsed.provider);
  if (!providerResult.ok) {
    return {
      ok: false,
      issue: { file: input.filePath, message: providerResult.error ?? "Invalid provider." },
    };
  }

  const modelResult = normalizeOptionalModel(parsed.model);
  if (!modelResult.ok) {
    return {
      ok: false,
      issue: { file: input.filePath, message: modelResult.error ?? "Invalid model." },
    };
  }

  return {
    ok: true,
    agent: {
      id: input.id,
      name: rawName.trim(),
      description: typeof rawDescription === "string" ? rawDescription.trim() : "",
      skillSets: skillSetsResult.value,
      runtimeMode,
      workspaceMode,
      provider: providerResult.value,
      model: modelResult.value,
      roleInstructions: body,
      filePath: input.filePath,
      updatedAt: input.updatedAt,
    },
  };
}

export function serializePersonalAgentMarkdown(agent: {
  readonly name: string;
  readonly description: string;
  readonly skillSets: ReadonlyArray<string>;
  readonly runtimeMode: PersonalAgentRuntimeMode | null;
  readonly workspaceMode: PersonalAgentWorkspaceMode | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly roleInstructions: string;
}): string {
  const frontmatter: Record<string, unknown> = {
    name: agent.name,
  };
  if (agent.description.length > 0) {
    frontmatter.description = agent.description;
  }
  if (agent.skillSets.length > 0) {
    frontmatter.skill_sets = [...agent.skillSets];
  }
  if (agent.runtimeMode !== null) {
    frontmatter.runtime_mode = agent.runtimeMode;
  }
  if (agent.workspaceMode !== null) {
    frontmatter.workspace_mode = agent.workspaceMode;
  }
  if (agent.provider !== null) {
    frontmatter.provider = agent.provider;
  }
  if (agent.model !== null) {
    frontmatter.model = agent.model;
  }

  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 });
  const body = agent.roleInstructions.trim();
  if (body.length === 0) {
    return `---\n${yaml}---\n`;
  }
  return `---\n${yaml}---\n\n${body}\n`;
}

async function writeTextFileAtomic(filePath: string, content: string): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await NodeFSP.writeFile(tempPath, content, "utf8");
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function readContainedAgentFile(
  agentsDir: string,
  id: string,
  filePath: string,
): Promise<
  | { readonly ok: true; readonly agent: PersonalAgent }
  | { readonly ok: false; readonly issue: AgentValidationIssue }
> {
  if (!(await isRealPathInsideDir(agentsDir, filePath))) {
    return {
      ok: false,
      issue: {
        file: filePath,
        message: `Agent file "${id}.md" resolves outside ${agentsDir} via symlink and was skipped.`,
      },
    };
  }

  try {
    const stat = await NodeFSP.stat(filePath);
    if (!stat.isFile()) {
      return {
        ok: false,
        issue: {
          file: filePath,
          message: `Agent entry "${id}.md" is not a regular file.`,
        },
      };
    }
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return parsePersonalAgentMarkdown({
      id,
      filePath,
      raw,
      updatedAt: stat.mtime.toISOString(),
    });
  } catch (error) {
    return {
      ok: false,
      issue: {
        file: filePath,
        message: `Could not read agent file: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}

export async function listAgentsSnapshot(agentsDir: string): Promise<AgentsSnapshot> {
  let entries: Array<NodeFS.Dirent>;
  try {
    entries = await NodeFSP.readdir(agentsDir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { agentsDir, agents: [], issues: [] };
    }
    return {
      agentsDir,
      agents: [],
      issues: [
        {
          file: agentsDir,
          message: `Unable to read agents directory: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  const agents: PersonalAgent[] = [];
  const issues: AgentValidationIssue[] = [];

  const mdEntries = entries
    .filter((entry) => !entry.name.startsWith(".") && entry.name.endsWith(".md"))
    .toSorted((a, b) => a.name.localeCompare(b.name));

  for (const entry of mdEntries) {
    const filePath = NodePath.join(agentsDir, entry.name);
    const rawId = entry.name.slice(0, -3);
    const sanitized = sanitizeSlug(rawId);
    if (sanitized.length === 0 || sanitized !== rawId) {
      issues.push({
        file: filePath,
        message: `Invalid agent filename "${entry.name}". Use lowercase letters, digits, ".", "_", or "-" (e.g. "${sanitized || "my-agent"}.md").`,
      });
      continue;
    }

    const result = await readContainedAgentFile(agentsDir, rawId, filePath);
    if (result.ok) {
      agents.push(result.agent);
    } else {
      issues.push(result.issue);
    }
  }

  return { agentsDir, agents, issues };
}

export async function getAgentById(
  agentsDir: string,
  agentId: string,
): Promise<{
  readonly agent: PersonalAgent | null;
  readonly issue: AgentValidationIssue | null;
}> {
  const sanitized = sanitizeSlug(agentId);
  if (sanitized.length === 0 || sanitized !== agentId) {
    return {
      agent: null,
      issue: { file: agentsDir, message: `Invalid agent ID "${agentId}".` },
    };
  }
  const filePath = NodePath.join(agentsDir, `${sanitized}.md`);
  try {
    await NodeFSP.lstat(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { agent: null, issue: null };
    }
    return {
      agent: null,
      issue: {
        file: filePath,
        message: `Unable to access agent "${agentId}": ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }

  const result = await readContainedAgentFile(agentsDir, sanitized, filePath);
  if (result.ok) {
    return { agent: result.agent, issue: null };
  }
  return { agent: null, issue: result.issue };
}

export async function saveAgent(
  agentsDir: string,
  input: SavePersonalAgentInput,
): Promise<PersonalAgent> {
  return withKeyLock(`agents:${NodePath.resolve(agentsDir)}`, async () => {
    const name = input.name.trim();
    if (name.length === 0 || /[\r\n\0]/.test(name)) {
      throw new Error("Agent name is required and must be a single line.");
    }

    const rawIdInput = input.id?.trim();
    const id = rawIdInput ? sanitizeSlug(rawIdInput) : sanitizeSlug(name);
    if (id.length === 0) {
      throw new Error("Agent ID/name must contain alphanumeric characters.");
    }
    if (rawIdInput && id !== rawIdInput) {
      throw new Error(
        `Invalid agent ID "${rawIdInput}". Use lowercase letters, digits, ".", "_", or "-".`,
      );
    }

    const description = input.description?.trim() ?? "";
    const skillSetsResult = normalizeSkillSets(input.skillSets ?? []);
    if (!skillSetsResult.ok) {
      throw new Error(skillSetsResult.error ?? "Invalid skillSets.");
    }

    let runtimeMode: PersonalAgentRuntimeMode | null = null;
    if (input.runtimeMode !== undefined && input.runtimeMode !== null) {
      if (!isValidRuntimeMode(input.runtimeMode)) {
        throw new Error(
          `Invalid runtimeMode "${String(input.runtimeMode)}". Expected one of: ${PERSONAL_AGENT_RUNTIME_MODES.join(", ")}.`,
        );
      }
      runtimeMode = input.runtimeMode;
    }

    let workspaceMode: PersonalAgentWorkspaceMode | null = null;
    if (input.workspaceMode !== undefined && input.workspaceMode !== null) {
      if (!isValidWorkspaceMode(input.workspaceMode)) {
        throw new Error(
          `Invalid workspaceMode "${String(input.workspaceMode)}". Expected one of: ${PERSONAL_AGENT_WORKSPACE_MODES.join(", ")}.`,
        );
      }
      workspaceMode = input.workspaceMode;
    }

    const providerResult = normalizeOptionalProvider(input.provider);
    if (!providerResult.ok) {
      throw new Error(providerResult.error ?? "Invalid provider.");
    }

    const modelResult = normalizeOptionalModel(input.model);
    if (!modelResult.ok) {
      throw new Error(modelResult.error ?? "Invalid model.");
    }

    const roleInstructions = input.roleInstructions?.trim() ?? "";
    const filePath = NodePath.join(agentsDir, `${id}.md`);

    const existingStat = await NodeFSP.lstat(filePath).catch(() => null);
    if (existingStat !== null) {
      if (input.mode === "create") {
        throw new Error(`Agent "${id}" already exists.`);
      }
      if (existingStat.isSymbolicLink()) {
        throw new Error(`Refusing to overwrite symlinked agent file "${id}.md".`);
      }
      if (!existingStat.isFile()) {
        throw new Error(`Target path "${id}.md" is not a regular file.`);
      }
    }

    const markdown = serializePersonalAgentMarkdown({
      name,
      description,
      skillSets: skillSetsResult.value,
      runtimeMode,
      workspaceMode,
      provider: providerResult.value,
      model: modelResult.value,
      roleInstructions,
    });

    await writeTextFileAtomic(filePath, markdown);
    const stat = await NodeFSP.stat(filePath);

    return {
      id,
      name,
      description,
      skillSets: skillSetsResult.value,
      runtimeMode,
      workspaceMode,
      provider: providerResult.value,
      model: modelResult.value,
      roleInstructions,
      filePath,
      updatedAt: stat.mtime.toISOString(),
    };
  });
}

export async function deleteAgent(agentsDir: string, agentId: string): Promise<boolean> {
  return withKeyLock(`agents:${NodePath.resolve(agentsDir)}`, async () => {
    const sanitized = sanitizeSlug(agentId);
    if (sanitized.length === 0 || sanitized !== agentId) {
      throw new Error(`Invalid agent ID "${agentId}".`);
    }

    const filePath = NodePath.join(agentsDir, `${sanitized}.md`);
    const existingStat = await NodeFSP.lstat(filePath).catch((error) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null;
      throw error;
    });
    if (existingStat === null) {
      return false;
    }
    if (existingStat.isSymbolicLink()) {
      throw new Error(`Refusing to delete symlinked agent file "${sanitized}.md".`);
    }
    if (!existingStat.isFile()) {
      throw new Error(`Target "${sanitized}.md" is not a regular file.`);
    }

    await NodeFSP.unlink(filePath);
    return true;
  });
}
