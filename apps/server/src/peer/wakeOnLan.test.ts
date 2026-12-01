import { expect, it } from "@effect/vitest";

import { broadcastAddresses, magicPacket, normalizeMac } from "./wakeOnLan.ts";

it("normalizes MAC addresses and rejects other text", () => {
  expect(normalizeMac("74-56-3C-F9-FD-DC")).toBe("74:56:3c:f9:fd:dc");
  expect(normalizeMac("74:56:3c:f9:fd")).toBeNull();
  expect(normalizeMac("not a mac")).toBeNull();
});

it("builds a 102-byte magic packet", () => {
  const packet = magicPacket("74:56:3c:f9:fd:dc");
  expect(packet).toHaveLength(102);
  expect(packet.subarray(0, 6).every((byte) => byte === 0xff)).toBe(true);
  expect(packet.subarray(96).toString("hex")).toBe("74563cf9fddc");
});

it("derives each external IPv4 broadcast address", () => {
  const entry = (address: string, netmask: string, internal = false, family = "IPv4") => ({
    address,
    netmask,
    family,
    internal,
    mac: "00:00:00:00:00:00",
    cidr: null,
  });
  expect(
    broadcastAddresses({
      eth0: [entry("192.168.1.20", "255.255.255.0")],
      lo: [entry("127.0.0.1", "255.0.0.0", true)],
      eth1: [entry("10.0.4.7", "255.255.0.0"), entry("fe80::1", "ffff::", false, "IPv6")],
    } as never),
  ).toEqual(["192.168.1.255", "10.0.255.255"]);
});
