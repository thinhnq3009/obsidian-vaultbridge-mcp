# AUTH-004 Phase B — verified OAuth request binding

Depends on the separate AUTH-003 runtime prerequisite PR #62. Both PRs target
`develop`; Phase B contains the prerequisite commits until #62 is merged.
This is **not** permission to merge or deploy either PR.

## Trust and lifecycle

1. Experimental HTTP OAuth verifies an active opaque token through the maintained
   Better Auth capability. It checks owner subject, registered enabled client,
   exact issuer/audience/resource, expiry, token type and supported scopes.
2. A server-private request WeakMap holds the immutable verified principal.
   No header, MCP argument, session cookie, decoded JWT or client-selected
   grant/vault ID supplies identity or rights.
3. Resolve **exactly one** live SQLite grant by
   `(principalId, clientId, configured vaultId, configured resource)`. Missing,
   revoked or ambiguous grants produce HTTP 403. Failed bearer verification
   produces HTTP 401 with the protected-resource metadata challenge.
4. Issue a frozen registered OAuth context from that verified object and grant;
   track its access-token expiration independently of the public context fields.
5. Call `createRequestBackend` then `createMcpServer` for this request. Never
   mutate the application backend, policy, index or global config.
6. Re-read the local grant for every backend operation. Revalidate the provider
   token before/after IO and in existing final mutation guards under the path
   lock. Expired/revoked tokens, changed scopes and revoked grants fail closed.
   Release the HTTP transport/server on disconnect, not the shared application.

Phase A's tool/action/path checks, canonical filesystem policy, aliases,
read-only, revision/atomic-write guards, private search projections and
authorization-bound HMAC cursors remain in effect. Scoped Local REST and
privileged status/index/active-file operations remain denied. Authenticated
tool denials use sanitized MCP `isError` results; HTTP 403 is used for absent
request-level vault authorization. HTTP budgets return 429 + Retry-After.

## Optional scoped tool discovery

Set `MCP_OAUTH_SCOPED_DISCOVERY=true` on an existing OAuth HTTP server to
filter `tools/list`. This does not enable OAuth, add a tool to a grant, or
affect STDIO or static-token clients. The default is the full catalog.

Each list request checks the current grant and token, explicit tool names,
required actions and overlapping owner, client and server path scopes.
It returns only ordinary tool descriptors, never grant paths or identities.
Privileged and unsupported operations are omitted. There is no shared catalog
cache; clients should refresh after a grant change.

Discovery is advisory: it does not check file existence or aliases. A listed
operation may need extra permissions depending on its arguments (for example
listing children for a recursive delete). Every call still checks current
permissions, canonical paths and applicable revision guards independently.

## Owner-only consent and grant management

The loopback owner UI/API remains separate from public MCP. All mutations
require the owner session plus exact local Origin/Host/peer, JSON and the
non-simple CSRF header. No management endpoint is an MCP tool.

- During consent, the UI displays the provider-signed client/scopes/resource.
  The owner must enter a non-root subtree and explicitly approve a read-only
  preset. There is no default path, wildcard rule or auto-consent.
- `POST /oauth/grants` accepts `oauth_query`, `principalPermissions` and
  `clientPermissions` only. The signed query supplies the validated client,
  scopes and resource; owner/vault/resource/grant ID are resolved server-side.
  Both permission arrays use the Phase A exact action/path schema; client rules
  also enumerate exact `obsidian_*` tools. Example owner-side JSON:

  ```json
  {
    "oauth_query": "<the current signed provider query>",
    "principalPermissions": [{"path":"Notes","actions":["readNote","search"]}],
    "clientPermissions": [{
      "path":"Notes","actions":["readNote","search"],
      "tools":["obsidian_read_note","obsidian_search_content_advanced"]
    }]
  }
  ```

  Use `Content-Type: application/json`, `X-VaultBridge-CSRF: 1` and the owner
  session, from the local owner origin. Never paste cookies/queries into logs,
  issues or shell history. Write rights require explicit write actions/tools
  **and** a `vault:write` token/consent scope; grants cannot elevate tokens.
- `GET /oauth/grants` lists only this configured owner/vault/resource's grants.
  UI rendering uses textContent, not HTML.
- `POST /oauth/grants/revoke` with `{"grantId":"<owner-managed ID>"}` increments
  the persisted revision and immediately disables the grant. It survives a
  restart and does not disable a different client's local grant.
- The store has a 1024-record ceiling (including revoked records) and bounded
  enumeration. At capacity, new grants fail closed; no automatic deletion of
  security history. Schema remains version 1 in application-owned tables,
  separate from provider tables.

