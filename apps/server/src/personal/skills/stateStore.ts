// @effect-diagnostics nodeBuiltinImport:off - standalone Node state store for personal skills
// @effect-diagnostics globalDate:off - standalone Node state store timestamps
// @effect-diagnostics globalRandom:off - temp file suffix
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { sanitizeSlug } from "./config.ts";
import type {
  AgentProfile,
  EffectiveOverlaySnapshot,
  PersonalMaintainerCli,
  ThreadSkillSelection,
} from "./types.ts";

const PERSONAL_SKILLS_STATE_SUBDIR = "personal-skills";
const PROFILES_FILE = "profiles.json";
const SELECTIONS_FILE = "thread-selections.json";
const OVERLAYS_FILE = "effective-overlays.json";
const MAX_OVERLAY_SNAPSHOTS_PER_THREAD = 25;

function stateFilePath(stateDir: string, fileName: string): string {
  return NodePath.join(stateDir, PERSONAL_SKILLS_STATE_SUBDIR, fileName);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFileAtomic(filePath: string, payload: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await NodeFSP.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  await NodeFSP.rename(tempPath, filePath);
}

export async function listProfiles(stateDir: string): Promise<ReadonlyArray<AgentProfile>> {
  const profiles = await readJsonFile<Array<AgentProfile>>(
    stateFilePath(stateDir, PROFILES_FILE),
    [],
  );
  return Array.isArray(profiles) ? profiles : [];
}

export async function upsertProfile(
  stateDir: string,
  input: {
    readonly id?: string;
    readonly name: string;
    readonly description?: string;
    readonly defaultCli?: PersonalMaintainerCli | null;
    readonly defaultModel?: string | null;
    readonly skillSets: ReadonlyArray<string>;
    readonly roleInstructions?: string;
  },
): Promise<AgentProfile> {
  const name = input.name.trim();
  if (name.length === 0) {
    throw new Error("Profile name is required.");
  }
  const id = sanitizeSlug(input.id?.trim() || name);
  if (id.length === 0) {
    throw new Error("Profile ID must contain alphanumeric characters.");
  }

  const profiles = await listProfiles(stateDir);
  const profile: AgentProfile = {
    id,
    name,
    description: input.description?.trim() ?? "",
    defaultCli: input.defaultCli ?? null,
    defaultModel: input.defaultModel?.trim() || null,
    skillSets: [...new Set(input.skillSets.map((s) => s.trim()).filter((s) => s.length > 0))],
    roleInstructions: input.roleInstructions?.trim() ?? "",
    updatedAt: new Date().toISOString(),
  };

  const index = profiles.findIndex((entry) => entry.id === id);
  const next =
    index >= 0
      ? profiles.map((entry, idx) => (idx === index ? profile : entry))
      : [...profiles, profile];
  await writeJsonFileAtomic(stateFilePath(stateDir, PROFILES_FILE), next);
  return profile;
}

export async function removeProfile(stateDir: string, profileId: string): Promise<boolean> {
  const profiles = await listProfiles(stateDir);
  const next = profiles.filter((entry) => entry.id !== profileId);
  if (next.length === profiles.length) return false;
  await writeJsonFileAtomic(stateFilePath(stateDir, PROFILES_FILE), next);
  return true;
}

export async function getThreadSelection(
  stateDir: string,
  threadId: string,
): Promise<ThreadSkillSelection | null> {
  const map = await readJsonFile<Record<string, ThreadSkillSelection>>(
    stateFilePath(stateDir, SELECTIONS_FILE),
    {},
  );
  return map[threadId] ?? null;
}

export async function setThreadSelection(
  stateDir: string,
  input: {
    readonly threadId: string;
    readonly profileId: string | null;
    readonly skillSets: ReadonlyArray<string>;
  },
): Promise<ThreadSkillSelection> {
  const filePath = stateFilePath(stateDir, SELECTIONS_FILE);
  const map = await readJsonFile<Record<string, ThreadSkillSelection>>(filePath, {});
  const selection: ThreadSkillSelection = {
    threadId: input.threadId,
    profileId: input.profileId,
    skillSets: [...new Set(input.skillSets.map((s) => s.trim()).filter((s) => s.length > 0))],
    updatedAt: new Date().toISOString(),
  };

  if (selection.profileId === null && selection.skillSets.length === 0) {
    delete map[input.threadId];
  } else {
    map[input.threadId] = selection;
  }

  await writeJsonFileAtomic(filePath, map);
  return selection;
}

export async function recordEffectiveOverlaySnapshot(
  stateDir: string,
  snapshot: EffectiveOverlaySnapshot,
): Promise<void> {
  const filePath = stateFilePath(stateDir, OVERLAYS_FILE);
  const map = await readJsonFile<Record<string, Array<EffectiveOverlaySnapshot>>>(filePath, {});
  const existing = Array.isArray(map[snapshot.threadId]) ? (map[snapshot.threadId] ?? []) : [];
  map[snapshot.threadId] = [snapshot, ...existing].slice(0, MAX_OVERLAY_SNAPSHOTS_PER_THREAD);
  await writeJsonFileAtomic(filePath, map);
}

export async function listEffectiveOverlaySnapshots(
  stateDir: string,
  threadId: string,
): Promise<ReadonlyArray<EffectiveOverlaySnapshot>> {
  const map = await readJsonFile<Record<string, Array<EffectiveOverlaySnapshot>>>(
    stateFilePath(stateDir, OVERLAYS_FILE),
    {},
  );
  const list = map[threadId];
  return Array.isArray(list) ? list : [];
}
