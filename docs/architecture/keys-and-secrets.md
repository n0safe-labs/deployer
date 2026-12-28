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

### Auth and actor-claim secrets

`AUTH_SECRET` signs Better Auth sessions and cookies across the tier apps;
`BETTER_AUTH_SECRET` follows the same value. `ACTOR_CLAIM_SECRET` is a SEPARATE
signing key for short-lived, audience-bound actor claims carried in
`x-actor-claim` between peers (never reuse `AUTH_SECRET`: rotating one must not
invalidate the other). An unset or blank secret disables the actor-claim path
and keeps the legacy credential path; it does not reject sessions. Production
refuses a dev placeholder or a value shorter than 32 characters for
`ACTOR_CLAIM_SECRET`.

- **Signers** (`serviceAuthContextEdge`): `bff` and `svc-agent` resolve the
  caller's session and mint claims per audience.
- **Verifiers** (`requireAuth()`): the shared auth middleware verifies
  `x-actor-claim` with `verifyClaim` in `bff`, `svc-agent`, `svc-health`,
  `svc-identity`, `svc-project`, `svc-runtime` and `svc-fleet`. Audience is the
  service name without one leading `svc-` (for example `svc-project` →
  `project`), derived from `SERVICE_NAME`, `OTEL_SERVICE_NAME` or `DB_SERVICE`.
  Invalid, expired, wrong-audience, tampered, replayed or non-actor claims fail
  closed with no raw-credential/context fallback. The replay guard is in-process
  per replica, not shared across replicas. `orchestrator` is not an actor-claim
  verifier (it uses the separate system-actor/claim-purpose projection).
- Raw credentials still travel beside claims as transitional compatibility.

Dev compose supplies explicit dev-only defaults to `bff` directly and via
`x-onboarding-gate` to the other tier/worker services — the `svc-*` apps
(`svc-health`, `svc-identity`, `svc-project`, `svc-runtime`, `svc-fleet`,
`svc-agent`, `svc-jobs`, `svc-orchestrator`) and the `*-worker` services — so
every local session and claim check agrees. The shared
common API base carries only
`${AUTH_SECRET:-}` / `${ACTOR_CLAIM_SECRET:-}` placeholders and no dev literal;
production MUST set real, strong random values (or mount `<KEY>_FILE` Docker
secrets) and never rely on the dev defaults. Production `apiEnvSchema` rejects
known dev defaults/placeholders and short values for the auth/claim and
database secret env keys (errors name the key, never the value); rotate
manually with operator confirmation per `docs/runbooks/secrets-encryption.md`.

### Background identity

`OBSERVABILITY_BACKGROUND_API_KEY` is the BFF's background identity: the alert
evaluator and backup scheduler have no request session, so it is the only
credential a background fiber presents. It must be owned by an administrator and
capped with `metadata.credentialRole = operator` — the lowest role that can read
all five platform metrics, because the runtime backup list is restricted to
`superAdmin`/`admin`/`operator`; the other four need only `platform-read`.

Behavior by state:

- **Unset or whitespace-only** — treated as absent. The alert evaluator reports
  the five service reads as `notChecked` and warns once per process
  (`BACKGROUND_CREDENTIAL_MISSING`), instead of five 401s a minute; the backup
  scheduler records a refused tick naming the variable
  (`SCHEDULER_NO_BACKGROUND_CREDENTIAL`) instead of fanning out. Request-path
  reads still use the caller's own session.
- **Set but invalid, revoked or under-scoped** — the key is presented and the
  services answer 401/403. The evaluator records the failed sources as
  `notChecked`/denied, and the scheduler records
  `SCHEDULER_CREDENTIAL_REFUSED`, telling the operator to check the key's owner
  and `operator` ceiling; manual backups still use the operator session.

Mint it with `bun run scripts/provision-observability-key.ts --apply` (dry run by
default; it refuses `NODE_ENV=production`). The raw key is printed once; put that
line in `.env.local` and never commit it. Compose interpolates the variable at
container creation, so **recreate the BFF** after changing `.env.local` for the
running process to see it (`bun run dev:filter all up -d --no-build --force-recreate bff`).
To rotate: run `--apply --replace` (one transaction disables/revokes the old
`observability-background` row and inserts the new key), replace the `.env.local`
line, and recreate the BFF. The script needs `pg`/`drizzle-orm` from an app
workspace; inside the running dev stack run it from the orchestrator container:

```bash
docker cp scripts/provision-observability-key.ts nextjs-nestjs-svc-orchestrator-dev:/app/apps/api/tier/orchestrator/provision-observability-key.tmp.ts
docker exec -w /app/apps/api/tier/orchestrator nextjs-nestjs-svc-orchestrator-dev bun --bun provision-observability-key.tmp.ts --apply --replace
docker exec nextjs-nestjs-svc-orchestrator-dev rm -f /app/apps/api/tier/orchestrator/provision-observability-key.tmp.ts
```

Verify with read-only log checks, e.g.
`docker logs nextjs-nestjs-bff-dev --since 5m 2>&1 | grep -cE 'Invalid API key|Authentication required|Platform metric .* not read'`
— never print the key or dump the container environment.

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
