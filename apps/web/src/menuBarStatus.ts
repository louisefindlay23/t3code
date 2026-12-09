import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import type { AtomRegistry } from "effect/reactivity";

import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { environmentPresentations } from "./state/presentation";
import { environmentThreadShells } from "./state/threads";

const MAX_WINDOWS_PER_PROVIDER = 3;

type MenuBarStatus = NonNullable<
  Parameters<NonNullable<typeof window.desktopBridge>["setMenuBarStatus"]>[0]
>;
type Quota = MenuBarStatus["quotas"][number];

/** Pushes thread counts and quota to the macOS menu-bar item; other clients have nowhere to show them. */
export function startMenuBarStatus(registry: AtomRegistry.AtomRegistry): () => void {
  const bridge = window.desktopBridge;
  if (!bridge || bridge.getClientPlatform() !== "darwin") return () => {};
  let sent = "";
  const push = () => {
    let status: MenuBarStatus | null = null;
    if (getClientSettings().menuBarStatusEnabled) {
      const counts = { working: 0, approval: 0, failed: 0, unread: 0 };
      for (const thread of registry.get(environmentThreadShells.visibleThreadShellsAtom)) {
        if (thread.archivedAt !== null) continue;
        const state = resolveThreadListStatus(thread);
        if (state === "working" || state === "preparing") counts.working += 1;
        else if (state === "approval" || state === "input" || state === "request") {
          counts.approval += 1;
        } else if (state === "failed" || state === "limited") counts.failed += 1;
        else if (hasUnseenCompletion(thread)) counts.unread += 1;
      }
      // The same provider on several environments shows once, at its lowest remaining.
      const quotas = new Map<string, Quota>();
      for (const providers of registry
        .get(environmentPresentations.providersByEnvironmentAtom)
        .values()) {
        for (const provider of providers) {
          const windows = (provider.usageLimits?.windows ?? [])
            .filter((window) => window.modelIds === undefined)
            .slice(0, MAX_WINDOWS_PER_PROVIDER)
            .map((window) => ({
              label: window.label,
              remainingPercent: remainingPercent(window),
              ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
            }));
          if (windows.length === 0) continue;
          const name = provider.displayName ?? provider.driver;
          const held = quotas.get(name);
          const lowest = (list: Quota["windows"]) =>
            Math.min(...list.map((w) => w.remainingPercent));
          if (held === undefined || lowest(windows) < lowest(held.windows)) {
            quotas.set(name, { provider: name, windows });
          }
        }
      }
      status = { ...counts, quotas: [...quotas.values()].slice(0, 8) };
    }
    const next = JSON.stringify(status);
    if (next === sent) return;
    sent = next;
    void bridge.setMenuBarStatus(status).catch(() => undefined);
  };
  const stops = [
    registry.subscribe(environmentThreadShells.visibleThreadShellsAtom, push),
    registry.subscribe(environmentPresentations.providersByEnvironmentAtom, push),
    subscribeClientSettings(push),
  ];
  push();
  return () => {
    for (const stop of stops) stop();
  };
}
