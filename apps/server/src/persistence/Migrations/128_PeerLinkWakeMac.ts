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

  // Databases that ran this migration as id 126 skipped upstream's migration 126, so add its columns here.
  const taskColumns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
  for (const column of ["pending_outcome_thread_id", "pending_outcome_message_id"]) {
    if (!taskColumns.some((existing) => existing.name === column)) {
      yield* sql.unsafe(`ALTER TABLE scheduled_tasks ADD COLUMN ${column} TEXT`);
    }
  }

  // Databases that ran this migration as id 122 skipped upstream's migration 122, so create its table here.
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_opened_run_receipts (
      workflow TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      PRIMARY KEY (workflow, idempotency_key)
    ) WITHOUT ROWID
  `;

  // Databases that ran this migration as id 127 skipped upstream's migration 127, so create its index here.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_runs_scheduled_prompt_idx
    ON orchestration_v2_projection_runs(thread_id, json_extract(payload_json, '$.userMessageId'), ordinal)
    WHERE json_valid(payload_json)
      AND json_extract(payload_json, '$.userMessageId') GLOB 'scheduled-task-message:*'
  `;
});
