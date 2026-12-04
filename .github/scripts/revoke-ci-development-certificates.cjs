// Xcode's automatic signing creates an Apple Development certificate on every ephemeral runner
// because the runner keychain has no key for an existing one, and Apple caps how many a team
// can hold. Those certificates are named "Created via API" and their keys died with the runner,
// so revoking them is safe. Set DRY_RUN=1 to list without revoking.
const { createPrivateKey, sign } = require("node:crypto");

const CI_CERTIFICATE_NAME = "Created via API";

function selectRevocable(certificates) {
  return certificates.filter(
    ({ attributes }) =>
      attributes.certificateType === "DEVELOPMENT" &&
      (attributes.name === CI_CERTIFICATE_NAME || attributes.displayName === CI_CERTIFICATE_NAME),
  );
}

function jwt({ keyId, issuer, key }) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({
    iss: issuer,
    exp: Math.floor(Date.now() / 1000) + 600,
    aud: "appstoreconnect-v1",
  })}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: createPrivateKey(key),
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${signature.toString("base64url")}`;
}

async function main() {
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER, DRY_RUN } = process.env;
  const api = async (path, init) => {
    const token = jwt({ keyId: APPLE_API_KEY_ID, issuer: APPLE_API_ISSUER, key: APPLE_API_KEY });
    const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };

  const certificates = [];
  let next = "/v1/certificates?filter[certificateType]=DEVELOPMENT&limit=200";
  while (next) {
    const page = await api(next);
    certificates.push(...page.data);
    const link = page.links?.next && new URL(page.links.next);
    next = link ? link.pathname + link.search : null;
  }

  const revocable = selectRevocable(certificates);
  console.log(
    `${certificates.length} development certificates, ${revocable.length} created by CI signing`,
  );
  for (const { id, attributes } of revocable) {
    console.log(
      `${DRY_RUN ? "would revoke" : "revoking"} ${id} (expires ${attributes.expirationDate})`,
    );
    if (!DRY_RUN) await api(`/v1/certificates/${id}`, { method: "DELETE" });
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { selectRevocable };
