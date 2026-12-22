import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { getLocalStorageItem, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { environmentAtomList, environmentIdsKey } from "../state/environmentAtomList";
import { environmentSummaries } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../threadNotifications";
import { toastManager } from "./ui/toast";

const STORAGE_KEY = "t3code:notified-scheduled-task-failures:v1";
const NotifiedKeys = Schema.Array(Schema.String);

const taskListsAtom = environmentAtomList("web-scheduled-task-notifications", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/**
 * Returns the tasks that started failing and the keys to remember. A task is announced once per
 * run of failures, and the keys persist so one that failed while the app was closed still shows.
 */
export function collectNewScheduledTaskFailures(
  notified: ReadonlyArray<string>,
  environmentId: EnvironmentId,
  tasks: ReadonlyArray<ScheduledTask>,
) {
  const keys = new Set(notified);
  const failures: ScheduledTask[] = [];
  for (const task of tasks) {
    const key = `${environmentId}:${task.id}`;
    if (task.lastRunStatus === "succeeded") keys.delete(key);
    else if (task.lastRunStatus === "failed" && !keys.has(key)) {
      keys.add(key);
      failures.push(task);
    }
  }
  return { failures, keys: [...keys] };
}

/** Announces scheduled tasks that fail, which otherwise only show on the Scheduled Tasks page. */
export function startScheduledTaskNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const announce = async (environmentId: EnvironmentId, task: ScheduledTask) => {
    const m = await getMessages();
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const title = m(msg("Scheduled task failed"));
    const body = task.lastRunError ? `${task.title}: ${task.lastRunError}` : task.title;
    const open = () =>
      void router.navigate({
        to: "/settings/scheduled-tasks",
        search: { environmentId, taskId: task.id },
      });
    if (hasNotificationSound(notificationMode)) {
      void playNotificationSound("input", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (inAppNotificationsEnabled) {
      const toastId = toastManager.add({
        type: "error",
        title,
        description: body,
        timeout: 0,
        actionProps: {
          children: m(msg("View Task")),
          onClick: () => {
            toastManager.close(toastId);
            open();
          },
        },
      });
    }
    if (
      !hasDesktopNotifications(notificationMode) ||
      (document.visibilityState === "visible" && document.hasFocus()) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notification = new Notification(title, { body, silent: true });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        open();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  let listsKey = "";
  let stopLists = () => {};
  const sync = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    // Sound alone says nothing about what failed, so it waits for a way to show it.
    const enabled = inAppNotificationsEnabled || hasDesktopNotifications(notificationMode);
    const environmentIds = enabled ? registry.get(environmentSummaries.environmentIdsAtom) : [];
    const key = environmentIdsKey(environmentIds);
    if (key === listsKey) return;
    listsKey = key;
    stopLists();
    stopLists = registry.subscribe(
      taskListsAtom(key),
      (results) => {
        results.forEach((result, index) => {
          const environmentId = environmentIds[index]!;
          const data = AsyncResult.getOrElse(result, () => null);
          if (data === null) return;
          let notified: ReadonlyArray<string> = [];
          try {
            notified = getLocalStorageItem(STORAGE_KEY, NotifiedKeys) ?? [];
          } catch {
            // Unreadable storage only means a failure may be announced again.
          }
          const next = collectNewScheduledTaskFailures(notified, environmentId, data.tasks);
          if (next.keys.join("\n") === notified.join("\n")) return;
          writeLocalStorageValue(STORAGE_KEY, next.keys, [], NotifiedKeys);
          for (const task of next.failures) void announce(environmentId, task);
        });
      },
      { immediate: true },
    );
  };

  const unsubscribeSettings = subscribeClientSettings(sync);
  const unsubscribeEnvironmentIds = registry.subscribe(
    environmentSummaries.environmentIdsAtom,
    sync,
  );
  sync();
  return () => {
    unsubscribeSettings();
    unsubscribeEnvironmentIds();
    stopLists();
  };
}
