import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BrowserImportSource } from "@t3tools/contracts/browserImport";
import type { ExternalBrowserHostSummary } from "@t3tools/contracts/externalBrowser";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  ExternalBrowserInstallMenuView,
  OtherWaysToPair,
  YourBrowsersView,
} from "./ExternalBrowserSettings";
import { groupBrowsers, type PairingEnvironment } from "./PairBrowserDialog";

describe("ExternalBrowserInstallMenuView", () => {
  it("gives a remote environment a command to run on the browser's machine", async () => {
    const onInstall = vi.fn();
    await using screen = await render(
      <ExternalBrowserInstallMenuView
        local={false}
        httpBaseUrl="https://devbox.tailnet.ts.net:3773"
        canInstall
        onInstall={onInstall}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Install extension" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Firefox" }));

    const copy = screen.getByRole("button", { name: "Copy command" });
    await expect.element(copy).toBeVisible();
    expect(copy.element().parentElement?.textContent).toBe(
      "$curl -fsSL https://devbox.tailnet.ts.net:3773/api/preview/external/extension/install-firefox.sh | sh",
    );
    expect(onInstall).not.toHaveBeenCalled();
  });

  it("offers no command to pipe into a shell over an unencrypted connection", async () => {
    await using screen = await render(
      <ExternalBrowserInstallMenuView
        local={false}
        httpBaseUrl="http://192.168.1.20:3773"
        canInstall
        onInstall={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Install extension" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Firefox" }));

    await expect.element(screen.getByRole("link", { name: "Download the .zip" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy command" }).query()).toBeNull();
  });
});

const local = EnvironmentId.make("env-local");
const nucbox = EnvironmentId.make("env-nucbox");
const cups = EnvironmentId.make("env-cups");

const source = (id: BrowserImportSource["id"], name: string): BrowserImportSource => ({
  id,
  name,
  profiles: [],
});

const host = (
  clientId: string,
  fields: Partial<ExternalBrowserHostSummary> = {},
): ExternalBrowserHostSummary => ({
  clientId,
  sessionId: `session-${clientId}`,
  label: "Helium",
  browserName: "Helium",
  os: "macOS",
  loopbackShared: false,
  connectedAt: "2026-12-14T00:00:00.000Z",
  tabs: [],
  pendingApprovals: [],
  ...fields,
});

const environments: ReadonlyArray<PairingEnvironment> = [
  {
    environmentId: local,
    label: "Julius's MacBook Pro",
    local: true,
    blocked: null,
    canRevoke: true,
  },
  { environmentId: nucbox, label: "nucbox-1", local: false, blocked: null, canRevoke: true },
  { environmentId: cups, label: "cups", local: false, blocked: null, canRevoke: true },
];

// Only this computer's environment can tell Helium from Chrome; the others hear its own guess.
const heliumElsewhere = host("b", {
  browserId: "helium",
  label: "Chrome on macOS",
  browserName: "Chrome",
});
const workLaptop = {
  browserId: "work-laptop",
  label: "Work laptop",
  browserName: "Chrome",
  os: "Windows",
};

const browsers = groupBrowsers(
  [
    source("chrome", "Chrome"),
    source("helium", "Helium"),
    source("firefox", "Firefox"),
    source("firefox-developer-edition", "Firefox Developer Edition"),
  ],
  [
    {
      environmentId: local,
      local: true,
      hosts: [
        host("a", { browserId: "helium", loopbackShared: true }),
        host("e", {
          browserId: "firefox",
          label: "Firefox Developer Edition on macOS",
          browserName: "Firefox Developer Edition",
          loopbackShared: true,
        }),
      ],
    },
    { environmentId: nucbox, local: false, hosts: [heliumElsewhere, host("c", workLaptop)] },
    { environmentId: cups, local: false, hosts: [host("d", workLaptop)] },
  ],
);

function renderView(props: { readonly onDisconnect?: () => Promise<void> } = {}) {
  return render(
    <YourBrowsersView
      browsers={browsers}
      environments={environments}
      launchable
      loading={false}
      canInstall
      onInstall={vi.fn()}
      onPair={vi.fn()}
      onDisconnect={props.onDisconnect ?? vi.fn()}
      renderPairingLink={() => <button type="button">Copy pairing link</button>}
      renderOtherWays={() => null}
    />,
  );
}

describe("YourBrowsersView", () => {
  it("lists each browser once, with this computer's and every environment's connections", async () => {
    await using screen = await renderView();

    const rows = screen.getByRole("list", { name: "Your browsers" }).getByRole("listitem");
    const shown = [
      ["Chrome", "Not paired yet."],
      ["Helium", "Connected to Julius's MacBook Pro and 1 more"],
      ["Firefox", "Not paired yet."],
      ["Firefox Developer Edition", "Connected to Julius's MacBook Pro"],
      ["Chrome· Work laptop", "Connected to nucbox-1 and 1 more"],
    ] as const;
    for (const [index, [name, summary]] of shown.entries()) {
      await expect.element(rows.nth(index)).toMatchTextContent(name);
      await expect.element(rows.nth(index)).toMatchTextContent(summary);
    }
    expect(rows.elements()).toHaveLength(shown.length);
  });

  it("manages a browser's environments in its dialog", async () => {
    const onDisconnect = vi.fn(async () => {});
    await using screen = await renderView({ onDisconnect });

    await userEvent.click(screen.getByRole("button", { name: "Manage" }).first());
    const dialog = page.getByRole("dialog", { name: "Manage Helium" });
    const rows = dialog.getByRole("list", { name: "Environments" }).getByRole("listitem");
    expect(rows.elements()).toHaveLength(3);
    await expect.element(rows.nth(2)).toMatchTextContent("cups");
    // Already paired somewhere, so another environment is the user's pick, not a default.
    await expect.element(rows.nth(2).getByRole("checkbox")).not.toBeChecked();

    await userEvent.click(rows.nth(1).getByRole("button", { name: "Disconnect" }));
    expect(onDisconnect).toHaveBeenCalledWith({ environmentId: nucbox, host: heliumElsewhere });
  });

  it("offers a pairing link per environment for a browser on another machine", async () => {
    await using screen = await renderView();

    await userEvent.click(screen.getByRole("button", { name: "Manage" }).last());
    const dialog = page.getByRole("dialog", { name: "Manage Chrome · Work laptop" });
    const rows = dialog.getByRole("list", { name: "Environments" }).getByRole("listitem");
    await expect
      .element(rows.nth(0).getByRole("button", { name: "Copy pairing link" }))
      .toBeVisible();
    await expect.element(rows.nth(1).getByRole("button", { name: "Disconnect" })).toBeVisible();
  });
});

describe("OtherWaysToPair", () => {
  it("offers the manual ways for one picked environment", async () => {
    await using screen = await render(
      <OtherWaysToPair environments={environments} launchable={false} defaultOpen />,
    );

    await expect
      .element(screen.getByRole("combobox", { name: "Environment to pair with" }))
      .toMatchTextContent("Julius's MacBook Pro");
    await expect.element(screen.getByRole("button", { name: "Install extension" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Pair a browser" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy pairing link" })).toBeVisible();
  });
});
