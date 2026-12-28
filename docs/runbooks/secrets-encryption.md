# Runbook — secrets encryption at rest (SEC-016)

Applies to every secret the platform stores in Postgres through an `encryptedText` or `encryptedJson` column: GitHub App / OAuth secrets and private keys, GitLab tokens, DNS provider credentials, webhook signing secrets, cluster signing material, and the environment-variable stores (`services`, `preview_environments`, `deployment_rules`; 11 text columns + 3 jsonb documents today — `reseal-secrets` finds them all by probing the schema).

> **Environment maps are sealed as ONE document (PROJ-020).** `encryptedJson` seals the whole JSON value, so the variable NAMES are inside the envelope too (a key called `STRIPE_LIVE_KEY` leaks as much as its value). The column stays `jsonb`; a sealed row is a jsonb string scalar (`"enc:v1:…"`), and a row written before the codec existed is still a real object — it reads as-is until `reseal-secrets --apply --seal-plaintext` rewrites it, which is why step 5 below matters for upgrade installs.

> **Update 2026-11-05 (SEC-100): the root is the node's platform secret.** The sealing root is no longer `DEPLOYER_ROOT_SECRET` /
> `AUTH_SECRET`: it is the platform secret each node generates on its first boot in `node_config` and receives from the fleet
> when it joins, so every node seals and opens with the same value and nobody sets it. There is no fallback key in any
> environment: a node with no platform secret cannot seal or open, and says so. An install that already had a **strong**
> `DEPLOYER_ROOT_SECRET` or `AUTH_SECRET` adopts it as its platform secret the first time one is generated, so what it stored
> stays readable (weak values are not adopted: reseal under the new secret, as below). Back up `node_config.platform_secret`
> the way the steps below say to back up the root. The legacy reader still uses `AUTH_SECRET` until `reseal-secrets` reports zero
> legacy rows. The rest of this page describes the original change; read "root secret" as "platform secret".

> **Rotating the platform secret (SEC-101).** Order: rotate (Settings → Secrets); wait until every node shows the new generation;
> `reseal-secrets --to-current` (dry-run first, then `--apply`) rewrites every value sealed under an earlier generation so it is
> sealed under the current one; the Secrets screen's retire dialog shows how many values still sit under the generation and
> refuses to retire it until that is zero. Retiring makes anything still under it unreadable, which is why the count gates it.

> **Files instead of variables (SEC-020).** A bootstrap secret (`MANAGED_GLOBAL_DB_PASSWORD`, `AUTH_SECRET`, a provider
> credential) may be mounted as a Docker secret: set `<KEY>_FILE` to the mounted path and the app reads it, so the value never
> appears in `docker service inspect` or a process command line. A declared but unreadable file stops the boot. Do not use a
> dev literal from the compose files in a production stack: `MANAGED_GLOBAL_DB_PASSWORD` and `MANAGED_DATABASE_PASSWORD`
> have no default in code.

## Production environment secret validation and rotation (DL-120)

`apiEnvSchema` validates secret env values **only when `NODE_ENV=production`**;
development/test keep accepting dev compose defaults and short test values.
Present/non-empty values for `AUTH_SECRET`, `BETTER_AUTH_SECRET`,
`ACTOR_CLAIM_SECRET`, `DEV_AUTH_KEY`, `DRIZZLE_GATEWAY_MASTERPASS`,
`SETUP_CLAIM_TOKEN`, `MANAGED_GLOBAL_DB_PASSWORD`, `MANAGED_DATABASE_PASSWORD`,
`PLATFORM_DB_PASSWORD`, `SERVICE_DB_PASSWORD`, and
`SERVICE_DB_{IDENTITY,PROJECT,RUNTIME,FLEET,HEALTH}_PASSWORD` are refused in
production when they match known dev defaults (`dev-only-*`, `deployer`,
`local-test-door`, `change-me`, etc.), look like placeholders, or are shorter
than their floor (32 characters for signing/auth/DB secrets; 16 for
`SETUP_CLAIM_TOKEN`, matching the setup app). Absent optional keys keep their
existing absence semantics; `MANAGED_DATABASE_PASSWORD` no longer has a code
default that could silently supply a dev password. Errors name the key and
reason and never echo the supplied value. Production must set strong explicit
random values (for example `openssl rand -base64 48`) or mount each as
`<KEY>_FILE` (for example `AUTH_SECRET_FILE=/run/secrets/auth_secret`).

