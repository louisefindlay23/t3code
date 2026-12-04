const assert = require("node:assert/strict");
const test = require("node:test");
const { selectRevocable } = require("./revoke-ci-development-certificates.cjs");

const cert = (id, certificateType, name) => ({ id, attributes: { certificateType, name } });

test("only CI-created development certificates are revoked", () => {
  const found = selectRevocable([
    cert("1", "DEVELOPMENT", "Created via API"),
    cert("2", "DEVELOPMENT", "Louise Findlay"),
    cert("3", "DISTRIBUTION", "Created via API"),
    cert("4", "DEVELOPER_ID_APPLICATION", "Created via API"),
  ]);
  assert.deepEqual(
    found.map(({ id }) => id),
    ["1"],
  );
});
