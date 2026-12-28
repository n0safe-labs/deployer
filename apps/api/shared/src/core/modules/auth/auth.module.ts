import { Effect, type Context } from 'effect'

import { AccessPolicy, createGlobalModule } from '@deployer/nest-effect'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import {
    createBetterAuth,
    type AuthSecretRing,
} from '../../../config/auth/auth'
import { awaitableAuthDatabase } from '../../../config/auth/database'
import { loadSsoProviders } from '../../../config/auth/sso'
import { EnvModule, EnvService } from '../../../config/env/env.module'
import { accessPolicy } from '../../authz/access-policy/access-policy'
import { GLOBAL_DATABASE_CONNECTION } from '../database/database-connection'
import { PurposeSecrets } from '../node-state/purpose-secrets'

import {
    assertRemoteSessionKeyRing,
    authClientSource,
    authModeEnvOf,
    authModeFromEnv,
    resolveAuthModuleOptions,
} from './auth-mode'
import {
    MODULE_OPTIONS_TOKEN,
    type AuthModuleOptions,
} from './definitions/auth-module-definition'
import { createDbSessionCredentialReader } from './orpc/session-resolver/credential-reader'
import {
    SessionResolver,
    type SessionResolverShape,
} from './orpc/session-resolver/session-resolver'
import {
    AuthCoreService,
    type AuthCoreServiceShape,
} from './services/auth-core.service'

import type { GlobalDatabase } from '../database/global/global-database/global-database.service'

/**
 * Provides the Better Auth instance and the oRPC session services, to every module.
 *
 * There is NO authorization here: no guard, no decorator, no request hook — and no HTTP either. Better Auth's own routes
 * (sign-in/out, passkey, 2FA, API keys) are mounted by the HTTP edge (`betterAuthEdge`, `server/http-edge.ts`), which reads
 * the options this module provides. Every authorization decision on OUR endpoints is a declaration on the oRPC
 * procedure (`requireAuth()`, `access({ permission, scope })`), so a Nest guard would be a second gate that can disagree
 * with the first.
 *
 * It takes no options: the instance is always built from the shared Effect database handle
 * (`GLOBAL_DATABASE_CONNECTION`) and the environment, the same way in every app, so there is nothing for an
 * app to configure and nothing to register with `forRoot`.
 *
 * Boundary: Better Auth's `drizzleAdapter` and its direct hooks still await Promise-based Drizzle
 * builders, so each provider wraps the Effect handle once with `awaitableAuthDatabase(database)`: every
 * awaited query runs as an Effect on the same Effect-pool handle. There is no dedicated node-postgres
 * handle or pool; app repositories keep using `GlobalDatabase`/Effect directly.
 *
 * `AUTH_PROVIDER=remote` makes it provide `null` module options instead: no Better Auth instance is constructed and the
 * HTTP edge mounts no `/api/auth/**` routes. The session resolver then asks identity (the only Better Auth server).
 */
