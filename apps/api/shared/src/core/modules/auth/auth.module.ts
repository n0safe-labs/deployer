import { eq } from 'drizzle-orm'
import { Effect } from 'effect'

import { apiKeyCredential, permissionsOfStatement } from '@deployer/auth/authz'
import {
    normalizeIpAllowlist,
    trustedProxyHeadersFromEnv,
} from '@deployer/auth/server'
import { AccessPolicy, createGlobalModule } from '@deployer/nest-effect'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'
import {
    apikey,
    passkey,
    serviceAccounts,
    serviceAccountTokens,
} from '@deployer/schema/global/identity/index'

import { createBetterAuth } from '../../../config/auth/auth'
import { loadSsoProviders } from '../../../config/auth/sso'
import { EnvModule, EnvService } from '../../../config/env/env.module'
import { accessPolicy } from '../../authz/access-policy/access-policy'
import { GLOBAL_DATABASE_CONNECTION } from '../database/database-connection'

import {
    MODULE_OPTIONS_TOKEN,
    type AuthModuleOptions,
} from './definitions/auth-module-definition'
import { SessionResolver } from './orpc/session-resolver/session-resolver'
import {
    AuthCoreService,
    type AuthCoreServiceShape,
} from './services/auth-core.service'

import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

/**
 * Provides the Better Auth instance and the oRPC session services, to every module.
 *
 * There is NO authorization here: no guard, no decorator, no request hook — and no HTTP either. Better Auth's own routes
 * (sign-in/out, passkey, 2FA, API keys) are mounted by the HTTP edge (`betterAuthEdge`, `server/http-edge.ts`), which reads
 * the options this module provides. Every authorization decision on OUR endpoints is a declaration on the oRPC
 * procedure (`requireAuth()`, `access({ permission, scope })`), so a Nest guard would be a second gate that can disagree
 * with the first.
 *
 * It takes no options: the instance is always built from the global Postgres connection and the environment, the same way
 * in every app, so there is nothing for an app to configure and nothing to register with `forRoot`.
 */
