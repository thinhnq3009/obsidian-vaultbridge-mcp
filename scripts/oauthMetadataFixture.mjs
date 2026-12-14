// Test code only; not a runtime adapter and never included in the npm package.

const client = "https://chatgpt.com/oauth/client.json";
const keys = "https://chatgpt.com/oauth/jwks.json";
// Disposable test-only public key. No private key is retained.
// Matching IDs exercise signature checking rather than missing-key lookup.
const jwk = {
  kty: "RSA", e: "AQAB",
  n: "yP4vMXueAbtcnOpOcyOCDQ13VmTHdzKEl5Hf7ABPN92Ay-ZwPA69Uval5EWv1ldbuGn3TDfwK7BgCudkprDs4bBPsRr-zk5UgwGdIkp4Totb--wVjEJvCu3j2Q7mmXxeAz4P-07jXcj1CJApwlgdOdkrUSooF3tP3NEayeLiEuvM6gNsPIrWzCWQxcg7_a72UM2EDSpK7NsJQNnguA2Xb7yB8D2zqEca1RK9FBqwN451KI4ZoskvyPJOQGB-qR_rEZicU5jhm57zHH02GY7JykYiznpN0AVjbjPjAG9i_jezJagD3UR11-0C6kAQJYXY3MYK4rK7GZGQhAmiEMnWRw",
};
const fixtures = new Map([
  [client, {
    client_id: client, client_name: "Disposable fixture",
    redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    token_endpoint_auth_method: "private_key_jwt",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    jwks_uri: keys,
  }],
  [keys, { keys: [{ ...jwk, kid: "untrusted-key-id", alg: "RS256", use: "sig" }] }],
]);
const seen = new Set();

export async function fetchClientMetadataResource(input, init) {
  const req = new globalThis.Request(input, init);
  if (req.method !== "GET" || !fixtures.has(req.url)) throw new Error("Unexpected metadata request in offline smoke");
  seen.add(req.url);
  return globalThis.Response.json(fixtures.get(req.url));
}

export function verifyMetadataReads() {
  if (!seen.has(client) || !seen.has(keys)) throw new Error("Smoke did not exercise both client metadata and JWKS");
}