export class AuthModule extends createGlobalModule(
    {
        imports: [EnvModule],
        providers: [
            {
                provide: MODULE_OPTIONS_TOKEN,
                // In projection v2 the session secret is the `session` purpose key derived from the node secret; legacy
                // modes (off/prefer) return the root ring for non-column purposes via `PurposeSecrets`. The instance is built
                // once the ring is known, and a node that has none cannot start serving sessions.
                useFactory: async (
                    database: GlobalDatabase,
                    env: EnvService,
                    nodeConfig: NodeConfigRepositoryShape,
                    purposeSecrets: Context.Service.Shape<typeof PurposeSecrets>
                ): Promise<AuthModuleOptions | null> => {
                    const db = awaitableAuthDatabase(database)
                    const mode = authModeFromEnv(authModeEnvOf(env))
                    // Remote: resolveAuthModuleOptions returns `null` WITHOUT calling the builder, so no node-config
                    // read, no SSO load and no DB-backed Better Auth instance happen in this process.
                    return resolveAuthModuleOptions(mode, async () => {
                        // Legacy off/prefer modes still ensure the root secret exists on first boot; projection v2
                        // exposes no raw root, only the derived purpose keys.
                        if (env.get('NODE_CONFIG_SOURCE') !== 'projection') {
                            await Effect.runPromise(
                                nodeConfig
                                    .ensurePlatformSecret()
                                    .pipe(
                                        Effect.catch(() => Effect.succeed(null))
                                    )
                            )
                        }
                        const purposeRing = await Effect.runPromise(
                            purposeSecrets
                                .ring('session')
                                .pipe(Effect.catch(() => Effect.succeed(null)))
                        )
                        if (purposeRing === null) {
                            throw new Error(
                                'Cannot start Better Auth: this node has no platform secret (its node_config is not set up yet)'
                            )
                        }
                        const ring: AuthSecretRing = {
                            generation: purposeRing.generation,
                            value: purposeRing.current,
                            previous: purposeRing.previous.map((entry) => ({
                                generation: entry.generation,
                                value: entry.key,
                            })),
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
                        const {
                            ssoRing,
                            ssoAccepted,
                            sessionAccepted,
                            legacyAccepted,
                        } = await Promise.allKeyed({
                            ssoRing: Effect.runPromise(
                                purposeSecrets
                                    .ring('sso')
                                    .pipe(
                                        Effect.catch(() => Effect.succeed(null))
                                    )
                            ),
                            ssoAccepted: Effect.runPromise(
                                purposeSecrets
                                    .accepted('sso')
                                    .pipe(
                                        Effect.catch(() => Effect.succeed([]))
                                    )
                            ),
                            sessionAccepted: Effect.runPromise(
                                purposeSecrets
                                    .accepted('session')
                                    .pipe(
                                        Effect.catch(() => Effect.succeed([]))
                                    )
                            ),
                            legacyAccepted: Effect.runPromise(
                                purposeSecrets
                                    .accepted('sso-legacy')
                                    .pipe(
                                        Effect.catch(() => Effect.succeed([]))
                                    )
                            ),
                        })
                        // New SSO provider secrets are sealed under the sso purpose key; legacy modes fall back to
                        // the session ring (raw root in off/prefer), matching the pre-v2 sealing input. Operator env wins.
                        // eslint-disable-next-line turbo/no-undeclared-env-vars -- operator override for SSO sealing input
                        process.env.DEPLOYER_SSO_SECRET ??=
                            ssoRing?.current ?? ring.value
                        // `SEC-080`: providers are read here, not per request, because Better Auth resolves its
                        // `socialProviders` during `init`. A provider whose sealed secret cannot be opened is skipped
                        // inside the loader, so password/passkey sign-in still starts.
                        const sso = await loadSsoProviders(db, {
                            sso: ssoAccepted,
                            session: sessionAccepted,
                            legacy: legacyAccepted,
                        })
                        return {
                            auth: createBetterAuth(db, env, ring, {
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
                    })
                },
                inject: [
                    GLOBAL_DATABASE_CONNECTION,
                    EnvService,
                    NodeConfigRepository,
                    PurposeSecrets,
                ],
            },
            {
                provide: AuthCoreService,
                useFactory: (
                    options: AuthModuleOptions | null
                ): AuthCoreServiceShape =>
                    options === null
                        ? new AuthCoreService.remote()
                        : new AuthCoreService.live(options),
                inject: [MODULE_OPTIONS_TOKEN],
            },
            // Better Auth answers `getSession` locally; in remote mode identity does, through this Effect service.
            {
                provide: SessionResolver,
                useFactory: async (
                    env: EnvService,
                    purposeSecrets: Context.Service.Shape<
                        typeof PurposeSecrets
                    >,
                    core: AuthCoreServiceShape,
                    database: GlobalDatabase
                ): Promise<SessionResolverShape> => {
                    const db = awaitableAuthDatabase(database)
                    const mode = authModeFromEnv(authModeEnvOf(env))
                    if (mode.kind !== 'remote') {
                        return new SessionResolver.live(
                            core.instance,
                            createDbSessionCredentialReader(db)
                        )
                    }
                    const sessionRing = await Effect.runPromise(
                        purposeSecrets
                            .ring('session')
                            .pipe(Effect.catch(() => Effect.succeed(null)))
                    )
                    assertRemoteSessionKeyRing(sessionRing)
                    return new SessionResolver.remote({
                        origin: mode.url,
                        secret: {
                            get: () => purposeSecrets.get('claim'),
                        },
                        source: authClientSource(authModeEnvOf(env)),
                        sessionKeyRing: () => purposeSecrets.ring('session'),
                    })
                },
                inject: [
                    EnvService,
                    PurposeSecrets,
                    AuthCoreService,
                    GLOBAL_DATABASE_CONNECTION,
                ],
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
