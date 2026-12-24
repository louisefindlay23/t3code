import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";

import { peerLinkEnvironment, usePeerLinkHosts } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useWakePeerLink } from "../settings/useWakePeerLink";
import { Button } from "../ui/button";

/** A Wake button for `environmentId` when a connected environment holds a link to it with a MAC. */
export function WakeEnvironmentAction({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const hosts = usePeerLinkHosts();
  return hosts
    .filter((host) => host.environmentId !== environmentId)
    .map((host) => (
      <WakeViaHost key={host.environmentId} hostId={host.environmentId} targetId={environmentId} />
    ));
}

function WakeViaHost({
  hostId,
  targetId,
}: {
  readonly hostId: EnvironmentId;
  readonly targetId: EnvironmentId;
}) {
  const gt = useGT();
  const names = useEnvironmentQuery(
    peerLinkEnvironment.names({ environmentId: hostId, input: {} }),
  );
  const canWake = useAtomValue(peerLinkEnvironment.wake.permissionAtom(hostId));
  const link = names.data?.links.find((candidate) => candidate.environmentId === targetId);
  const { busy, sendWake } = useWakePeerLink(hostId, targetId, link?.label ?? "");
  if (!canWake || link?.wakeable !== true) return null;
  return (
    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void sendWake()}>
      {gt`Wake`}
    </Button>
  );
}
