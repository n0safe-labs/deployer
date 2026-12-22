import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClient } from '@deployer/shared/server'


import { peerRotationClient } from './rotation-peer-client'
import { projectScheduledRotationContract } from './rotation-peer.contracts'
import { rotationReason } from './rotation-target.types'

import type { RotationTarget } from '../rotation.rules'
import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

export type EnvironmentVariableRotationContext = RotationAttemptContext & {
    readonly target: Extract<RotationTarget, { kind: 'environment_variable' }>
}

export type EnvironmentVariableRotationTargetShape = {
    /**
     * Ask the project service for a new generation. The PROJECT generates and
     * stores the value; the runtime only records the lease, so the credential
     * never crosses the wire back to this process.
     */
    readonly rotate: (
        context: EnvironmentVariableRotationContext
    ) => Effect.Effect<
        RotationTargetResult,
        never,
        PlatformSecret | ServiceClient
    >
}

export class EnvironmentVariableRotationTarget extends Context.Service<
    EnvironmentVariableRotationTarget,
    EnvironmentVariableRotationTargetShape
>()('runtime/EnvironmentVariableRotationTarget') {
    static readonly live = class EnvironmentVariableRotationTargetImpl implements EnvironmentVariableRotationTargetShape {
        rotate(
            context: EnvironmentVariableRotationContext
        ): ReturnType<EnvironmentVariableRotationTargetShape['rotate']> {
            return Effect.gen(function* () {
                const peer = yield* peerRotationClient({
                    service: 'project',
                    contract: projectScheduledRotationContract,
                    organizationId: context.organizationId,
                    source: 'secret-rotation',
                    deliveryId: context.runId,
                })
                if (!peer.ok) {
                    return { status: 'failed' as const, reason: peer.reason }
                }

                const rotated = yield* fromAbortable(
                    () =>
                        peer.client.rotateEnvironmentVariableScheduled({
                            params: {
                                id: context.target.projectId,
                                environmentId: context.target.environmentId,
                                variableId: context.target.variableId,
                            },
                            // A scheduled rotation is a full generation change: the
                            // newest value must not leave the previous one valid.
                            body: { retirePrevious: true },
                            query: {},
                            headers: {},
                        }),
                    (cause) => rotationReason(cause)
                ).pipe(Effect.result)

                if (rotated._tag === 'Failure') {
                    return {
                        status: 'failed' as const,
                        reason: `project refused the scheduled rotation: ${rotated.failure}`,
                    }
                }

                return {
                    status: 'succeeded' as const,
                    detail: {
                        adapter: 'project',
                        variableId: rotated.success.variableId,
                        key: rotated.success.key,
                        rotatedAt: rotated.success.rotatedAt,
                        // The value is stored by its owner; this run has no material.
                        storage: 'environment_variables',
                    },
                }
            })
        }
    }
}
