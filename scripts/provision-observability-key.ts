#!/usr/bin/env -S bun
/**
 * `scripts/provision-observability-key.ts` — mint the alert evaluator's background API key.
 *
 * The BFF's alert evaluator runs on a background fiber with no request session. It reads the five platform
 * metrics from fleet, runtime and identity; without a credential every leg answers 401 once a minute. This
 * host-only script creates the ONE key the evaluator presents as `x-api-key`.
 *
 * ── WHICH KEY, AND WHY `operator` ─────────────────────────────────────────────
 * Better Auth keys belong to a user and carry the account's real session; the key row's
 * `metadata.credentialRole` caps that session (`AUTH-056`). The runtime backup list is restricted to
 * `PLATFORM_DB_BACKUP_ROLES = ['superAdmin','admin','operator']`, while the other four reads need only
 * `platform-read` (`node:read`, `cluster:read`, `edge:read`, `analytics:read`, `settings:read`).
 * `operator` is therefore the LOWEST role that can read all five; `viewer` would make the backup leg a
 * permanent 403.
 *
 * There is no dedicated service principal to choose. A `user` row without a credential provider is still an
 * account, and inventing one is auth surgery this script deliberately avoids. The key is owned by the
 * default administrator — the `DEFAULT_ADMIN_EMAIL` account, the `--owner-email` account, or the single
 * `superAdmin` row. Better Auth resolves a key to its owner's session and the session resolver caps it to
 * the recorded `operator` role, so the owner only lends the account; the key never outranks `operator`.
 *
 * ── WHY A RAW INSERT IS SAFE ──────────────────────────────────────────────────
 * Better Auth's api-key plugin stores only a digest, never the raw key. Verified against
 * `@better-auth/api-key@1.7.30`: `defaultKeyHasher` computes SHA-256 and encodes the 32 bytes as
 * unpadded base64url (`base64Url.encode(…, { padding: false })`), i.e. 43 characters. The plugin's
 * `defaultKeyGenerator` emits the `dk` prefix followed by 64 A–Z/a–z characters. This script emits
 * `dk_` plus 64 letters: the underscore is also what the BFF edge's `Authorization: Bearer dk_…`
 * reader accepts, while the plugin hashes the whole string as presented. The row's `permissions`
 * column must carry the operator statement map: the session resolver reads it as the key's recorded
 * permission set, and an empty map would deny every capability.
 *
 * Dry run by default. `--apply` writes the row and prints the raw key ONCE, plus the exact
 * `.env.local` line. When an enabled `observability-background` row already exists, the script refuses
 * by default; pass `--replace` (alias `--rotate`) with `--apply` to disable/revoke the existing rows
 * and insert the new key in one transaction (rows are never deleted). It refuses to run with
 * `NODE_ENV=production` and never edits `.env.local` itself.
 *
 *   bun run scripts/provision-observability-key.ts
 *   bun run scripts/provision-observability-key.ts --apply
 *   bun run scripts/provision-observability-key.ts --apply --replace
 *   bun run scripts/provision-observability-key.ts --database-url postgres://… --apply
 *   SERVICE_DB_IDENTITY_URL=postgres://… bun run scripts/provision-observability-key.ts --apply
 *   bun run scripts/provision-observability-key.ts --owner-email owner@example.com --apply
 *
 * The key lives in `identity_db`. An explicit `--database-url` wins; otherwise
 * `SERVICE_DB_IDENTITY_URL` is used, else the URL is resolved for the identity role from
 * `SERVICE_DB_IDENTITY_PASSWORD` and the `MANAGED_GLOBAL_DB_*` server parts. It never falls back to the
 * global ops database. No password is written to a command line or a tracked file.
 */
import { createHash, randomInt, randomUUID } from 'node:crypto'

import { layer as pgClientLayer } from '@effect/sql-pg/PgClient'
import * as PgDrizzle from 'drizzle-orm/effect-postgres'
import { eq } from 'drizzle-orm'
import { Effect, Redacted } from 'effect'

import { SYSTEM_ROLES_TABLE, platformRoleRank } from '@deployer/auth/authz'
import { resolveServiceDbUrl, type ManagedGlobalDbEnv } from '@deployer/env'
import { apikey, user } from '@deployer/schema/global/identity/index'

/** The one row this script owns; a second run refuses instead of minting a duplicate secret. */
const KEY_NAME = 'observability-background'

/** The ceiling the key records; see the header for why this is the lowest usable role. */
const KEY_ROLE = 'operator'

/** The plugin's default raw-key alphabet and length. */
const KEY_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const KEY_LENGTH = 64

type Options = {
    readonly apply: boolean
    readonly databaseUrl?: string
    readonly ownerEmail?: string
    readonly replace: boolean
}

type Owner = {
    readonly id: string
    readonly email: string
    readonly role: string | null
}

