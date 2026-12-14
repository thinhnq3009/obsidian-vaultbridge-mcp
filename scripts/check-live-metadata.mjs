// Explicit, informational HTTPS check. No MCP server, vault or tokens involved.
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { z } from "zod";

const client = "https://chatgpt.com/oauth/client.json";
const keys = "https://chatgpt.com/oauth/jwks.json";
async function read(url, schema) {
  const response = await fetchClientMetadataResource(url, { method: "GET", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Metadata unavailable");
  return schema.parseAsync(await response.json());
}

console.log("Actual ChatGPT connector interoperability: NOT RUN");
try {
  await read(client, z.object({
    client_id: z.literal(client),
    redirect_uris: z.array(z.string()).refine(values => values.some(value => value === "https://chatgpt.com/connector_platform_oauth_redirect")),
    token_endpoint_auth_method: z.literal("private_key_jwt"),
    jwks_uri: z.literal(keys),
  }));
  await read(keys, z.object({ keys: z.array(z.object({ kty: z.string().min(1) })).nonempty() }));
  console.log("Live metadata diagnostic: PASS (client and key documents only)");
} catch {
  console.error("Live metadata diagnostic: FAIL (network, HTTP status or metadata contract)");
  process.exitCode = 1;
}
