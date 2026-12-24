import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { agentActivityContentForStates } from "@t3tools/shared/agentActivityAggregate";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { environmentShell } from "../state/shell";

/** Agent activity across every environment with current rows, or null when none has them. */
export const localAgentActivityAtom = Atom.make((get) => {
  let live = false;
  const states = [];
  for (const environmentId of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))) {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    if (shell.status !== "live" || Option.isNone(shell.snapshot)) continue;
    live = true;
    const { projects, threads } = shell.snapshot.value;
    const projectById = new Map(projects.map((project) => [project.id, project]));
    for (const thread of threads) {
      const project = projectById.get(thread.projectId);
      if (!project || thread.archivedAt !== null) continue;
      const state = projectThreadAwarenessV2({ environmentId, project, thread });
      if (state !== null) states.push(state);
    }
  }
  if (!live) return null;
  return {
    kind: "snapshot" as const,
    aggregate: agentActivityContentForStates(states, Date.now()),
  };
}).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
