import { Effect } from 'effect'

import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppPlatformSecretBindingsRepository } from './runtime-app.platform-secret-bindings.repository'
import {
    RuntimeStepUpProofVerifierPort,
    type RuntimeStepUpProofVerifierPortShape,
} from './runtime-app.secret-write.ports'
import {
    RuntimeAppStepUpService,
    type RuntimeAppStepUpServiceShape,
} from './runtime-app.step-up.service'

import type { RuntimeAppPlatformSecretBindingsRepositoryShape } from './runtime-app.platform-secret-bindings.repository'

/** Adapt the H03 step-up proof service to the secret-write verifier port. */
export function liveRuntimeStepUpProofVerifier(
    stepUp: RuntimeAppStepUpServiceShape,
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape,
    platformSecret: PlatformSecretShape
): RuntimeStepUpProofVerifierPortShape {
    return {
        verify: (claims, input) =>
            stepUp.verifyAndConsume(claims, input).pipe(
                Effect.provideService(
                    RuntimeAppPlatformSecretBindingsRepository,
                    repository
                ),
                Effect.provideService(PlatformSecret, platformSecret),
                Effect.match({
                    onSuccess: () => ({ ok: true as const }),
                    onFailure: (error) => ({
                        ok: false as const,
                        reason:
                            error.reason === 'step_up_unavailable'
                                ? 'verifier_unavailable'
                                : error.reason,
                    }),
                })
            ),
    }
}

export const RUNTIME_APP_STEP_UP_VERIFIER_PROVIDERS = [
    {
        provide: RuntimeStepUpProofVerifierPort,
        useFactory: (
            stepUp: RuntimeAppStepUpServiceShape,
            repository: RuntimeAppPlatformSecretBindingsRepositoryShape,
            platformSecret: PlatformSecretShape
        ) => liveRuntimeStepUpProofVerifier(stepUp, repository, platformSecret),
        inject: [
            RuntimeAppStepUpService,
            RuntimeAppPlatformSecretBindingsRepository,
            PlatformSecret,
        ],
    },
]
