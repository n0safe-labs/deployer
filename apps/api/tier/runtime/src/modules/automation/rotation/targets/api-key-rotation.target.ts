import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'


import { peerRotationClient } from './rotation-peer-client'
import { identityScheduledRotationContract } from './rotation-peer.contracts'
import { rotationReason } from './rotation-target.types'

import type { RotationTarget } from '../rotation.rules'
import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

export type ApiKeyRotationContext = RotationAttemptContext & {
    readonly target: Extract<RotationTarget, { kind: 'api_key' }>
}

export type ApiKeyRotationTargetShape = {
    /**
     * Rotate the key in identity and hand the ONE-TIME material to the engine.
     *
     * The engine is what seals it into `secret_leases.credential_ciphertext`;
     * this adapter never writes it anywhere and no log line includes it. If the
     * seal write fails, the engine records a failed run and the operator must
     * revoke the replacement in identity — the only honest answer, because the
     * platform cannot recover a key it failed to store.
     */
    readonly rotate: (
        context: ApiKeyRotationContext
    ) => Effect.Effect<
        RotationTargetResult,
        never,
        PlatformSecret | ServiceClient
    >
}

export class ApiKeyRotationTarget extends Context.Service<
    ApiKeyRotationTarget,
    ApiKeyRotationTargetShape
>()('runtime/ApiKeyRotationTarget') {
    static readonly live = class ApiKeyRotationTargetImpl implements ApiKeyRotationTargetShape {
        rotate(
            context: ApiKeyRotationContext
        ): ReturnType<ApiKeyRotationTargetShape['rotate']> {
            return Effect.gen(function* () {
                const peer = yield* peerRotationClient({
                    service: 'identity',
                    contract: identityScheduledRotationContract,
                    organizationId: context.organizationId,
                    source: 'secret-rotation',
                    deliveryId: context.runId,
                })
                if (!peer.ok) {
                    return { status: 'failed' as const, reason: peer.reason }
                }

                const rotated = yield* fromAbortable(
                    () =>
                        peer.client.rotateScheduled({
                            params: { id: context.target.apiKeyId },
                            body: {},
                            query: {},
                            headers: {},
                        }),
                    (cause) => rotationReason(cause)
                ).pipe(Effect.result)

                if (rotated._tag === 'Failure') {
                    return {
                        status: 'failed' as const,
                        reason: `identity refused the scheduled rotation: ${rotated.failure}`,
                    }
                }

                return {
                    status: 'succeeded' as const,
                    detail: {
                        adapter: 'identity',
                        previousKeyId: rotated.success.rotated.id,
                        rotatedFromId: context.target.apiKeyId,
                        replacementKeyId: rotated.success.apiKey.id,
                        replacementExpiresAt: rotated.success.apiKey.expiresAt,
                        // The material is sealed into the lease, never the run detail.
                        storage: 'secret_leases.credential_ciphertext',
                    },
                    credential: rotated.success.key,
                }
            })
        }
    }
}
