import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { openThreadHandoffDialog } from "../state/threadHandoff";
import { projectEnvironment } from "../state/projects";
import { waitForClone } from "./addProjectToMachine";

interface AddedProject {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
}

/** A project on another machine takes the thread through the continue-on-another-machine dialog. */
export async function moveThreadToAddedProject(
  threadRef: ScopedThreadRef,
  project: AddedProject,
): Promise<void> {
  if (project.environmentId !== threadRef.environmentId) {
    openThreadHandoffDialog(threadRef);
    return;
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.moveThreadWorkspace,
    {
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, target: { type: "project", projectId: project.id } },
    },
    { reportFailure: false },
  );
  if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
    const m = await getMessages();
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not move thread")),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
      }),
    );
  }
}

/** A project still cloning has no checkout to work in, so the thread moves once the clone is done. */
export function moveThreadAfterClone(threadRef: ScopedThreadRef, project: AddedProject): void {
  void waitForClone(project.environmentId, project.id).then((clone) =>
    clone === null ? undefined : moveThreadToAddedProject(threadRef, project),
  );
}
