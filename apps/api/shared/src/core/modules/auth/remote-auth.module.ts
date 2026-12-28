import { Effect } from 'effect'

import { AccessPolicy, createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '../../../config/env/env.module'
import { accessPolicy } from '../../authz/access-policy/access-policy'
import { PurposeSecrets } from '../node-state/purpose-secrets'

import {
    assertRemoteSessionKeyRing,
    authClientSource,
    authModeEnvOf,
    authModeFromEnv,
} from './auth-mode'
import {
    MODULE_OPTIONS_TOKEN,
    type AuthModuleOptions,
} from './definitions/auth-module-definition'
import {
    SessionResolver,
    type SessionResolverShape,
} from './orpc/session-resolver/session-resolver'
import {
    AuthCoreService,
    type AuthCoreServiceShape,
} from './services/auth-core.service'

import type { Context } from 'effect'

/**
 * Remote-only auth module for split services (including the BFF).
 *
 * The session authority lives in identity: this module verifies explicit
 * session tokens locally with the node's purpose key ring and introspects all
 * other credentials through identity. It imports no Better Auth server, no
 * drizzle adapter and no database module.
 */
export class RemoteAuthModule extends createGlobalModule(
    {
        imports: [EnvModule],
        providers: [
            {
                provide: MODULE_OPTIONS_TOKEN,
                useValue: null as AuthModuleOptions | null,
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
            {
                provide: SessionResolver,
                useFactory: async (
                    env: EnvService,
                    purposeSecrets: Context.Service.Shape<typeof PurposeSecrets>
                ): Promise<SessionResolverShape> => {
                    const envValues = authModeEnvOf(env)
                    const mode = authModeFromEnv(envValues)
                    if (mode.kind !== 'remote') {
                        throw new Error(
                            'RemoteAuthModule requires AUTH_PROVIDER=remote'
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
                        source: authClientSource(envValues),
                        sessionKeyRing: () => purposeSecrets.ring('session'),
                    })
                },
                inject: [EnvService, PurposeSecrets],
            },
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
