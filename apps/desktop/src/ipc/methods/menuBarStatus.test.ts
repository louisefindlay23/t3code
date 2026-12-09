import { expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { formatMenuBarTitle, formatQuotaItems } from "./menuBarStatus.ts";

const none = { working: 0, approval: 0, failed: 0, unread: 0, quotas: [] };

it("shows only what is non-zero, most urgent first, and a check when idle", () => {
  expect(formatMenuBarTitle({ ...none, working: 2, approval: 1, unread: 3 })).toBe("✋1 ⚡2 ✓3");
  expect(formatMenuBarTitle({ ...none, failed: 1 })).toBe("⚠︎1");
  expect(formatMenuBarTitle(none)).toBe("✓");
});

it("warns with the lowest remaining quota only at or under 20%", () => {
  const quota = (remainingPercent: number) => [
    { provider: "Claude", windows: [{ label: "5h", remainingPercent }] },
  ];
  expect(formatMenuBarTitle({ ...none, quotas: quota(21) })).toBe("✓");
  expect(formatMenuBarTitle({ ...none, quotas: quota(12) })).toBe("▲12%");
});

it("draws a bar and a countdown per window", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  const items = formatQuotaItems(
    [
      {
        provider: "Claude",
        windows: [{ label: "5h", remainingPercent: 50, resetsAt: "2026-12-09T12:00:00Z" }],
      },
    ],
    now,
  );
  expect(items).toEqual(["Claude", "  5h  ▰▰▰▰▱▱▱▱  50% · 2h"]);
});