export class AuthModule extends createGlobalModule(
    {
        imports: [EnvModule],
        providers: [
            {
                provide: MODULE_OPTIONS_TOKEN,
                // The session secret is the node's platform secret, generated on its first boot and stored in `node_config`: the
                // instance is built once it is known, and a node that has none cannot start serving sessions.
                useFactory: async (
                    database: NodePgDatabase,
                    env: EnvService,
                    nodeConfig: NodeConfigRepositoryShape
                ): Promise<AuthModuleOptions> => {
                    const ring = await Effect.runPromise(
                        nodeConfig.ensurePlatformSecret().pipe(
                            Effect.andThen(nodeConfig.platformSecretRing()),
                            Effect.catch(() => Effect.succeed(null))
                        )
                    )
                    if (ring === null) {
                        throw new Error(
                            'Cannot start Better Auth: this node has no platform secret (its node_config is not set up yet)'
                        )
                    }
                    // ── PUBLISH IT WHERE THE SUPERVISORS CAN SEE IT ─────────
                    // The node's secret lives in `node_config`, and every consumer
                    // that is NOT this process needs it in the ENVIRONMENT: the
                    // `managed-web` supervisor signs the console with
                    // `AUTH_SECRET` and passes it to the swarm task it creates.
                    // Nothing set it in prod, so that supervisor refused forever:
                    //
                    //   managed web cannot start: the node has no platform secret
                    //
                    // while the secret was sitting in `node_config` the whole
                    // time. `??=` because an operator-supplied value (compose,
                    // `.env`) must win over the generated one.
                    process.env.AUTH_SECRET ??= ring.value
                    process.env.BETTER_AUTH_SECRET ??= ring.value
                    // `SEC-080`: providers are read here, not per request, because Better Auth resolves its
                    // `socialProviders` during `init`. A provider whose sealed secret cannot be opened is skipped
                    // inside the loader, so password/passkey sign-in still starts.
                    const sso = await loadSsoProviders(database, ring.value)
                    return {
                        auth: createBetterAuth(database, env, ring, {
                            providers: sso,
                        }).auth,
                        // CORS is the GATEWAY's job (`createGateway` mounts
                        // `createCorsMiddleware` before Nest, and it answers the same
                        // policy for `/api/auth` as for the oRPC routes). Better Auth's
                        // `trustedOrigins` is request-aware — the console hostname of
                        // whichever domain the request arrived on — which Nest's static
                        // `enableCors(origin[])` cannot express.
                        disableTrustedOriginsCors: true,
                    }
                },
                inject: [
                    GLOBAL_DATABASE_CONNECTION,
                    EnvService,
                    NodeConfigRepository,
                ],
            },
            {
                provide: AuthCoreService,
                useFactory: (options: AuthModuleOptions) =>
                    new AuthCoreService.live(options),
                inject: [MODULE_OPTIONS_TOKEN],
            },
            // Better Auth answers `getSession`; the oRPC auth plugin asks through this Effect service.
            {
                provide: SessionResolver,
                useFactory: (
                    core: AuthCoreServiceShape,
                    database: NodePgDatabase
                ) =>
                    new SessionResolver.live(
                        core.instance,
                        async ({ keyId, userId, twoFactorEnabled }) => {
                            // The ceiling the identity service recorded when the key was minted. A key
                            // without one is legacy: `cappedApiKeyRole` caps it at the default role.
                            const [keyRow] = await (keyId === null
                                ? Promise.resolve([])
                                : database
                                      .select({
                                          metadata: apikey.metadata,
                                          permissions: apikey.permissions,
                                          ipAllowlist: apikey.ipAllowlist,
                                      })
                                      .from(apikey)
                                      .where(eq(apikey.id, keyId))
                                      .limit(1))
                            const [enrolledPasskey] = await database
                                .select({ id: passkey.id })
                                .from(passkey)
                                .where(eq(passkey.userId, userId))
                                .limit(1)

                            const parse = (raw: unknown): unknown => {
                                if (typeof raw !== 'string') return raw
                                try {
                                    return JSON.parse(raw) as unknown
                                } catch {
                                    return null
                                }
                            }

                            const allowlist =
                                keyRow === undefined
                                    ? null
                                    : normalizeIpAllowlist(keyRow.ipAllowlist)

                            return {
                                ...(keyRow === undefined
                                    ? {}
                                    : {
                                          apiKey: apiKeyCredential({
                                              metadata: parse(keyRow.metadata),
                                              permissions:
                                                  permissionsOfStatement(
                                                      parse(keyRow.permissions)
                                                  ),
                                          }),
                                          // A corrupt persisted allowlist fails closed: keep a non-empty
                                          // sentinel that cannot match any address.
                                          ipAllowlist:
                                              allowlist?.ok === true
                                                  ? allowlist.value
                                                  : ['invalid'],
                                      }),
                                mfa: {
                                    totp: twoFactorEnabled,
                                    passkey: enrolledPasskey !== undefined,
                                },
                            }
                        },
                        {
                            trustedProxyHeaders: trustedProxyHeadersFromEnv(),
                            // Service-account bearer tokens (`H06`): identity owns the rows, so the shared runtime
                            // reads the token/account pair through the host's database port and verifies it with
                            // the same pure evaluator identity uses.
                            resolveServiceAccountToken: async (tokenHash) => {
                                const rows = await database
                                    .select({
                                        tokenId: serviceAccountTokens.id,
                                        tokenRole: serviceAccountTokens.role,
                                        tokenExpiresAt:
                                            serviceAccountTokens.expiresAt,
                                        tokenRevokedAt:
                                            serviceAccountTokens.revokedAt,
                                        accountId: serviceAccounts.id,
                                        accountOrganizationId:
                                            serviceAccounts.organizationId,
                                        accountStatus: serviceAccounts.status,
                                        accountExpiresAt:
                                            serviceAccounts.expiresAt,
                                    })
                                    .from(serviceAccountTokens)
                                    .innerJoin(
                                        serviceAccounts,
                                        eq(
                                            serviceAccounts.id,
                                            serviceAccountTokens.serviceAccountId
                                        )
                                    )
                                    .where(
                                        eq(
                                            serviceAccountTokens.tokenHash,
                                            tokenHash
                                        )
                                    )
                                    .limit(1)
                                const row = rows[0]
                                if (row === undefined) return null
                                return {
                                    tokenId: row.tokenId,
                                    accountId: row.accountId,
                                    organizationId: row.accountOrganizationId,
                                    role: row.tokenRole,
                                    expiresAt: row.tokenExpiresAt,
                                    revokedAt: row.tokenRevokedAt,
                                    accountExpiresAt: row.accountExpiresAt,
                                    accountStatus: row.accountStatus,
                                }
                            },
                            markServiceAccountTokenUsed: async (tokenId) => {
                                try {
                                    await database
                                        .update(serviceAccountTokens)
                                        .set({ lastUsedAt: new Date() })
                                        .where(
                                            eq(serviceAccountTokens.id, tokenId)
                                        )
                                } catch {
                                    // Best-effort usage timestamp: a failed write must never fail authentication.
                                }
                            },
                        }
                    ),
                inject: [AuthCoreService, GLOBAL_DATABASE_CONNECTION],
            },
            // How access is decided in this process: every access check depends on it, so an app cannot run unprotected by omission.
            { provide: AccessPolicy, useFactory: accessPolicy },
        ],
        exports: [
            MODULE_OPTIONS_TOKEN,
            AuthCoreService,
            SessionResolver,
            AccessPolicy,
        ],
    },
    AuthCoreService,
    SessionResolver
) {}
