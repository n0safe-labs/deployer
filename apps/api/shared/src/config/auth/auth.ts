import { randomBytes } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { eq, sql } from 'drizzle-orm'

import { getErrorMessage } from '@n0safe-labs/errors'

import type { AuthAuditEvent, AuthAuditSink } from '@deployer/auth/audit'
import {
    betterAuthFactory,
    type SsoProviderConfig,
} from '@deployer/auth/server'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import * as authSchema from '@deployer/schema/global/identity/auth'
import { authzEpoch } from '@deployer/schema/global/identity/authz-epoch'

import { createDbSessionCredentialReader } from '../../core/modules/auth/orpc/session-resolver/credential-reader'
import { makeMailSink } from './mail-sink'
import { drizzleStepUpSink, makeHasStepUp } from './step-up-sink'

import type { EnvService } from '../env/env.module'
import type { AuthDatabase } from './database'

/** A string env value, or nothing: the schema's optional keys widen to a union through `EnvService`. */
const optionalString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined

const logger = new Logger('AuthAudit')
const sessionTokenLogger = new Logger('AuthSessionToken')

/**
 * Append auth audit events to `auth_audit_events`.
 *
 * Fire-and-forget by contract: the auth request has already succeeded by the time the hook runs, so failing it because
 * the audit insert failed would turn an observability problem into an outage. The failure is logged instead, with the
 * action so an operator can see what is missing.
 */
function drizzleAuditSink(database: AuthDatabase): AuthAuditSink {
    const insert = (event: AuthAuditEvent): void => {
        // `Promise.resolve().then(...)` on purpose: a synchronous throw from the query builder (a codec
        // rejecting a value, a closed pool) would otherwise escape this fire-and-forget sink into the
        // auth hook that already succeeded. Wrapped, every failure is a logged rejection.
        void Promise.resolve()
            .then(() =>
                database.insert(authAuditEvents).values({
                    action: event.action,
                    actorId: event.actorId ?? null,
                    targetId: event.targetId ?? null,
                    ip: event.ip ?? null,
                    userAgent: event.userAgent ?? null,
                    detail: { ...(event.detail ?? {}), result: 'success' },
                })
            )
            .catch((error: unknown) => {
                logger.warn(
                    `audit write failed for "${event.action}": ${getErrorMessage(error)}`
                )
            })
    }
    return { record: insert }
}

/** What the factory reads from the environment: everything but the secrets, which are passed on their own. */
type AuthEnvValues = Omit<
    Parameters<typeof betterAuthFactory>[1],
    'BETTER_AUTH_SECRET' | 'BETTER_AUTH_SECRETS'
>

/** The platform secret as a ring: the current generation and the earlier ones still accepted, newest first (SEC-101). */
export type AuthSecretRing = {
    readonly generation: number
    readonly value: string
    readonly previous: readonly {
        readonly generation: number
        readonly value: string
    }[]
}

/**
 * A secret for an instance that only PROVISIONS an account (the setup wizard, the admin bootstrap): it uses Better Auth's
 * internal adapter to hash a password and write a user, and signs nothing that leaves the process, so it needs no shared
 * secret, only one that is unguessable.
 */
export const provisioningSecret = (): AuthSecretRing => ({
    generation: 1,
    value: randomBytes(32).toString('hex'),
    previous: [],
})

/**
 * What Better Auth is given for a ring. Before any rotation it is the plain secret, as it always was. After one it is the
 * versioned list (newest first), so sessions and encrypted values sealed under an earlier generation still open; the plain
 * `secret` is then the OLDEST accepted value, which Better Auth uses only to open payloads that predate its versioned format.
 */
function secretsFor(ring: AuthSecretRing) {
    if (ring.previous.length === 0) return { BETTER_AUTH_SECRET: ring.value }
    const oldest = ring.previous[ring.previous.length - 1]
    return {
        BETTER_AUTH_SECRET: oldest?.value ?? ring.value,
        BETTER_AUTH_SECRETS: [
            { version: ring.generation, value: ring.value },
            ...ring.previous.map((entry) => ({
                version: entry.generation,
                value: entry.value,
            })),
        ],
    }
}

export type Auth = ReturnType<typeof createBetterAuth>['auth']