Local grant revocation is **not** upstream refresh-family revocation. If the
owner explicitly regrants a client, still-active tokens for that same
principal/client/resource can use the new grant. There is no durable provider
family identifier to distinguish those tokens safely (#60). Session revocation
and current-access-token revocation are separately checked.

Owner logout, all-session revocation and local password recovery explicitly
revoke **all of that owner's local vault grants**. This conservative policy is
intentional: provider session deletion can detach an opaque token's session
reference, so deleting the session alone did not reliably reject the token in
the live test. The local authorization layer then denies with **403** when the
provider still considers the token active; when sign-out invalidates the token
at the provider, the request returns **401** instead. Neither outcome is a
claim of provider grant-family invalidation. Regrant requires
explicit owner action. This mitigation does not alter provider tables or solve
#60's refresh-family/concurrency contract.

## Validation and outstanding gates

### Local opt-in quick start

Use a supported Node release and a **disposable test vault** first. Keep this
separate from any running instance. The same private auth directory must be
used for both commands:

```sh
npm ci
npm run build

# Owner is created automatically on first owner-auth or OAuth startup.
# --stdio prevents unrelated HTTP deployment settings from affecting setup.
npm start -- owner-auth --stdio --vault /absolute/test-vault \
  --auth-directory /absolute/private/auth-data --owner-port 39146

# Stop owner-auth before starting runtime (single-process SQLite lock).
# In a separate invocation after setup:
MCP_AUTH_MODE=oauth MCP_OAUTH_ENABLED=true \
MCP_OAUTH_ISSUER=http://127.0.0.1:39145/api/auth \
MCP_ALLOWED_HOSTS=127.0.0.1 MCP_VAULT_ID=local-test-vault \
MCP_AUTH_DIRECTORY=/absolute/private/auth-data \
npm start -- --http --host 127.0.0.1 --port 39145 \
  --vault /absolute/test-vault
```

Unset `MCP_AUTH_TOKEN` for OAuth: modes cannot be combined. Auth data must be
outside the vault and outside any other vault. Do not paste the setup token,
cookie or access/refresh tokens into shell history, issues or logs.

Configure a **CIMD-capable OAuth client** with resource
`http://127.0.0.1:39145/mcp` and scopes `vault:read offline_access` (add
`vault:write` only when granting exact write actions through the owner API).
The client must provide its public HTTPS metadata document with the exact
callback URI and use Authorization Code + PKCE S256; DCR remains disabled.
Missing bearer credentials to `/mcp` return the discovery challenge. Follow
the client's browser authorization, log in on the separate owner UI, enter an
explicit subtree such as `Notes`, and approve. The UI preset permits read-only
operations in that subtree, not root traversal or writes. Access requires both
the token scopes and this local grant. Revoke from the owner account page.

For non-loopback deployments, use an exact canonical HTTPS issuer, explicit
Host allowlist and trusted TLS termination (`MCP_HTTP_TLS_PROXY=true`). Keep
the owner listener private and use a browser on the server machine. These
examples do not bypass #60 risk review or prove a particular external client's
interoperability.

### Executable evidence

Disposable live tests exercise owner login → signed consent → S256 → opaque
token → actual MCP client/tool, sibling/write/privileged denials, parallel
clients with distinct subtrees, scoped search/cursor replay, token/grant scope
intersection, restart persistence, local-grant and current-access-token
revocation at final commit, expiry/foreign-server rejection, management CSRF
and sanitized logging. Only external CIMD IO is replaced by deterministic
fixtures. Phase A's comprehensive malicious-input/backend/tool tests remain
part of the full suite.

The served UI is also exercised with JSDOM DOM events and real loopback HTTP:
login form → session cookie → signed consent preview → explicit subtree grant
→ approve → provider callback/code → token exchange → actual MCP read, sibling
denial and write denial. Only document navigation is simulated because JSDOM
does not implement it. Separate raw-HTTP regressions send real browser Fetch
Metadata headers, proving cross-site top-level login/consent navigation works
while iframe/API/mutation CSRF protections remain enforced. This is not a real
Chrome/ChatGPT or remote deployment test.

The CI matrix is explicitly enabled for this Phase B PR into develop:
Linux/macOS/Windows, Node 22.23.4 and 24.22.1, plus dependency audits. Local
Linux tests do not stand in for pending CI or real remote DNS/TLS/proxy/ChatGPT
interop. No throughput/latency benchmark or multi-worker operation is claimed.
SQLite remains single-process locked. SDK v1 transport is preserved;
2026-07-28 wire-protocol migration is not included.

OAuth remains **default-off**, explicit opt-in only pending #60 residual-risk
review. Its known-fail diagnostic is unchanged and must not be represented as
passing. Security/release gates #55–57 and #58 remain separate. Required ChatGPT
review needs the workspace Project/chat connected; local regression tests are
not independent review.

## Rollback

Stop the HTTP process, disable OAuth and select static token or STDIO to return
to global policy. Revert Phase B to the #62 prerequisite to restore the
verified-but-no-grant 403 barrier; revert #62 too to remove experimental runtime.
Keep the additive grant/provider tables; do not drop owner tables. Back up and
restore matching SQLite/WAL/session.key only with the service stopped.

## #48 — one local grant revision per tool invocation

Tool admission captures the live local grant revision. Its AsyncLocalStorage
binding carries a reader that still rereads the grant for every operation,
but returns no grant after any revision change. Every backend operation,
search-folder check and final admission check uses that same binding. A paused
tool cannot resume under newly granted paths or become valid again after a
revoke/regrant cycle, including a no-op. A new tool invocation may use the
newly approved grant. Parallel tools retain independent bindings.

Two disposable regressions failed before the change: a paused read returned
Secret content after its Notes grant was replaced, and a no-op succeeded after
an identical grant was revoked/recreated. Both now deny with ACCESS_DENIED;
fresh invocations and a different client still work. Existing search/cursor,
symlink, revision, read-only and live-token checks remain active.

This prevents a running tool from adopting replacement local rights. It does
not bind tokens to upstream grant families: still-active tokens can use a new
local grant on a future invocation, as already documented under #60. No
production auth-mode or release gate changes.
