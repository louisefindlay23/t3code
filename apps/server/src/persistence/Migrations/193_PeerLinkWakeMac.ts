import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(peer_environment_links)
  `;

  // The MAC address a Wake-on-LAN packet wakes the peer with. Null until the user sets it.
  if (!columns.some((column) => column.name === "wake_mac")) {
    yield* sql`ALTER TABLE peer_environment_links ADD COLUMN wake_mac TEXT`;
  }
});
