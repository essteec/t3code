/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node state store for personal skills */
/* oxlint-disable effecttsgo/global-date -- standalone Node state store timestamps */
/* oxlint-disable effecttsgo/global-random -- temp file suffix */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isRecord, withKeyLock } from "./config.ts";
import type {
  EffectiveOverlaySnapshot,
  InstructionLayerRecord,
  ThreadSkillSelection,
} from "./types.ts";

const PERSONAL_SKILLS_STATE_SUBDIR = "personal-skills";
const SELECTIONS_FILE = "thread-selections.json";
const OVERLAYS_SUBDIR = "overlays";
const MAX_OVERLAY_SNAPSHOTS_PER_THREAD = 25;

function stateFilePath(stateDir: string, fileName: string): string {
  return NodePath.join(stateDir, PERSONAL_SKILLS_STATE_SUBDIR, fileName);
}

function threadOverlayFilePath(stateDir: string, threadId: string): string {
  const hash = NodeCrypto.createHash("sha256").update(threadId).digest("hex").slice(0, 24);
  return NodePath.join(stateDir, PERSONAL_SKILLS_STATE_SUBDIR, OVERLAYS_SUBDIR, `${hash}.json`);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function readJsonFileStrict<T>(filePath: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await NodeFSP.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(
      `Refusing to overwrite corrupt JSON file "${filePath}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function writeJsonFileAtomic(filePath: string, payload: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await NodeFSP.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await NodeFSP.rename(tempPath, filePath);
  } catch (error) {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function normalizeSelectionRecord(threadId: string, raw: unknown): ThreadSkillSelection | null {
  if (!isRecord(raw)) return null;
  const rawAgentId =
    typeof raw.agentId === "string" && raw.agentId.trim().length > 0
      ? raw.agentId.trim()
      : typeof raw.profileId === "string" && raw.profileId.trim().length > 0
        ? raw.profileId.trim()
        : null;
  const skillSets = Array.isArray(raw.skillSets)
    ? [
        ...new Set(
          raw.skillSets
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter((item) => item.length > 0),
        ),
      ]
    : [];
  const skillSetsCustomized = raw.skillSetsCustomized === true;
  return {
    threadId,
    agentId: rawAgentId,
    skillSets,
    skillSetsCustomized,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

function normalizeLayerRecord(raw: unknown): InstructionLayerRecord | null {
  if (!isRecord(raw)) return null;
  const rawLayer = raw.layer;
  const layer: InstructionLayerRecord["layer"] =
    rawLayer === "global" || rawLayer === "workspace" || rawLayer === "skill-set"
      ? rawLayer
      : "agent";
  return {
    layer,
    label: typeof raw.label === "string" ? raw.label : "",
    sourcePath: typeof raw.sourcePath === "string" ? raw.sourcePath : null,
    length: typeof raw.length === "number" ? raw.length : 0,
  };
}

function normalizeOverlaySnapshot(raw: unknown): EffectiveOverlaySnapshot | null {
  if (!isRecord(raw) || typeof raw.overlayId !== "string" || typeof raw.threadId !== "string") {
    return null;
  }
  const agentId =
    typeof raw.agentId === "string"
      ? raw.agentId
      : typeof raw.profileId === "string"
        ? raw.profileId
        : null;
  const agentName =
    typeof raw.agentName === "string"
      ? raw.agentName
      : typeof raw.profileName === "string"
        ? raw.profileName
        : null;
  const agentDefaultSkillSets = Array.isArray(raw.agentDefaultSkillSets)
    ? raw.agentDefaultSkillSets.filter((item): item is string => typeof item === "string")
    : [];
  const skillSets = Array.isArray(raw.skillSets)
    ? raw.skillSets.filter((item): item is string => typeof item === "string")
    : [];
  const skills = Array.isArray(raw.skills)
    ? raw.skills
        .filter((entry): entry is Record<string, unknown> => isRecord(entry))
        .map((entry) => ({
          name: typeof entry.name === "string" ? entry.name : "",
          skillSet: typeof entry.skillSet === "string" ? entry.skillSet : "",
          sourceDir: typeof entry.sourceDir === "string" ? entry.sourceDir : "",
        }))
    : [];
  const instructionLayers = Array.isArray(raw.instructionLayers)
    ? raw.instructionLayers
        .map(normalizeLayerRecord)
        .filter((entry): entry is InstructionLayerRecord => entry !== null)
    : [];
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((item): item is string => typeof item === "string")
    : [];

  return {
    overlayId: raw.overlayId,
    threadId: raw.threadId,
    providerSessionId: typeof raw.providerSessionId === "string" ? raw.providerSessionId : "",
    driver: typeof raw.driver === "string" ? raw.driver : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    agentId,
    agentName,
    agentDefaultSkillSets,
    skillSets,
    skills,
    instructionLayers,
    renderedInstructions:
      typeof raw.renderedInstructions === "string" ? raw.renderedInstructions : "",
    workspaceDir: typeof raw.workspaceDir === "string" ? raw.workspaceDir : null,
    warnings,
  };
}

export async function getThreadSelection(
  stateDir: string,
  threadId: string,
): Promise<ThreadSkillSelection | null> {
  const map = await readJsonFile<Record<string, unknown>>(
    stateFilePath(stateDir, SELECTIONS_FILE),
    {},
  );
  if (!isRecord(map) || !Object.hasOwn(map, threadId)) {
    return null;
  }
  return normalizeSelectionRecord(threadId, map[threadId]);
}

export async function setThreadSelection(
  stateDir: string,
  input: {
    readonly threadId: string;
    readonly agentId: string | null;
    readonly skillSets: ReadonlyArray<string>;
    readonly skillSetsCustomized?: boolean;
  },
): Promise<ThreadSkillSelection> {
  const filePath = stateFilePath(stateDir, SELECTIONS_FILE);
  return withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
    const rawMap = await readJsonFileStrict<unknown>(filePath, {});
    if (!isRecord(rawMap)) {
      throw new Error(`Refusing to overwrite corrupt JSON file "${filePath}": expected an object.`);
    }
    const map: Record<string, unknown> = Object.assign(
      Object.create(null) as Record<string, unknown>,
      rawMap,
    );
    const agentId = input.agentId?.trim() ? input.agentId.trim() : null;
    const skillSets = [
      ...new Set(input.skillSets.map((s) => s.trim()).filter((s) => s.length > 0)),
    ];
    const selection: ThreadSkillSelection = {
      threadId: input.threadId,
      agentId,
      skillSets,
      skillSetsCustomized: input.skillSetsCustomized === true,
      updatedAt: new Date().toISOString(),
    };

    if (selection.agentId === null && selection.skillSets.length === 0) {
      delete map[input.threadId];
    } else {
      map[input.threadId] = selection;
    }

    await writeJsonFileAtomic(filePath, map);
    return selection;
  });
}

export async function recordEffectiveOverlaySnapshot(
  stateDir: string,
  snapshot: EffectiveOverlaySnapshot,
): Promise<void> {
  const filePath = threadOverlayFilePath(stateDir, snapshot.threadId);
  await withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
    const existing = await readJsonFileStrict<unknown>(filePath, []);
    if (!Array.isArray(existing)) {
      throw new Error(`Refusing to overwrite corrupt JSON file "${filePath}": expected an array.`);
    }
    const next = [snapshot, ...existing].slice(0, MAX_OVERLAY_SNAPSHOTS_PER_THREAD);
    await writeJsonFileAtomic(filePath, next);
  });
}

export async function listEffectiveOverlaySnapshots(
  stateDir: string,
  threadId: string,
): Promise<ReadonlyArray<EffectiveOverlaySnapshot>> {
  const list = await readJsonFile<Array<unknown>>(threadOverlayFilePath(stateDir, threadId), []);
  if (!Array.isArray(list)) return [];
  return list
    .map(normalizeOverlaySnapshot)
    .filter((entry): entry is EffectiveOverlaySnapshot => entry !== null);
}