Rotate secrets manually with explicit operator confirmation; never auto-rotate,
print, or log values, and never rewrite `.env` or regenerate secrets on a
deploy/service restart. Use `<KEY>_FILE` where possible so values stay out of
`docker service inspect` and command lines; an unreadable declared file stops
boot.

- **`AUTH_SECRET` / `BETTER_AUTH_SECRET`**: generate a new value, update both
  (they stay the same value) for every tier app, and recreate those apps
  together. Rotating invalidates existing sessions/cookies. If legacy sealed
  rows still depend on the old root, follow the reseal steps above before
  retiring it.
- **`ACTOR_CLAIM_SECRET`**: separate from `AUTH_SECRET`; update every actor-claim
  signer and verifier together and recreate them. Signers: `bff` and `svc-agent`
  (both mount `serviceAuthContextEdge`). Verifiers (`requireAuth()`):
  `bff`, `svc-agent`, `svc-health`, `svc-identity`, `svc-project`, `svc-runtime`,
  `svc-fleet`. `orchestrator` is not an actor-claim verifier. Dev compose sets
  `bff`'s dev-only default directly and supplies `x-onboarding-gate` to the
  `svc-*` services, including `svc-agent`. Rotating invalidates outstanding
  short-lived actor claims; sessions are unaffected. Replay protection is
  in-process per replica. Production refuses dev placeholders and values shorter
  than 32 characters.
- **`SETUP_CLAIM_TOKEN`**: regenerate only when intentionally reissuing the
  one-time setup claim; rotating invalidates the previously printed claim link
  (already-consumed links stay retired). Update setup and orchestrator
  together, then re-run the wizard claim URL flow.
- **Database passwords** (`MANAGED_GLOBAL_DB_PASSWORD`,
  `MANAGED_DATABASE_PASSWORD`, `PLATFORM_DB_PASSWORD`, `SERVICE_DB_PASSWORD`,
  `SERVICE_DB_<SVC>_PASSWORD`): rotate the role password in Postgres
  (`ALTER ROLE … PASSWORD`) and update the env/secret file in a coordinated
  order, then recreate the consumers and verify connections/backups. Rotating
  these does not change Postgres auth config or volumes; never delete volumes
  to force dev `trust`/initdb settings into an existing cluster.

## What was wrong

The old codec derived its key as `Buffer.from(AUTH_SECRET, "hex")`. For any `AUTH_SECRET` that is not a hex string (the value in `.env.example` is base64) that buffer is **empty**, and the per-value salt that feeds scrypt is stored inside the ciphertext. Such rows could be decrypted by anyone with read access to the database, without any secret. If your `AUTH_SECRET` is not exactly 64 hex characters, **everything written before this change was effectively unprotected**:

```bash
printf %s "$AUTH_SECRET" | grep -Eq '^[0-9a-fA-F]{64}$' && echo "hex: old rows had a real key" || echo "NOT hex: old rows used an EMPTY key"
```

## What changed

- New writes are stored as `enc:v1:{"v":1,"kid":"column:1","nonce":"…","ct":"…"}`: AES-256-GCM under a key derived with HKDF-SHA256 from a **root secret**, with a key id so keys can rotate.
- The root secret is `DEPLOYER_ROOT_SECRET`, falling back to `AUTH_SECRET`. It must be at least 32 characters, not low-variety, not a placeholder.
- **Production refuses to boot** if the root secret is missing or weak. Outside production a missing/weak root falls back to a public dev root with a warning, so local runs keep working (never use it with real data).
- Old rows (`salt:iv:tag:data`) are still readable: the legacy reader uses the old `AUTH_SECRET` derivation, unchanged, so nothing becomes unreadable on deploy.