/**
 * Build Better Auth over the Promise-awaitable database facade.
 *
 * Better Auth's `drizzleAdapter` awaits Promise-based Drizzle query builders. Production passes the
 * thenable facade over the app's Effect `GlobalDatabase` handle (`awaitableAuthDatabase`), so every
 * auth query still runs through the Effect pool with no separate pool. The facade is the only
 * Promise seam at this boundary; do not convert these hooks to Effect.
 *
 * @param database - the Promise-awaitable facade over the Effect database handle (`awaitableAuthDatabase`).
 * @param platformSecret - the node's platform secret ring (generated on first boot, rotated by an operator). It is never read
 *   from the environment: the same value must sign sessions on every node, so it comes from the node's own stored config.
 */
export const createBetterAuth = (
    database: AuthDatabase,
    envService: EnvService | AuthEnvValues,
    platformSecret: AuthSecretRing,
    sso: { readonly providers?: readonly SsoProviderConfig[] } = {}
) => {
    // The session purpose ring is also the session-token signing ring: a token minted by
    // identity verifies on every node that holds the same ring. Missing/unreadable values
    // make the hook omit the token rather than fail the auth response.
    const sessionTokenRing = {
        generation: platformSecret.generation,
        current: platformSecret.value,
        previous: platformSecret.previous.map((entry) => ({
            generation: entry.generation,
            key: entry.value,
        })),
    }
    const readCredentialFacts = createDbSessionCredentialReader(database)
    const readAuthzEpoch = async (): Promise<number | null> => {
        try {
            const [row] = await database
                .select({ value: authzEpoch.value })
                .from(authzEpoch)
                .where(eq(authzEpoch.id, 'global'))
                .limit(1)
            return row?.value ?? 0
        } catch {
            return null
        }
    }
    const bumpAuthzEpoch = async (): Promise<void> => {
        try {
            await database
                .insert(authzEpoch)
                .values({ id: 'global', value: 1 })
                .onConflictDoUpdate({
                    target: authzEpoch.id,
                    set: {
                        value: sql`${authzEpoch.value} + 1`,
                        updatedAt: new Date(),
                    },
                })
        } catch (error) {
            // The password change/reset already succeeded inside Better Auth. A failed
            // bump is logged, never surfaced as a failed password change; old session
            // tokens still expire within their 60-second TTL and sessions were revoked.
            sessionTokenLogger.warn(
                `authz epoch bump failed after password change: ${getErrorMessage(error)}`
            )
        }
    }
    return betterAuthFactory(
        database,
        'get' in envService
            ? {
                  DEV_AUTH_KEY: envService.get('DEV_AUTH_KEY'),
                  DEFAULT_ADMIN_EMAIL: envService.get('DEFAULT_ADMIN_EMAIL'),
                  NODE_ENV: envService.get('NODE_ENV'),
                  ENABLE_MASTER_TOKEN: envService.get('ENABLE_MASTER_TOKEN'),
                  ...secretsFor(platformSecret),
                  BASE_URL: envService.get('NEXT_PUBLIC_API_URL'),
                  NEXT_PUBLIC_APP_URL: envService.get('NEXT_PUBLIC_APP_URL'),
                  APP_URL: envService.get('APP_URL'),
                  AUTH_BASE_DOMAIN: envService.get('AUTH_BASE_DOMAIN'),
                  // Without these the GitHub provider would never activate. The WebAuthn
                  // relying party is DERIVED from AUTH_BASE_DOMAIN in the auth factory.
                  GITHUB_CLIENT_ID: optionalString(
                      envService.get('GITHUB_CLIENT_ID')
                  ),
                  GITHUB_CLIENT_SECRET: optionalString(
                      envService.get('GITHUB_CLIENT_SECRET')
                  ),
              }
            : { ...envService, ...secretsFor(platformSecret) },
        {
            // better-auth 1.4's drizzle adapter no longer falls back to the database
            // instance's own schema: without this map it refuses to start with
            // "Schema not found". The tables are this app's schema package, which is
            // also what the migrations create.
            schema: authSchema,
            audit: drizzleAuditSink(database),
            stepUp: drizzleStepUpSink(database),
            hasStepUp: makeHasStepUp(database),
            // `AUTH-015`: a relay when configured, a dev log otherwise, nothing in production without one.
            mail: makeMailSink({
                url:
                    'get' in envService
                        ? envService.get('MAIL_WEBHOOK_URL')
                        : envService.MAIL_WEBHOOK_URL,
                nodeEnv:
                    'get' in envService
                        ? envService.get('NODE_ENV')
                        : envService.NODE_ENV,
            }),
            ...(sso.providers === undefined ? {} : { sso: sso.providers }),
            sessionToken: {
                ring: sessionTokenRing,
                readEpoch: readAuthzEpoch,
                readCredentialFacts,
                bumpEpoch: bumpAuthzEpoch,
            },
        }
    )
}
