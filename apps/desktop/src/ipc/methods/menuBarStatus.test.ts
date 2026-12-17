import { expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { lowQuotaBanner } from "./menuBarStatus.ts";

const quota = (...remaining: number[]) => [
  {
    provider: "Gemini",
    driver: "gemini",
    windows: remaining.map((remainingPercent, i) => ({ label: `w${i}`, remainingPercent })),
  },
];

it("warns about the lowest window at or under 20% and stays quiet above it", () => {
  expect(lowQuotaBanner(quota(84, 21))).toBeNull();
  expect(lowQuotaBanner(quota(84, 20, 12))).toContain("12%");
});
