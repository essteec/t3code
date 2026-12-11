/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node state store for personal skills */
/* oxlint-disable effecttsgo/global-date -- standalone Node state store timestamps */
/* oxlint-disable effecttsgo/global-random -- temp file suffix */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { sanitizeSlug, withKeyLock } from "./config.ts";
import type {
  AgentProfile,
  EffectiveOverlaySnapshot,
  PersonalMaintainerCli,
  ThreadSkillSelection,
} from "./types.ts";

const PERSONAL_SKILLS_STATE_SUBDIR = "personal-skills";
const PROFILES_FILE = "profiles.json";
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
  const filePath = stateFilePath(stateDir, PROFILES_FILE);
  return withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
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
    await writeJsonFileAtomic(filePath, next);
    return profile;
  });
}

export async function removeProfile(stateDir: string, profileId: string): Promise<boolean> {
  const filePath = stateFilePath(stateDir, PROFILES_FILE);
  return withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
    const profiles = await listProfiles(stateDir);
    const next = profiles.filter((entry) => entry.id !== profileId);
    if (next.length === profiles.length) return false;
    await writeJsonFileAtomic(filePath, next);
    return true;
  });
}

export async function getThreadSelection(
  stateDir: string,
  threadId: string,
): Promise<ThreadSkillSelection | null> {
  const map = await readJsonFile<Record<string, ThreadSkillSelection>>(
    stateFilePath(stateDir, SELECTIONS_FILE),
    {},
  );
  return Object.hasOwn(map, threadId) ? (map[threadId] ?? null) : null;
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
  return withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
    const rawMap = await readJsonFile<Record<string, ThreadSkillSelection>>(filePath, {});
    const map: Record<string, ThreadSkillSelection> = Object.assign(
      Object.create(null) as Record<string, ThreadSkillSelection>,
      rawMap,
    );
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
  });
}

export async function recordEffectiveOverlaySnapshot(
  stateDir: string,
  snapshot: EffectiveOverlaySnapshot,
): Promise<void> {
  const filePath = threadOverlayFilePath(stateDir, snapshot.threadId);
  await withKeyLock(`state:${NodePath.resolve(filePath)}`, async () => {
    const existing = await readJsonFile<Array<EffectiveOverlaySnapshot>>(filePath, []);
    const list = Array.isArray(existing) ? existing : [];
    const next = [snapshot, ...list].slice(0, MAX_OVERLAY_SNAPSHOTS_PER_THREAD);
    await writeJsonFileAtomic(filePath, next);
  });
}

export async function listEffectiveOverlaySnapshots(
  stateDir: string,
  threadId: string,
): Promise<ReadonlyArray<EffectiveOverlaySnapshot>> {
  const list = await readJsonFile<Array<EffectiveOverlaySnapshot>>(
    threadOverlayFilePath(stateDir, threadId),
    [],
  );
  return Array.isArray(list) ? list : [];
}