## Steps

1. **Generate and store a root secret** (keep a backup in your password manager: losing it makes every sealed value unreadable):
    ```bash
    openssl rand -base64 48
    ```
    Set it as `DEPLOYER_ROOT_SECRET` for every service that talks to Postgres. Do **not** remove `AUTH_SECRET` yet: it is still needed to read legacy rows.
2. **Deploy.** The services refuse to start with a weak root, naming the variable to set.
3. **Dry-run the reseal** (writes nothing, never prints values):
    ```bash
    cd apps/api/bff && bun --bun src/cli.ts reseal-secrets
    ```
4. **Apply** (idempotent; safe to interrupt and re-run; each row is updated with a compare-and-set, so a concurrent write is never overwritten):
    ```bash
    bun --bun src/cli.ts reseal-secrets --apply
    ```
    Exit codes: `0` done; `1` some rows could not be decrypted (wrong key / tampered, left untouched) or the run failed; `2` plaintext rows remain (see below).
5. **Plaintext rows.** Rows that are neither sealed nor legacy ciphertext (for example `environment_variables.value` rows stored before encryption existed, migration `0040`) are listed as `plaintext-or-foreign` and left alone. Check them, then seal them with `--apply --seal-plaintext`.
6. **Done when** every column reports `remaining=0`. From then on the legacy read path and `AUTH_SECRET`-as-a-key can be removed (roadmap `EFF-272`).
7. **If the old key was empty (see the check above): rotate the credentials.** Resealing protects them from now on but cannot undo past exposure. Rotate at the provider: GitHub App private keys and client secrets, GitLab tokens, DNS provider API tokens, webhook secrets, and any secret stored in environment variables.

## Known limits

- The column codec cannot bind a value to its row (it never sees the table or the row), so it does not defend against a ciphertext being copied between rows. That arrives with explicit `seal`/`open` in repositories (roadmap `DEC-EFF-19`).
- Rotating the root secret itself is not wired to configuration yet; the key ring supports generations (`current`/`accepted`) and the reseal command can re-seal under a new generation, but the env surface for it is a follow-up.
- `apps/api` (the frozen monolith) still writes the legacy form; it goes away with the cutover.

## Plaintext environment variables and the retired `backfill-env-secrets`

The monolith shipped `backfill-env-secrets` to encrypt `environment_variables.value` rows written before that column was encrypted. It is not ported: `reseal-secrets --apply --seal-plaintext` does the same for every encrypted column, is idempotent, and recognises sealed values by the `enc:v1:` prefix rather than by counting `:` segments (which mistook `postgres://u:p@h:5432/db` for ciphertext). Migration `0040` only warns when rows are still plaintext and names that command.

Migration `0051` does the same for the three `encryptedJson` environment stores (service, preview, deployment rule). A pre-codec row there is a jsonb OBJECT; the sweep seals it in place.

## Environment variables marked secret (PROJ-021)

A service's `secret_environment_variables` lists the KEYS whose value is write-only. It holds names only — never a value — and lives beside the sealed map so a read knows what to mask without opening anything first.

- **Read**: `service.findById`/`list`/`children`/`subtree` return `***` for a key in that list. Non-secret values stay readable. Masking happens in one place (`service.repository.toDto`), the only read seam in svc-project; svc-runtime reads the table directly, so container injection still receives the real value.
- **Update**: send `***` for a secret you did not change — it keeps the stored value. Send a new value to replace it. A `***` with no stored counterpart is dropped, so the sentinel can never be persisted as a value. Omitting `secretEnvironmentVariables` leaves the list untouched; sending it (or `null`) replaces it; a key whose value disappears leaves the list automatically.
- **What is not here yet**: "last changed by/at" per key (needs the `PROJ-029` revision log), a server-side step-up before reveal (`IDEA-024`), and redaction of deployment logs / queue payloads, which is svc-runtime's side (`DEPLOY-063`).
