import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { m } from "../../i18n/messages.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_MENU_BAR_STATUS_CHANNEL } from "../channels.ts";
import { MENU_BAR_POPOVER_SCHEME, menuBarPopoverPage } from "./menuBarPopoverPage.ts";

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Thread = { ref: Text(256), title: Text(200) };
const MenuBarStatus = Schema.Struct({
  icon: Schema.String.check(
    Schema.isMaxLength(32_768),
    Schema.isPattern(/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i),
  ),
  attention: Schema.Array(
    Schema.Struct({ ...Thread, kind: Schema.Literals(["approval", "failed"]) }),
  ).check(Schema.isMaxLength(20)),
  working: Schema.Array(
    Schema.Struct({ ...Thread, startedAt: Schema.optionalKey(Text(40)) }),
  ).check(Schema.isMaxLength(20)),
  recent: Schema.Array(Schema.Struct({ ...Thread, completedAt: Text(40) })).check(
    Schema.isMaxLength(6),
  ),
  quotas: Schema.Array(
    Schema.Struct({
      provider: Text(64),
      windows: Schema.Array(
        Schema.Struct({
          label: Text(32),
          remainingPercent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
          resetsAt: Schema.optionalKey(Text(40)),
        }),
      ).check(Schema.isMaxLength(4)),
    }),
  ).check(Schema.isMaxLength(8)),
});
type Status = typeof MenuBarStatus.Type;

const LOW_QUOTA_PERCENT = 20;
const POPOVER_WIDTH = 340;

/** The lowest remaining window at or under the warning threshold, as a sentence. */
export const lowQuotaBanner = (quotas: Status["quotas"]): string | null => {
  let low: { provider: string; window: string; percent: number } | null = null;
  for (const quota of quotas) {
    for (const window of quota.windows) {
      if (
        window.remainingPercent <= LOW_QUOTA_PERCENT &&
        window.remainingPercent < (low?.percent ?? 101)
      ) {
        low = { provider: quota.provider, window: window.label, percent: window.remainingPercent };
      }
    }
  }
  return low === null
    ? null
    : m(
        msg`${{ provider: low.provider }} ${{ window: low.window }} limit: ${{ percent: low.percent }}% left`,
      );
};

/** A macOS menu-bar item that opens a popover of what needs the user and what quota is left. */
export const installMenuBarStatus = Effect.fn("desktop.ipc.installMenuBarStatus")(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") return;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let tray: Electron.Tray | null = null;
  let popover: Electron.BrowserWindow | null = null;
  let pageReady: Promise<void> = Promise.resolve();
  let latest: Status | null = null;

  const reveal = () =>
    runFork(
      electronWindow.main.pipe(
        Effect.flatMap((main) =>
          Option.isSome(main) && !main.value.isDestroyed()
            ? electronWindow.reveal(main.value)
            : Effect.sync(() => Electron.app.emit("activate")),
        ),
      ),
    );

  const pushState = async () => {
    if (popover === null || popover.isDestroyed() || latest === null) return;
    await pageReady;
    const state = {
      ...latest,
      banner: lowQuotaBanner(latest.quotas),
      labels: {
        working: m(msg`T3 Code: ${{ count: latest.working.length }} working`),
        idle: m(msg("T3 Code")),
        recent: m(msg("Recent")),
        quota: m(msg("Quota")),
        ago: m(msg({ context: "time since a thread finished, as in 5m ago" })`ago`),
        open: m(msg("Open T3 Code")),
        quit: m(msg("Quit")),
      },
    };
    const height = await popover.webContents.executeJavaScript(`render(${JSON.stringify(state)})`);
    if (typeof height === "number" && !popover.isDestroyed()) {
      popover.setContentSize(POPOVER_WIDTH, Math.min(Math.ceil(height), 640));
    }
  };

  const makePopover = () => {
    const window = new Electron.BrowserWindow({
      width: POPOVER_WIDTH,
      height: 200,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      transparent: true,
      vibrancy: "menu",
      visualEffectState: "active",
      roundedCorners: true,
      hasShadow: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    window.setAlwaysOnTop(true, "pop-up-menu");
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const target = new URL(url);
      if (target.protocol !== MENU_BAR_POPOVER_SCHEME) return;
      window.hide();
      if (target.hostname === "quit") Electron.app.quit();
      else if (target.hostname === "app") reveal();
      else if (target.hostname === "open") {
        const ref = target.searchParams.get("ref");
        if (ref !== null && ref.length <= 256) {
          runFork(desktopWindow.dispatchMenuAction(`open-thread:${ref}`, { reveal: true }));
        }
      }
    });
    window.on("blur", () => window.hide());
    window.on("closed", () => {
      popover = null;
    });
    pageReady = new Promise<void>((resolve) =>
      window.webContents.once("did-finish-load", () => resolve()),
    );
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(menuBarPopoverPage)}`);
    return window;
  };

  const togglePopover = () => {
    if (tray === null) return;
    if (popover?.isVisible()) {
      popover.hide();
      return;
    }
    popover = popover === null || popover.isDestroyed() ? makePopover() : popover;
    const shown = popover;
    void pushState().then(() => {
      if (shown.isDestroyed() || tray === null) return;
      const bounds = tray.getBounds();
      const [width] = shown.getSize();
      shown.setPosition(
        Math.round(bounds.x + bounds.width / 2 - (width ?? POPOVER_WIDTH) / 2),
        bounds.y + bounds.height + 4,
        false,
      );
      shown.show();
    });
  };

  const destroy = () => {
    popover?.destroy();
    popover = null;
    tray?.destroy();
    tray = null;
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_MENU_BAR_STATUS_CHANNEL,
      payload: Schema.NullOr(MenuBarStatus),
      result: Schema.Void,
      handler: (status) =>
        Effect.sync(() => {
          latest = status;
          if (status === null) {
            destroy();
            return;
          }
          const image = Electron.nativeImage.createFromBuffer(
            Buffer.from(status.icon.slice(status.icon.indexOf(",") + 1), "base64"),
            { scaleFactor: 2 },
          );
          // A template image takes the menu bar's own tint in light and dark.
          image.setTemplateImage(true);
          if (tray === null) {
            tray = new Electron.Tray(image);
            tray.on("click", togglePopover);
          } else tray.setImage(image);
          if (popover?.isVisible()) void pushState();
        }),
    }),
  );
  yield* Effect.addFinalizer(() => Effect.sync(destroy));
});
