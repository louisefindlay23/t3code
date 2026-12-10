import { threadKey, parseThreadKey } from "@t3tools/client-runtime/state/entities";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";

import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { drawMenuBarIcon, type MenuBarSegment } from "./menuBarIcon";
import { environmentPresentations } from "./state/presentation";
import { environmentThreadShells } from "./state/threads";

const MAX_WINDOWS_PER_PROVIDER = 3;
const MAX_RECENT = 4;
const LOW_QUOTA_PERCENT = 20;
const OPEN_THREAD = "open-thread:";

type MenuBarStatus = NonNullable<
  Parameters<NonNullable<typeof window.desktopBridge>["setMenuBarStatus"]>[0]
>;
type Quota = MenuBarStatus["quotas"][number];

/** Pushes the menu-bar item's icon and popover contents; only the macOS desktop app has one. */
export function startMenuBarStatus(registry: AtomRegistry.AtomRegistry, router: AnyRouter) {
  const bridge = window.desktopBridge;
  if (!bridge || bridge.getClientPlatform() !== "darwin") return () => {};
  let sent = "";
  const push = () => {
    let status: MenuBarStatus | null = null;
    if (getClientSettings().menuBarStatusEnabled) {
      const attention: Array<MenuBarStatus["attention"][number]> = [];
      const working: Array<MenuBarStatus["working"][number]> = [];
      const finished: Array<MenuBarStatus["recent"][number]> = [];
      let unread = 0;
      for (const thread of registry.get(environmentThreadShells.visibleThreadShellsAtom)) {
        if (thread.archivedAt !== null) continue;
        const ref = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
        const entry = { ref, title: thread.title };
        const state = resolveThreadListStatus(thread);
        if (state === "working" || state === "preparing") {
          const startedAt = thread.latestRun?.startedAt;
          working.push(startedAt ? { ...entry, startedAt } : entry);
          continue;
        }
        if (state === "approval" || state === "input" || state === "request") {
          attention.push({ ...entry, kind: "approval" });
          continue;
        }
        if (state === "failed" || state === "limited") {
          attention.push({ ...entry, kind: "failed" });
          continue;
        }
        if (hasUnseenCompletion(thread)) unread += 1;
        const completedAt = thread.latestRun?.completedAt;
        if (thread.latestRun?.status === "completed" && completedAt) {
          finished.push({ ...entry, completedAt });
        }
      }
      finished.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));

      // The same provider on several environments shows once, at its lowest remaining.
      const quotas = new Map<string, Quota>();
      const lowest = (list: Quota["windows"]) => Math.min(...list.map((w) => w.remainingPercent));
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
          if (held === undefined || lowest(windows) < lowest(held.windows)) {
            quotas.set(name, { provider: name, windows });
          }
        }
      }
      const quotaList = [...quotas.values()].slice(0, 8);
      const low = Math.min(100, ...quotaList.map((quota) => lowest(quota.windows)));

      const segments: Array<MenuBarSegment> = [];
      const approvals = attention.filter((thread) => thread.kind === "approval").length;
      if (approvals > 0) segments.push({ glyph: "approval", text: String(approvals) });
      if (attention.length > approvals) {
        segments.push({ glyph: "failed", text: String(attention.length - approvals) });
      }
      if (working.length > 0) segments.push({ glyph: "bolt", text: String(working.length) });
      if (unread > 0) segments.push({ glyph: "done", text: String(unread) });
      if (low <= LOW_QUOTA_PERCENT) segments.push({ glyph: "quota", text: `${low}%` });
      if (segments.length === 0) segments.push({ glyph: "done", text: "" });
      const icon = drawMenuBarIcon(segments);
      if (icon !== "") {
        status = {
          icon,
          attention: attention.slice(0, 20),
          working: working.slice(0, 20),
          recent: finished.slice(0, MAX_RECENT),
          quotas: quotaList,
        };
      }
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
    bridge.onMenuAction((action) => {
      if (!action.startsWith(OPEN_THREAD)) return;
      const { environmentId, threadId } = parseThreadKey(action.slice(OPEN_THREAD.length));
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId },
      });
    }),
  ];
  push();
  return () => {
    for (const stop of stops) stop();
  };
}
