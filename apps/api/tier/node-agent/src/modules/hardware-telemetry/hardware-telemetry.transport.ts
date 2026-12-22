import { Context, Effect } from 'effect'

import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import type { HardwareTelemetryPayload } from './hardware-telemetry.types'

export type HardwareTelemetryTransportRequest = {
    readonly endpoint: string
    readonly payload: HardwareTelemetryPayload
    readonly idempotencyKey: string
    readonly identity: {
        readonly nodeId: string
        readonly organizationId: string
    }
}

export type HardwareTelemetryTransportAck = {
    readonly accepted: boolean
    readonly duplicate: boolean
}

export type HardwareTelemetryTransportShape = {
    readonly publish: (
        request: HardwareTelemetryTransportRequest
    ) => Effect.Effect<HardwareTelemetryTransportAck, unknown>
}

export class HardwareTelemetryTransport extends Context.Service<
    HardwareTelemetryTransport,
    HardwareTelemetryTransportShape
>()('node-agent/HardwareTelemetryTransport') {}

export type AuthenticatedNodeTelemetryTransportOptions = {
    /** Resolve the platform secret from the node store at call time; never logged or sent. */
    readonly getSecret: () => Effect.Effect<string | null>
    readonly fetchImpl?: typeof fetch
}

const trimEndpoint = (endpoint: string): string => endpoint.replace(/\/+$/, '')

/**
 * Real HTTP transport for the node telemetry publisher. It signs a
 * short-lived system-actor claim (`aud: fleet`, source `node-agent`, subject
 * node id, deliveryId organization binding) with the node's platform secret
 * and POSTs the ingest body. Missing secret or a non-2xx answer fails; it never
 * reports fake success.
 */
export function createAuthenticatedNodeTelemetryTransport(
    options: AuthenticatedNodeTelemetryTransportOptions
): HardwareTelemetryTransportShape {
    const fetchImpl = options.fetchImpl ?? fetch
    return {
        publish: (request) =>
            Effect.gen(function* () {
                const secret = yield* options.getSecret()
                if (secret === null || secret === '') {
                    return yield* Effect.fail(
                        new Error(
                            'platform secret unavailable: cannot sign the node telemetry claim'
                        )
                    )
                }
                const token = yield* Effect.try({
                    try: () =>
                        signSystemActorClaim(
                            {
                                source: 'node-agent',
                                subject: request.identity.nodeId,
                                deliveryId: request.identity.organizationId,
                                aud: 'fleet',
                            },
                            secret
                        ),
                    catch: (cause) => cause,
                })
                const url = `${trimEndpoint(request.endpoint)}/node-telemetry/ingest`
                return yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const response = await fetchImpl(url, {
                            method: 'POST',
                            headers: {
                                'content-type': 'application/json',
                                [SYSTEM_ACTOR_HEADER]: token,
                            },
                            body: JSON.stringify({
                                idempotencyKey: request.idempotencyKey,
                                payload: request.payload,
                            }),
                            signal,
                        })
                        signal.throwIfAborted()
                        if (!response.ok) {
                            throw new Error(
                                `fleet node telemetry ingest refused the report with HTTP ${String(response.status)}`
                            )
                        }
                        let duplicate: boolean
                        try {
                            const body = (await response.json()) as {
                                readonly duplicate?: unknown
                            }
                            duplicate = body.duplicate === true
                        } catch {
                            duplicate = false
                        }
                        return { accepted: true, duplicate }
                    },
                    catch: (cause) => cause,
                })
            }),
    }
}