/** `--apply` is the only write switch; every other argument is a read-only override. */
function parseArgs(argv: readonly string[]): Options {
    let apply = false
    let databaseUrl: string | undefined
    let ownerEmail: string | undefined
    let replace = false

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        switch (argument) {
            case '--apply':
                apply = true
                break
            case '--replace':
            case '--rotate':
                replace = true
                break
            case '--database-url': {
                const value = argv[index + 1]
                if (value === undefined || value === '') {
                    throw new Error('--database-url needs a value')
                }
                databaseUrl = value
                index += 1
                break
            }
            case '--owner-email': {
                const value = argv[index + 1]
                if (value === undefined || value === '') {
                    throw new Error('--owner-email needs a value')
                }
                ownerEmail = value
                index += 1
                break
            }
            default:
                throw new Error(
                    `unknown argument "${argument ?? ''}"; use --apply, --replace (or --rotate), --database-url <url> or --owner-email <email>`
                )
        }
    }
    return { apply, databaseUrl, ownerEmail, replace }
}

/**
 * A raw key in the shape both readers accept.
 *
 * The plugin verifies by digest and length, not by re-running its generator, so the underscore is safe;
 * it also makes `Authorization: Bearer dk_…` work at the BFF edge.
 */
function rawApiKey(): string {
    let key = 'dk_'
    for (let index = 0; index < KEY_LENGTH; index += 1) {
        key += KEY_ALPHABET.charAt(randomInt(0, KEY_ALPHABET.length))
    }
    return key
}

/**
 * The plugin's storage digest: unpadded base64url of the SHA-256 bytes.
 *
 * Verified against `@better-auth/api-key@1.7.30`'s exported `defaultKeyHasher`
 * (`base64Url.encode(new Uint8Array(hash), { padding: false })`), not guessed from the docs.
 */
function keyDigest(raw: string): string {
    const digest = createHash('sha256').update(raw).digest('base64url')
    if (!/^[A-Za-z0-9_-]{43}$/u.test(digest)) {
        throw new Error(
            `the computed digest is not a 43-character base64url sha256: "${digest}"`
        )
    }
    return digest
}

/** The transport statement map the session resolver flattens back into permission strings. */
function statementOfPermissions(
    permissions: readonly string[]
): Record<string, string[]> {
    const statement: Record<string, string[]> = {}
    for (const permission of permissions) {
        const separator = permission.indexOf(':')
        if (separator <= 0) continue
        const resource = permission.slice(0, separator)
        const action = permission.slice(separator + 1)
        if (action === '') continue
        const actions = statement[resource] ?? []
        if (!actions.includes(action)) actions.push(action)
        statement[resource] = actions
    }
    return statement
}

/** The identity_db connection URL, from the same resolver the identity service uses. */
function databaseUrlOf(options: Options): string {
    const explicit = options.databaseUrl?.trim()
    if (explicit !== undefined && explicit !== '') return explicit

    const managed: ManagedGlobalDbEnv = {
        enabled: process.env.MANAGED_GLOBAL_DB_ENABLED === 'true',
        url: process.env.MANAGED_GLOBAL_DB_URL,
        host: process.env.MANAGED_GLOBAL_DB_HOST ?? 'global-db',
        port: Number(process.env.MANAGED_GLOBAL_DB_PORT ?? 5432),
        user: process.env.MANAGED_GLOBAL_DB_USER ?? 'deployer',
        password: process.env.MANAGED_GLOBAL_DB_PASSWORD,
        name: process.env.MANAGED_GLOBAL_DB_NAME ?? 'deployer',
        image: process.env.MANAGED_GLOBAL_DB_IMAGE ?? 'postgres:16-alpine',
    }
    try {
        return resolveServiceDbUrl('identity', process.env, managed)
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(
            `no identity_db URL: pass --database-url, set SERVICE_DB_IDENTITY_URL, or set SERVICE_DB_IDENTITY_PASSWORD with MANAGED_GLOBAL_DB_* (${detail}); the global ops database is not a fallback`
        )
    }
}

/** The administrator who owns the key; never a newly invented account. */
function resolveOwner(
    database: PgDrizzle.EffectPgDatabase,
    requestedEmail: string | undefined
): Effect.Effect<Owner, Error> {
    return Effect.gen(function* () {
        const email = requestedEmail ?? process.env.DEFAULT_ADMIN_EMAIL?.trim()
        if (email !== undefined && email !== '') {
            const [account] = yield* database
                .select({ id: user.id, email: user.email, role: user.role })
                .from(user)
                .where(eq(user.email, email.toLowerCase()))
                .limit(1)
            if (account === undefined) {
                return yield* Effect.fail(
                    new Error(
                        `no account with email ${email}; create it through setup or pass --owner-email`
                    )
                )
            }
            return account
        }

        const admins = yield* database
            .select({ id: user.id, email: user.email, role: user.role })
            .from(user)
            .where(eq(user.role, 'superAdmin'))
            .limit(2)
        if (admins.length === 0) {
            return yield* Effect.fail(
                new Error(
                    'no superAdmin account to own the key; set DEFAULT_ADMIN_EMAIL or pass --owner-email'
                )
            )
        }
        if (admins.length > 1) {
            return yield* Effect.fail(
                new Error(
                    'several superAdmin accounts; pass --owner-email (or set DEFAULT_ADMIN_EMAIL) to choose the owner'
                )
            )
        }
        const [admin] = admins
        if (admin === undefined) {
            return yield* Effect.fail(
                new Error('no superAdmin account to own the key')
            )
        }
        return admin
    })
}

