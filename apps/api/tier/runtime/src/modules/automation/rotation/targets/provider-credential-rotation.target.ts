import { Context, Effect } from 'effect'

import { unsupportedKindReason, type RotationTarget } from '../rotation.rules'

import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

export type ProviderCredentialRotationContext = RotationAttemptContext & {
    readonly target: Extract<RotationTarget, { kind: 'provider_credential' }>
}

export type ProviderCredentialRotationTargetShape = {
    /**
     * Always unsupported. A provider credential (a GitHub App key, a DNS token)
     * has no rotation API this platform may call; pretending otherwise would
     * either fail forever or rotate without the provider's consent.
     */
    readonly rotate: (
        context: ProviderCredentialRotationContext
    ) => Effect.Effect<RotationTargetResult>
}

export class ProviderCredentialRotationTarget extends Context.Service<
    ProviderCredentialRotationTarget,
    ProviderCredentialRotationTargetShape
>()('runtime/ProviderCredentialRotationTarget') {
    static readonly live = class ProviderCredentialRotationTargetImpl implements ProviderCredentialRotationTargetShape {
        rotate(
            context: ProviderCredentialRotationContext
        ): ReturnType<ProviderCredentialRotationTargetShape['rotate']> {
            void context
            return Effect.succeed({
                status: 'unsupported',
                reason:
                    unsupportedKindReason('provider_credential') ??
                    'provider credentials cannot be rotated by this platform',
            })
        }
    }
}
