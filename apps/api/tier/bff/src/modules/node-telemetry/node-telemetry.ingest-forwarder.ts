import { Effect } from 'effect'

import {
    nodeTelemetryContract as fleetNodeTelemetryContract,
    type NodeTelemetryIngestInput,
    type NodeTelemetryIngestReceipt,
} from '@deployer/fleet-contracts/modules/node-telemetry/index'
import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

import { NodeTelemetryIngestAuthUnavailable } from './node-telemetry.errors'

import type {
    NodeTelemetryForwardActor,
    NodeTelemetryIngestForwarderShape,
} from './node-telemetry.port'

const bounded = (cause: unknown): string => {
    const text = cause instanceof Error ? cause.message : String(cause)
    return text.length > 500 ? `${text.slice(0, 499)}…` : text
}

/**
 * Forward one already-verified node-agent ingest to fleet. Re-signs a fresh
 * `aud: fleet` claim from the verified actor fields so the peer verifies the
 * same node identity and organization binding; the platform secret and payload
 * are never logged.
 */
export class NodeTelemetryIngestForwarderImpl implements NodeTelemetryIngestForwarderShape {
    constructor(
        private readonly services: Pick<
            ServiceClientShape,
            'clientForWithHeaders'
        > = new ServiceClient.live(),
        private readonly secrets: PlatformSecretShape | null = null
    ) {}

    ingest(
        actor: NodeTelemetryForwardActor,
        input: NodeTelemetryIngestInput
    ): Effect.Effect<NodeTelemetryIngestReceipt, unknown> {
        const { services, secrets } = this
        return Effect.gen(function* () {
            if (secrets === null) {
                return yield* Effect.fail(
                    new NodeTelemetryIngestAuthUnavailable({
                        reason: 'the platform secret is unavailable; node telemetry ingest cannot be signed for fleet',
                    })
                )
            }
            const secret = yield* secrets.get().pipe(
                Effect.mapError(
                    (cause) =>
                        new NodeTelemetryIngestAuthUnavailable({
                            reason: `the platform secret could not be read: ${bounded(cause)}`,
                        })
                )
            )
            if (secret === null || secret === '') {
                return yield* Effect.fail(
                    new NodeTelemetryIngestAuthUnavailable({
                        reason: 'the platform secret is not configured; node telemetry ingest cannot be signed for fleet',
                    })
                )
            }
            const token = yield* Effect.try({
                try: () =>
                    signSystemActorClaim(
                        {
                            source: actor.source,
                            deliveryId: actor.deliveryId,
                            subject: actor.subject,
                            aud: 'fleet',
                        },
                        secret
                    ),
                catch: (cause) =>
                    new NodeTelemetryIngestAuthUnavailable({
                        reason: `the system-actor claim could not be signed: ${bounded(cause)}`,
                    }),
            })
            const headers: Readonly<Record<string, string>> = {
                [SYSTEM_ACTOR_HEADER]: token,
            }
            const client = services.clientForWithHeaders(
                'fleet',
                fleetNodeTelemetryContract,
                () => headers
            )
            return yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const receipt = await client.ingest(input)
                    signal.throwIfAborted()
                    return receipt
                },
                catch: (cause) => cause,
            })
        })
    }
}

export class NodeTelemetryIngestForwarderLive extends NodeTelemetryIngestForwarderImpl {}
