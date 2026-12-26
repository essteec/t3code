import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { newProjectId } from "../../lib/utils";
import { readProjects, waitForProject } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { ensureMaintainerWorkspace } from "./api";

async function ensureAndOpenMaintainerThread(deps: {
  readonly environmentId: EnvironmentId;
  readonly createUnifyProject: (
    projectId: ProjectId,
    title: string,
    workspaceRoot: string,
  ) => Promise<void>;
  readonly unarchiveProject: (projectId: ProjectId) => Promise<void>;
  readonly openThread: ReturnType<typeof useNewThreadHandler>;
}): Promise<void> {
  const workspace = await ensureMaintainerWorkspace(deps.environmentId);
  const envProjects = readProjects().filter(
    (project) => project.environmentId === deps.environmentId,
  );
  const existing = findProjectByPath(envProjects, workspace.unifyDir);

  let projectId = existing?.id ?? null;
  if (projectId === null) {
    const nextProjectId = newProjectId();
    await deps.createUnifyProject(nextProjectId, workspace.projectTitle, workspace.unifyDir);
    projectId = nextProjectId;
    await waitForProject(scopeProjectRef(deps.environmentId, projectId));
  } else if (existing?.archivedAt != null) {
    await deps.unarchiveProject(projectId);
  }

  await deps.openThread(scopeProjectRef(deps.environmentId, projectId), { envMode: "local" });
}

export function useOpenMaintainer(environmentId: EnvironmentId | null) {
  const [opening, setOpening] = useState(false);
  const shellHasSnapshot = useEnvironmentShellHasSnapshot(environmentId);
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "unarchive unify project",
  });
  const openThread = useNewThreadHandler();
  const ready = environmentId !== null && shellHasSnapshot;

  const openMaintainer = async (): Promise<void> => {
    if (!environmentId || !shellHasSnapshot) {
      throw new Error("Wait for the environment to finish connecting before opening unify.");
    }
    setOpening(true);
    let caught: unknown = null;
    try {
      await ensureAndOpenMaintainerThread({
        environmentId,
        createUnifyProject: async (projectId, title, workspaceRoot) => {
          const created = await createProject({
            environmentId,
            input: {
              projectId,
              title,
              workspaceRoot,
              createWorkspaceRootIfMissing: false,
              defaultModelSelection: null,
            },
          });
          if (created._tag === "Failure") {
            const failure = squashAtomCommandFailure(created);
            throw failure instanceof Error
              ? failure
              : new Error("Could not register the unify Maintainer workspace.");
          }
        },
        unarchiveProject: async (projectId) => {
          const updated = await updateProject({
            environmentId,
            input: { projectId, archived: false },
          });
          if (updated._tag === "Failure") {
            const failure = squashAtomCommandFailure(updated);
            throw failure instanceof Error
              ? failure
              : new Error("Could not unarchive the unify Maintainer project.");
          }
        },
        openThread,
      });
    } catch (error) {
      caught = error;
    }
    setOpening(false);
    if (caught !== null) {
      throw caught;
    }
  };

  return { ready, opening, openMaintainer };
}
