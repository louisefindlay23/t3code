import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ProjectService from "../src/project/ProjectService.ts";

/** For tests whose subject needs a ProjectService it never calls. */
export const layerProjectServiceUnused = Layer.succeed(ProjectService.ProjectService, {
  create: () => Effect.die("unused"),
  bootstrap: () => Effect.die("unused"),
  update: () => Effect.die("unused"),
  finishClone: () => Effect.die("unused"),
  delete: () => Effect.die("unused"),
  listPage: () => Effect.die("unused"),
  getById: () => Effect.die("unused"),
  getByWorkspaceRoot: () => Effect.die("unused"),
  listAgents: () => Effect.die("unused"),
  workspaceScanDirectory: () => Effect.die("unused"),
  snapshot: Effect.die("unused"),
  getShell: () => Effect.die("unused"),
  listShells: () => Effect.die("unused"),
  topologyRevision: Effect.die("unused"),
});
