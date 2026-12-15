# Owner storage hardening and CodeQL follow-up

Tracking: #55 (alert 7), #56 (alert 8), #57 (alert 9). This is partial
remediation and source-level triage, not approval to close the issues, dismiss
alerts, or enable OAuth publicly.

## Storage (#55 / #56)

`openAuthStorage` is called by `createOwnerAuth`; its returned secret and
SQLite connection feed the identity provider. Initialization continues to
require private app data outside the vault, owner-only POSIX permissions or
Windows DACLs, and an exclusive directory lock.

### #56 — reserve the database before generating its key

When the key is missing, initialization exclusively creates the empty database
first. A pre-existing database rejects startup without generating a new key.
The new database descriptor stays open through initialization. On failure,
the descriptor is closed and the lock released; rollback never unlinks the
database by pathname. A competing key is preserved, and an interrupted
initialization may leave an empty reservation. Without a valid key, startup
then fails closed. Restore a matching backup, or have the owner verify that
this was an unused new installation before resetting it while stopped.
This does not make SQLite's pathname-based opening atomic.

### Other storage checks

- Optional-file inspection uses `lstat` and treats only `ENOENT` as absence.
  Dangling links cannot masquerade as missing keys, databases or sidecars.
- Existing key and database files are opened with no-follow/non-blocking flags
  where supported. File type, link count, ownership and mode are checked on
  the open descriptor. Device/inode identity must agree with the pathname.
- Session key reads use that descriptor, not a later pathname open. Reads
  stop at 65 bytes; only an unchanged 64-byte base64url key is accepted.
  Path replacement during the read fails closed.
- Creation remains exclusive (`wx`); a competing file is never overwritten.
  Existing databases with a missing key still fail closed without generating
  a replacement key.
- The SQLite pathname is compared with its pinned descriptor before PRAGMAs
  and after initialization. Initialization failure closes the connection and
  descriptor and releases the directory lock, even if cleanup throws.

Regression coverage: `test/authStorageRaces.test.ts` exercises malformed and
oversized keys, restart persistence, exclusive creation, missing-key recovery
failure, pathname replacement before open and after key open, and dangling
symlinks. Existing owner-auth coverage retains WAL, migrations, hard-link and
permission rejection, locking and recovery checks.

### #55 — directory checks after locking

Before any key or database operation, initialization rechecks vault separation,
directory type and identity (using full-width device and inode values), POSIX
ownership and permissions, and the expected private files after the asynchronous
lock acquisition. On Windows the DACL is then reapplied. A failed check releases
the lock. Disposable tests cover a changed directory, a new vault marker and
(on POSIX) changed permissions; they are not a Windows ACL sign-off.

### Remaining trust boundary

`node:sqlite` accepts a **pathname**, not an already-validated descriptor.
Identity comparisons detect ordinary persistent swaps but cannot make its
open atomic against a malicious writer that swaps entries away and back.
The same limitation applies to directory/ancestor changes, SQLite sidecars,
and Windows ACL pathname operations. No claim is made that a same-user
attacker with write access to private app data is sandboxed.

Do not close #55 or #56 until the exact scanner paths and supported-platform
behavior have been reviewed on the final SHA. Eliminating all pathname races
would require an explicitly reviewed change to the storage/trust model; do
not suppress CodeQL merely because a test suite passes.

## Test credential flow (#57)

Historical source inspected:
`c02b0bd0b7a29f5be561c7e9dd22f562606dca59:test/ownerAuth.test.ts`.
Its `enroll()` read `setup-token` from a disposable `mkdtemp` fixture and
passed it to `post("/setup", ...)`. The listener in `src/auth/http.ts` binds
the numeric address `127.0.0.1` and derives `origin` from that bound port.
No real vault or user setup token is used by this fixture. The current
bootstrap no longer uses that enrollment flow. The recovery fixture now
keeps its disposable file token in process: the HTTP request carries an
independent, randomly generated marker. A test-only wrapper checks the marker
and calls the real owner service with the local token. The wrapper is
restored after the test. Production token handling is unchanged.

The test still exercises the HTTP route, password replacement and revocation
of the prior session. It verifies rejection of an incorrect marker, replay
after success, and expiry at the service boundary. The original file value
is never passed to the request helper. The POST helper separately enforces
the fixture's exact numeric loopback origin and port, uses a one-off HTTP
agent, and rejects redirects. Its tests cover alternate targets, the Node
environment-proxy mode, and redirect refusal with synthetic data.

The earlier PR #84 scan flagged `test/loopbackRequest.ts` (alert #20).
These changes remove the source-to-request dependency rather than suppressing
a query. Confirm final-SHA CodeQL and obtain independent review before
closing #57. A passing workflow alone is not a scanner disposition.

Historical flow: PR #54 head `c02b0bd0b7a29f5be561c7e9dd22f562606dca59`,
`test/ownerAuth.test.ts:47`, alert 9, conversation
https://github.com/thinhnq3009/obsidian-vaultbridge-mcp/pull/54#discussion_r4380176611.
On 2026-11-03 the alert API reported historical alert 9 dismissed, with its
latest develop instance at `79d9c56`. This is not reviewer approval or a
remediation verdict. No alert disposition or conversation was changed; check
the final PR's CodeQL and independently review the evidence before closure.