async function main(): Promise<void> {
    if (process.env.NODE_ENV === 'production') {
        throw new Error(
            'refusing to provision a dev background key with NODE_ENV=production; mint it through the identity API instead'
        )
    }

    const options = parseArgs(process.argv.slice(2))
    const role = SYSTEM_ROLES_TABLE[KEY_ROLE]
    if (role === undefined) {
        throw new Error(
            `the authz catalogue does not declare the "${KEY_ROLE}" role`
        )
    }

    const program = Effect.gen(function* () {
        const database = yield* PgDrizzle.makeWithDefaults()
        const owner = yield* resolveOwner(database, options.ownerEmail)
        if (platformRoleRank(owner.role) < platformRoleRank(KEY_ROLE)) {
            return yield* Effect.fail(
                new Error(
                    `the owner ${owner.email} holds "${owner.role ?? 'none'}", which cannot lend a "${KEY_ROLE}" key; use an operator, admin or superAdmin account`
                )
            )
        }

        const named = yield* database
            .select({
                id: apikey.id,
                start: apikey.start,
                enabled: apikey.enabled,
            })
            .from(apikey)
            .where(eq(apikey.name, KEY_NAME))
            .limit(10)
        const existing = named.find((row) => row.enabled !== false)
        if (existing !== undefined && !options.replace) {
            return yield* Effect.fail(
                new Error(
                    `an enabled "${KEY_NAME}" key already exists (${existing.id}, starts ${existing.start ?? '?'}); re-run with --replace (or --rotate) to disable/revoke it and mint a replacement in one transaction`
                )
            )
        }

        const permissions = statementOfPermissions(role.permissions)
        const raw = rawApiKey()
        const digest = keyDigest(raw)
        const now = new Date()

        console.log('Background credential plan:')
        console.log(`  owner:       ${owner.email} (${owner.role ?? 'none'})`)
        console.log(`  key name:    ${KEY_NAME}`)
        console.log(`  ceiling:     ${KEY_ROLE}`)
        console.log(`  start:       ${raw.slice(0, 6)}…`)
        console.log(
            `  digest:      sha256/base64url (${String(digest.length)} chars, verified against @better-auth/api-key)`
        )
        console.log(
            `  permissions: ${Object.keys(permissions).sort().join(', ')}`
        )
        if (named.length > 0) {
            console.log(
                `  replace:     ${String(named.length)} existing "${KEY_NAME}" row(s)${
                    options.replace
                        ? ' will be disabled/revoked (never deleted)'
                        : ' already exist (pass --replace to rotate)'
                }`
            )
        }

        if (!options.apply) {
            console.log(
                '\nDry run: nothing written. Re-run with --apply to insert the row and print the raw key once.'
            )
            return
        }

        yield* database.transaction((tx) =>
            Effect.gen(function* () {
                if (options.replace) {
                    yield* tx
                        .update(apikey)
                        .set({
                            enabled: false,
                            revokedAt: now,
                            expiresAt: now,
                            updatedAt: now,
                        })
                        .where(eq(apikey.name, KEY_NAME))
                }
                yield* tx.insert(apikey).values({
                    id: randomUUID(),
                    configId: 'default',
                    name: KEY_NAME,
                    start: raw.slice(0, 6),
                    prefix: 'dk',
                    key: digest,
                    referenceId: owner.id,
                    enabled: true,
                    rateLimitEnabled: true,
                    rateLimitTimeWindow: 60 * 60 * 1000,
                    rateLimitMax: 1_000,
                    requestCount: 0,
                    permissions: JSON.stringify(permissions),
                    metadata: JSON.stringify({ credentialRole: KEY_ROLE }),
                    createdAt: now,
                    updatedAt: now,
                })
            })
        )

        console.log(
            options.replace && named.length > 0
                ? `\nReplaced "${KEY_NAME}" for ${owner.email} (previous row(s) disabled/revoked, never deleted).`
                : `\nProvisioned "${KEY_NAME}" for ${owner.email}.`
        )
        console.log('Raw key (shown once):')
        console.log(`OBSERVABILITY_BACKGROUND_API_KEY=${raw}`)
        console.log(
            '\nAdd or replace the OBSERVABILITY_BACKGROUND_API_KEY line in .env.local (the script never edits it), then recreate the BFF: the running container keeps its old environment until compose recreates it.'
        )
    })

    await Effect.scoped(program).pipe(
        Effect.provide(
            pgClientLayer({ url: Redacted.make(databaseUrlOf(options)) })
        ),
        Effect.runPromise
    )
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
})
