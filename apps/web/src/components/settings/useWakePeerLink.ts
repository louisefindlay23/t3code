import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { peerLinkEnvironment } from "~/state/peerLinks";
import { useAtomCommand } from "~/state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Wakes the linked machine `targetId` from `hostId`, the environment that holds its link. */
export function useWakePeerLink(hostId: EnvironmentId, targetId: EnvironmentId, label: string) {
  const gt = useGT();
  const wake = useAtomCommand(peerLinkEnvironment.wake, { label: "wake linked environment" });
  const [busy, setBusy] = useState(false);
  const sendWake = async () => {
    setBusy(true);
    const result = await wake({ environmentId: hostId, input: { environmentId: targetId } });
    setBusy(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt("Wake packet sent to {label}", { label }),
        description: gt("It can take a minute to start. Reconnect once it is up."),
      });
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not wake the machine"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  return { busy, sendWake };
}
