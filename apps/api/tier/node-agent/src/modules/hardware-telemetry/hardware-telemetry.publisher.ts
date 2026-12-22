import { createHash } from 'node:crypto'

import { Context, Duration, Effect, Schedule } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import { HardwareTelemetryCollector } from './hardware-telemetry.collector'
import { HardwareTelemetryTransport } from './hardware-telemetry.transport'
import {
    HARDWARE_TELEMETRY_INTERVAL_MS,
    HARDWARE_TELEMETRY_MAX_PAYLOAD_BYTES,
    HARDWARE_TELEMETRY_SCHEMA_VERSION,
    HARDWARE_TELEMETRY_SOURCE,
    type HardwareTelemetryFacts,
    type HardwareTelemetryIdentityValue,
    type HardwareTelemetryPayload,
} from './hardware-telemetry.types'

export type HardwareTelemetryPublishRefusalCode =
    | 'identity_unavailable'
    | 'endpoint_unavailable'
    | 'collector_unavailable'
    | 'payload_too_large'
    | 'transport_unavailable'
    | 'transport_refused'

export class HardwareTelemetryPublishRefused extends domainError(
    'HardwareTelemetryPublishRefused',
    'dependency_missing'
)<{
    readonly code: HardwareTelemetryPublishRefusalCode
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `${this.code}: ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            dependency: this.dependency,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

export type HardwareTelemetryIdentityShape = {
    readonly resolve: () => Effect.Effect<
        HardwareTelemetryIdentityValue | null,
        unknown
    >
}

export class HardwareTelemetryIdentity extends Context.Service<
    HardwareTelemetryIdentity,
    HardwareTelemetryIdentityShape
>()('node-agent/HardwareTelemetryIdentity') {}

export type HardwareTelemetryPublishResult = {
    readonly ok: true
    readonly nodeId: string
    readonly payloadHash: string
    readonly payloadBytes: number
    readonly idempotencyKey: string
    readonly collectedAt: string
    readonly duplicate: boolean
}

const canonicalValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((entry) => canonicalValue(entry))
    if (value !== null && typeof value === 'object') {
        const output: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) output[key] = canonicalValue(entry)
        }
        return output
    }
    return value
}

export function canonicalHardwareTelemetryJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value))
}

export function hardwareTelemetryPayloadHash(payload: unknown): string {
    return createHash('sha256')
        .update(canonicalHardwareTelemetryJson(payload), 'utf8')
        .digest('hex')
}

export function buildHardwareTelemetryPayload(input: {
    readonly facts: HardwareTelemetryFacts
    readonly identity: Pick<
        HardwareTelemetryIdentityValue,
        'nodeId' | 'agentVersion'
    >
    readonly collectedAt: Date
}): {
    readonly payload: HardwareTelemetryPayload
    readonly payloadHash: string
    readonly payloadBytes: number
    readonly idempotencyKey: string
} {
    const payload: HardwareTelemetryPayload = {
        schemaVersion: HARDWARE_TELEMETRY_SCHEMA_VERSION,
        source: HARDWARE_TELEMETRY_SOURCE,
        nodeId: input.identity.nodeId,
        agentVersion: input.identity.agentVersion,
        collectedAt: input.collectedAt.toISOString(),
        cpu: input.facts.cpu,
        memory: input.facts.memory,
        disks: input.facts.disks,
        os: input.facts.os,
        gpus: input.facts.gpus,
        network: input.facts.network,
        redactedFields: [...input.facts.redactedFields],
    }
    const serialized = canonicalHardwareTelemetryJson(payload)
    const payloadBytes = Buffer.byteLength(serialized, 'utf8')
    const payloadHash = createHash('sha256')
        .update(serialized, 'utf8')
        .digest('hex')
    return {
        payload,
        payloadHash,
        payloadBytes,
        idempotencyKey: `node-telemetry:${payloadHash}`,
    }
}

const boundedError = (cause: unknown): string => {
    const text = cause instanceof Error ? cause.message : String(cause)
    return text.length > 500 ? `${text.slice(0, 499)}…` : text
}

export type HardwareTelemetryPublisherOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
}

export type HardwareTelemetryPublisherShape = {
    readonly publishOnce: () => Effect.Effect<
        HardwareTelemetryPublishResult,
        HardwareTelemetryPublishRefused,
        | HardwareTelemetryCollector
        | HardwareTelemetryIdentity
        | HardwareTelemetryTransport
    >
    readonly run: () => Effect.Effect<
        void,
        never,
        | HardwareTelemetryCollector
        | HardwareTelemetryIdentity
        | HardwareTelemetryTransport
    >
}

/**
 * Collects normalized hardware facts, stamps identity/clock metadata, hashes
 * the payload, and publishes once over the injected authenticated transport.
 * Missing identity, endpoint, secret or transport is a typed refusal; the
 * payload is never logged.
 */
export class HardwareTelemetryPublisher extends Context.Service<
    HardwareTelemetryPublisher,
    HardwareTelemetryPublisherShape
>()('node-agent/HardwareTelemetryPublisher') {
    static readonly live = class HardwareTelemetryPublisherImpl implements HardwareTelemetryPublisherShape {
        private readonly intervalMs: number
        private readonly now: () => Date

        constructor(options: HardwareTelemetryPublisherOptions = {}) {
            this.intervalMs =
                options.intervalMs ?? HARDWARE_TELEMETRY_INTERVAL_MS
            this.now = options.now ?? (() => new Date())
        }

        publishOnce(): ReturnType<
            HardwareTelemetryPublisherShape['publishOnce']
        > {
            const now = this.now
            return Effect.gen(function* () {
                const identityService = yield* HardwareTelemetryIdentity
                const identity = yield* identityService.resolve().pipe(
                    Effect.catch((cause) =>
                        Effect.fail(
                            new HardwareTelemetryPublishRefused({
                                code: 'identity_unavailable',
                                dependency: 'node-identity',
                                reason: `the node telemetry identity could not be resolved: ${boundedError(cause)}`,
                                manualPath:
                                    'configure this node with a platform node id and retry the node-agent',
                            })
                        )
                    )
                )
                if (
                    identity === null ||
                    identity.nodeId.trim() === '' ||
                    identity.organizationId.trim() === '' ||
                    identity.agentVersion.trim() === ''
                ) {
                    return yield* Effect.fail(
                        new HardwareTelemetryPublishRefused({
                            code: 'identity_unavailable',
                            dependency: 'node-identity',
                            reason: 'this node has no configured platform node id/organization/agent version, so telemetry cannot be attributed',
                            manualPath:
                                'run node setup/configure to assign the platform node id, then restart or retry the node-agent',
                        })
                    )
                }
                if (
                    identity.endpoint.trim() === '' ||
                    !/^https?:\/\//i.test(identity.endpoint.trim())
                ) {
                    return yield* Effect.fail(
                        new HardwareTelemetryPublishRefused({
                            code: 'endpoint_unavailable',
                            dependency: 'fleet-ingest-endpoint',
                            reason: `the fleet telemetry endpoint '${identity.endpoint}' is not a valid HTTP(S) URL`,
                            manualPath:
                                'configure the fleet service endpoint and retry node telemetry publishing',
                        })
                    )
                }
                const collector = yield* HardwareTelemetryCollector
                const facts = yield* collector.collect().pipe(
                    Effect.catch((cause) =>
                        Effect.fail(
                            new HardwareTelemetryPublishRefused({
                                code: 'collector_unavailable',
                                dependency: 'host-hardware-probe',
                                reason: `hardware facts could not be collected: ${boundedError(cause)}`,
                                manualPath:
                                    'inspect host permissions for /proc and statfs, then retry the node-agent',
                            })
                        )
                    )
                )
                const built = buildHardwareTelemetryPayload({
                    facts,
                    identity,
                    collectedAt: now(),
                })
                if (built.payloadBytes > HARDWARE_TELEMETRY_MAX_PAYLOAD_BYTES) {
                    return yield* Effect.fail(
                        new HardwareTelemetryPublishRefused({
                            code: 'payload_too_large',
                            dependency: 'telemetry-payload-bound',
                            reason: `the normalized hardware payload is ${String(built.payloadBytes)} bytes, above the ${String(HARDWARE_TELEMETRY_MAX_PAYLOAD_BYTES)} byte limit`,
                            manualPath:
                                'reduce host disk/interface/GPU entries or raise the ingest bound with a schema migration',
                        })
                    )
                }
                const transport = yield* HardwareTelemetryTransport
                const ack = yield* transport
                    .publish({
                        endpoint: identity.endpoint,
                        payload: built.payload,
                        idempotencyKey: built.idempotencyKey,
                        identity: {
                            nodeId: identity.nodeId,
                            organizationId: identity.organizationId,
                        },
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                new HardwareTelemetryPublishRefused({
                                    code: 'transport_unavailable',
                                    dependency: 'fleet-node-telemetry-ingest',
                                    reason: `the fleet ingest transport did not accept the report: ${boundedError(cause)}`,
                                    manualPath:
                                        'verify the fleet service is reachable and the node platform secret is configured, then retry',
                                })
                            )
                        )
                    )
                if (!ack.accepted) {
                    return yield* Effect.fail(
                        new HardwareTelemetryPublishRefused({
                            code: 'transport_refused',
                            dependency: 'fleet-node-telemetry-ingest',
                            reason: 'the fleet ingest endpoint returned an unaccepted answer',
                            manualPath:
                                'inspect the fleet ingest audit ledger for the refusal and retry after fixing it',
                        })
                    )
                }
                return {
                    ok: true as const,
                    nodeId: identity.nodeId,
                    payloadHash: built.payloadHash,
                    payloadBytes: built.payloadBytes,
                    idempotencyKey: built.idempotencyKey,
                    collectedAt: built.payload.collectedAt,
                    duplicate: ack.duplicate,
                }
            })
        }

        run(): ReturnType<HardwareTelemetryPublisherShape['run']> {
            const tick = this.publishOnce().pipe(
                Effect.catch((failure) =>
                    Effect.logWarning(
                        `node telemetry publication skipped: ${failure.code} (${failure.dependency})`
                    ).pipe(Effect.asVoid)
                ),
                Effect.catchDefect(() =>
                    Effect.logWarning(
                        'node telemetry publication skipped: unexpected collector/transport defect'
                    ).pipe(Effect.asVoid)
                )
            )
            return Effect.repeat(
                tick,
                Schedule.spaced(Duration.millis(this.intervalMs))
            ).pipe(Effect.asVoid)
        }
    }
}
