import * as NodeDgram from "node:dgram";
import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class WakeOnLanError extends Schema.TaggedError<WakeOnLanError>()("WakeOnLanError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const MAC_PATTERN = /^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i;
const WAKE_PORT = 9;

/** `aa:bb:cc:dd:ee:ff` from six hex pairs split by `:` or `-`, or null when it is not one. */
export const normalizeMac = (input: string): string | null =>
  MAC_PATTERN.test(input.trim()) ? input.trim().toLowerCase().replaceAll("-", ":") : null;

/** Six 0xff bytes, then the MAC sixteen times. */
export const magicPacket = (mac: string): Buffer =>
  Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => macBytes(mac))]);

const macBytes = (mac: string) => Buffer.from(mac.replaceAll(":", ""), "hex");

/** The directed broadcast address of every external IPv4 interface, so each network hears it. */
export const broadcastAddresses = (
  interfaces: ReturnType<typeof NodeOS.networkInterfaces> = NodeOS.networkInterfaces(),
): ReadonlyArray<string> => {
  const found = new Set<string>();
  for (const addresses of Object.values(interfaces)) {
    for (const entry of addresses ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const ip = entry.address.split(".").map(Number);
      const mask = entry.netmask.split(".").map(Number);
      found.add(ip.map((octet, index) => octet | (~(mask[index] ?? 0) & 0xff)).join("."));
    }
  }
  return [...found];
};

/** Sends the magic packet to each address. Fails when none could be sent. */
const sendMagicPacket = (mac: string, addresses: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: async () => {
      const packet = magicPacket(mac);
      const socket = NodeDgram.createSocket("udp4");
      try {
        await new Promise<void>((resolve, reject) => {
          socket.once("error", reject);
          socket.bind(0, () => {
            socket.setBroadcast(true);
            resolve();
          });
        });
        const sent: string[] = [];
        for (const address of addresses) {
          const ok = await new Promise<boolean>((resolve) =>
            socket.send(packet, WAKE_PORT, address, (error) => resolve(error === null)),
          );
          if (ok) sent.push(address);
        }
        if (sent.length === 0) throw new Error("No network accepted the packet.");
        return sent;
      } finally {
        socket.close();
      }
    },
    catch: (cause) => new WakeOnLanError({ message: "Could not send the packet.", cause }),
  });

export const wake = Effect.fn("wakeOnLan.wake")(function* (mac: string) {
  const addresses = broadcastAddresses();
  if (addresses.length === 0)
    return yield* new WakeOnLanError({ message: "No network to send from." });
  return yield* sendMagicPacket(mac, addresses);
});
