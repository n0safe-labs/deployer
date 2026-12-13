# Keys and secrets

How the platform mints credentials, rotates them, and keeps provider secrets out
of reads and build logs.

## API keys

An API key is a `apikey` row owned by one account. Better Auth stores only the
SHA-256 digest; the raw key exists in the create/rotate response once. The row's
`role` is the capability CEILING — a platform role ranked strictly below the
caller's own, and every permission of it must already be held by the caller.
Better Auth turns a key into a session for its owner, and the session resolver
downgrades that session to the recorded `credentialRole` (`AUTH-056`).

`scope_type`/`scope_id`/`scope_project_id` LABEL the resource the credential was
minted for (`platform`, `project`, `environment`). Scope never widens capability;
it is what lets the key list and audit trail say "this CI key is for web/prod".

Rotation (`apiKey.rotate`) mints a replacement with the same role and scope and
sets the old row's `expires_at` to the end of the overlap window (default 24 h,
max 72 h). Better Auth's ordinary expiry check enforces the dual-key period, so
no second auth hook is needed. Revocation is soft: `enabled = false`, `revoked_at`
set and the expiry moved to the past, while the row stays for the audit trail.
Renaming changes only the name.

Rows created before ceilings existed read as `legacy`; they cannot be rotated and
should be replaced instead.

### Background identity

`OBSERVABILITY_BACKGROUND_API_KEY` is the BFF's background identity: the alert
evaluator and backup scheduler have no request session, so it is the only
credential a background fiber presents. It must be owned by an administrator and
capped with `metadata.credentialRole = operator` — the lowest role that can read
all five platform metrics, because the runtime backup list is restricted to
`superAdmin`/`admin`/`operator`; the other four need only `platform-read`.

When it is absent the evaluator degrades: the five service reads are reported as
`notChecked` and the process warns once, instead of five 401s a minute. Mint it
with `bun run scripts/provision-observability-key.ts --apply` (dry run by default;
it refuses `NODE_ENV=production`), put the printed line in `.env.local`, and
recreate the BFF so compose interpolation sees it.

## App secrets

An `environment_variables` row is encrypted at rest unconditionally. A secret row
also carries a GENERATION:

- `value` — the active generation;
- `previous_value` / `previous_version` — the generation a running workload may
  still be using, retained only while an overlap is open;
- `rotated_at` — when the active generation replaced the previous one.

`EnvironmentVariableService.rotate` stores a new value and moves the old one into
the previous generation. Reads always resolve the ACTIVE generation. The previous
one is retired lazily on the next read once the scope has a successful deployment
newer than `rotated_at` (`latestSuccessfulDeploymentAt`), because that is the first
moment every workload has the new value. Nothing auto-rotates and no deploy is
triggered by a rotation.

## Secret scanning

`@deployer/shared/core/modules/secrets/scan` recognises provider credential shapes
(AWS, GitHub, GitLab, Slack, Stripe, Google, PEM private keys, JWTs, and a
low-confidence contextual assignment rule). It reports findings with offsets, a
redacted preview and a fingerprint; it never stores the match.

- Environment writes scan a FIXED, unmarked value. Policy `block` (default)
  refuses it with a message naming the provider; `redact` stores
  `[REDACTED:<provider>]` and flips the row to secret. A row the operator marked
  secret is expected to carry a credential: the finding is recorded but the write
  is allowed. Every finding lands in `secret_scan_findings`.
- Reads re-scan non-secret rows so a legacy value pasted before scanning existed
  is withheld (`value: null`, `valueRedacted: true`) instead of echoed.
- Build logs use the narrow `BuildLogSecretGuard` port: the log store owns
  persistence and receives the redacted entry plus the findings to record. The
  default redacts (a leaked credential in a failed build is evidence), and
  `block` tells the writer not to persist the line.
