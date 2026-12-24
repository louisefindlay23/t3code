import { threadKey, parseThreadKey } from "@t3tools/client-runtime/state/entities";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import type { AnyRouter } from "@tanstack/react-router";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { drawMenuBarIcon, type MenuBarSegment } from "./menuBarIcon";
import { environmentPresentations } from "./state/presentation";
import { environmentThreadShells } from "./state/threads";

const MAX_WINDOWS_PER_PROVIDER = 4;
const LOW_QUOTA_PERCENT = 20;
const OPEN_THREAD = "open-thread:";

type MenuBarStatus = NonNullable<
  Parameters<NonNullable<typeof window.desktopBridge>["setMenuBarStatus"]>[0]
>;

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
      let unread = 0;
      // An offline environment's threads and limits are whatever it last sent.
      const connected = registry.get(
        environmentPresentations.connectedPresentationsWithProvidersAtom,
      );
      for (const thread of registry.get(environmentThreadShells.visibleThreadShellsAtom)) {
        if (thread.archivedAt !== null || !connected.has(thread.environmentId)) continue;
        const ref = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
        const entry = { ref, title: thread.title };
        const state = resolveThreadListStatus(thread);
        if (state === "working" || state === "preparing" || state === "waiting") {
          const startedAt = thread.latestRun?.startedAt;
          working.push(startedAt && state !== "waiting" ? { ...entry, startedAt } : entry);
          continue;
        }
        if (
          state === "approval" ||
          state === "input" ||
          state === "action" ||
          state === "request"
        ) {
          attention.push({ ...entry, kind: "approval" });
          continue;
        }
        if (state === "failed" || state === "limited") {
          attention.push({ ...entry, kind: "failed" });
          continue;
        }
        // Only what the thread list still shows as Done.
        if (
          hasUnseenCompletion(thread) &&
          thread.settledOverride !== "settled" &&
          thread.source.lineage.relationshipToParent !== "subagent" &&
          !effectiveSnoozed(thread, { now: new Date().toISOString() })
        ) {
          unread += 1;
        }
      }

      // The same rings as the iOS widget: the session quota, then the weekly or longer one.
      const quotas: Array<MenuBarStatus["quotas"][number]> = [];
      const headlines: Array<MenuBarSegment> = [];
      let low = 101;
      const pools = collectLimitPools(collectLimitAccounts(connected), Date.now());
      for (const driver of ["codex", "claudeAgent", ...pools.map((pool) => pool.driver)]) {
        const pool = pools.find((candidate) => candidate.driver === driver);
        if (!pool || quotas.some((quota) => quota.driver === driver)) continue;
        const shared = pool.windows.filter((window) =>
          window.members.every((member) => member.window.modelIds === undefined),
        );
        const main =
          shared.find((window) => window.kind === "weekly") ??
          shared.find((window) => window.kind === "monthly") ??
          shared.find((window) => window.kind === "other");
        const session = shared.find((window) => window.kind === "session");
        const windows = shared
          .filter(
            (window) =>
              window === session ||
              window === main ||
              Math.round(window.remainingPercent) <= LOW_QUOTA_PERCENT,
          )
          .slice(0, MAX_WINDOWS_PER_PROVIDER);
        if (windows.length === 0) continue;
        const headline = driver === "codex" || driver === "claudeAgent" ? driver : null;
        if (headline && main) {
          headlines.push({ glyph: headline, text: `${Math.round(main.remainingPercent)}%` });
        }
        for (const window of windows) {
          // A headline already shows its own figure, so it needs no second warning beside it.
          if (headline && window === main) continue;
          low = Math.min(low, Math.round(window.remainingPercent));
        }
        quotas.push({
          provider:
            driver === "codex"
              ? "Codex"
              : driver === "claudeAgent"
                ? "Claude"
                : (PROVIDER_DISPLAY_NAMES[pool.driver] ?? driver),
          driver,
          windows: windows.map((window) => {
            const reset = window.resets[0];
            return {
              label: window.label,
              remainingPercent: Math.round(window.remainingPercent),
              ...(reset ? { resetsAt: new Date(reset.at).toISOString() } : {}),
            };
          }),
        });
      }

      const segments: Array<MenuBarSegment> = [...headlines];
      const approvals = attention.filter((thread) => thread.kind === "approval").length;
      if (approvals > 0) segments.push({ glyph: "approval", text: String(approvals) });
      if (attention.length > approvals) {
        segments.push({ glyph: "failed", text: String(attention.length - approvals) });
      }
      if (working.length > 0) segments.push({ glyph: "active", text: String(working.length) });
      if (unread > 0) segments.push({ glyph: "done", text: String(unread) });
      if (low <= LOW_QUOTA_PERCENT) segments.push({ glyph: "quota", text: `${low}%` });
      if (segments.length === 0) segments.push({ glyph: "done", text: "" });
      const icon = drawMenuBarIcon(segments);
      if (icon !== "") {
        status = {
          icon,
          attention: attention.slice(0, 20),
          working: working.slice(0, 20),
          quotas: quotas.slice(0, 8),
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
    registry.subscribe(environmentPresentations.connectedPresentationsWithProvidersAtom, push),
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
