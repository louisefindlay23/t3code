import { HostShutdownError } from "@t3tools/contracts/server";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import { ProcessRunner } from "./processRunner.ts";

/** The command that powers off this machine without root, or null where there is none. */
const shutdownCommand = (
  platform: NodeJS.Platform,
): { readonly command: string; readonly args: ReadonlyArray<string> } | null => {
  switch (platform) {
    // A short delay lets the RPC reply reach the client before the network drops.
    case "win32":
      return { command: "shutdown", args: ["/s", "/t", "5"] };
    case "darwin":
      return {
        command: "osascript",
        args: ["-e", 'tell application "System Events" to shut down'],
      };
    case "linux":
      return { command: "systemctl", args: ["poweroff"] };
    default:
      return null;
  }
};

export const shutdownHost = Effect.fn("hostShutdown.shutdownHost")(function* () {
  const platform = yield* HostProcess.Platform;
  const shutdown = shutdownCommand(platform);
  if (shutdown === null) {
    return yield* new HostShutdownError({
      reason: `Shutting down is not supported on ${platform}.`,
    });
  }
  yield* Effect.logInfo("host shutdown requested", { command: shutdown.command });
  const runner = yield* ProcessRunner;
  const result = yield* runner
    .run({ ...shutdown, timeout: "15 seconds" })
    .pipe(
      Effect.mapError(
        (cause) => new HostShutdownError({ reason: `Could not shut down: ${cause.message}` }),
      ),
    );
  if (result.code !== 0) {
    return yield* new HostShutdownError({
      reason: `Could not shut down: ${result.stderr.trim() || `${shutdown.command} exited with ${result.code}`}`,
    });
  }
});
