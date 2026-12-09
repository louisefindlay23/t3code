import * as Electron from "electron";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { m } from "../../i18n/messages.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_MENU_BAR_STATUS_CHANNEL } from "../channels.ts";

const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9_999 }));
const MenuBarStatus = Schema.Struct({
  working: Count,
  approval: Count,
  failed: Count,
  unread: Count,
  quotas: Schema.Array(
    Schema.Struct({
      provider: Schema.String.check(Schema.isMaxLength(64)),
      windows: Schema.Array(
        Schema.Struct({
          label: Schema.String.check(Schema.isMaxLength(32)),
          remainingPercent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
          resetsAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
        }),
      ).check(Schema.isMaxLength(4)),
    }),
  ).check(Schema.isMaxLength(8)),
});
type Status = typeof MenuBarStatus.Type;

const LOW_QUOTA_PERCENT = 20;
const BAR_CELLS = 8;

const lowestRemaining = (quotas: Status["quotas"]) =>
  Math.min(100, ...quotas.flatMap((quota) => quota.windows.map((w) => w.remainingPercent)));

export const formatMenuBarTitle = ({
  working,
  approval,
  failed,
  unread,
  quotas,
}: Status): string => {
  const low = lowestRemaining(quotas);
  const parts = [
    approval > 0 ? `✋${approval}` : "",
    failed > 0 ? `⚠︎${failed}` : "",
    working > 0 ? `⚡${working}` : "",
    unread > 0 ? `✓${unread}` : "",
    low <= LOW_QUOTA_PERCENT ? `▲${low}%` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : "✓";
};

const formatReset = (resetsAt: string | undefined, now: number) => {
  const minutes = Math.round(((resetsAt ? Date.parse(resetsAt) : NaN) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  if (minutes < 60) return ` · ${minutes}m`;
  return minutes < 2_880 ? ` · ${Math.round(minutes / 60)}h` : ` · ${Math.round(minutes / 1_440)}d`;
};

export const formatQuotaItems = (quotas: Status["quotas"], now: number): string[] =>
  quotas.flatMap((quota) => [
    quota.provider,
    ...quota.windows.map((window) => {
      const filled = Math.round((window.remainingPercent / 100) * BAR_CELLS);
      const bar = "▰".repeat(filled) + "▱".repeat(BAR_CELLS - filled);
      return `  ${window.label}  ${bar}  ${window.remainingPercent}%${formatReset(window.resetsAt, now)}`;
    }),
  ]);

/** A macOS menu-bar item: counts of what needs the user, and a way back to the window. */
export const installMenuBarStatus = Effect.fn("desktop.ipc.installMenuBarStatus")(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") return;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  let tray: Electron.Tray | null = null;
  const reveal = () =>
    runSync(
      electronWindow.main.pipe(
        Effect.flatMap((main) =>
          Option.isSome(main) && !main.value.isDestroyed()
            ? electronWindow.reveal(main.value)
            : Effect.sync(() => Electron.app.emit("activate")),
        ),
      ),
    );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_MENU_BAR_STATUS_CHANNEL,
      payload: Schema.NullOr(MenuBarStatus),
      result: Schema.Void,
      handler: (status) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (status === null) {
            tray?.destroy();
            tray = null;
            return;
          }
          // The title carries the whole item, so the icon is empty.
          tray ??= new Electron.Tray(Electron.nativeImage.createEmpty());
          tray.setTitle(formatMenuBarTitle(status));
          const quotaItems = formatQuotaItems(status.quotas, now);
          tray.setContextMenu(
            Electron.Menu.buildFromTemplate([
              { label: m(msg("Open T3 Code")), click: reveal },
              ...(quotaItems.length > 0
                ? [
                    { type: "separator" as const },
                    ...quotaItems.map((label) => ({ label, enabled: false })),
                  ]
                : []),
              { type: "separator" },
              { label: m(msg("Quit")), role: "quit" },
            ]),
          );
        }),
    }),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      tray?.destroy();
      tray = null;
    }),
  );
});
