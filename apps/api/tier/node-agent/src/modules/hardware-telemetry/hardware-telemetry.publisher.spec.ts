import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    verifySystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { HardwareTelemetryCollector } from './hardware-telemetry.collector'
import {
    buildHardwareTelemetryPayload,
    HardwareTelemetryIdentity,
    HardwareTelemetryPublisher,
    HardwareTelemetryPublishRefused,
} from './hardware-telemetry.publisher'
import {
    createAuthenticatedNodeTelemetryTransport,
    HardwareTelemetryTransport,
} from './hardware-telemetry.transport'

import type {
    HardwareTelemetryFacts,
    HardwareTelemetryIdentityValue,
} from './hardware-telemetry.types'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const SECRET = 'node-platform-secret-long-enough-for-tests'

const FACTS: HardwareTelemetryFacts = {
    cpu: {
        model: 'Fake CPU',
        logicalCount: 4,
        physicalCount: 2,
        unavailableReason: null,
    },
    memory: {
        totalBytes: 8_000_000_000,
        availableBytes: 4_000_000_000,
        unavailableReason: null,
    },
    disks: {
        devices: [
            {
                device: '/dev/sda1',
                mountPoint: '/',
                filesystem: 'ext4',
                totalBytes: 100_000_000_000,
                availableBytes: 50_000_000_000,
                usedBytes: 50_000_000_000,
            },
        ],
        totalBytes: 100_000_000_000,
        availableBytes: 50_000_000_000,
        unavailableReason: null,
    },
    os: {
        name: 'linux',
        version: '6.8.0',
        kernel: '6.8.0',
        arch: 'x64',
        unavailableReason: null,
    },
    gpus: {
        available: false,
        reason: 'No GPU probe source is available on this host.',
        devices: [],
    },
    network: {
        interfaces: [],
        unavailableReason: 'No network interfaces were reported by the host.',
    },
    redactedFields: [],
}

const IDENTITY: HardwareTelemetryIdentityValue = {
    nodeId: 'node-1',
    organizationId: 'org-a',
    agentVersion: 'agent:v1',
    endpoint: 'http://svc-fleet:3104',
}

function harness(
    options: {
        identity?: HardwareTelemetryIdentityValue | null
        ack?: { accepted: boolean; duplicate: boolean }
        transportFailure?: Error
    } = {}
) {
    const publish = vi.fn((_request: unknown) =>
        options.transportFailure === undefined
            ? Effect.succeed(
                  options.ack ?? { accepted: true, duplicate: false }
              )
            : Effect.fail(options.transportFailure)
    )
    const service = new HardwareTelemetryPublisher.live({
        now: () => NOW,
        intervalMs: 1_000,
    })
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | HardwareTelemetryCollector
            | HardwareTelemetryIdentity
            | HardwareTelemetryTransport
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(HardwareTelemetryCollector, {
                    collect: () => Effect.succeed(FACTS),
                }),
                Effect.provideService(HardwareTelemetryIdentity, {
                    resolve: () =>
                        Effect.succeed(
                            options.identity === undefined
                                ? IDENTITY
                                : options.identity
                        ),
                }),
                Effect.provideService(HardwareTelemetryTransport, { publish })
            )
        )
    return { service, run, publish }
}

describe('hardware telemetry publisher', () => {
    it('stamps identity/clock metadata, hashes the payload and publishes over the injected transport', async () => {
        const h = harness()
        const result = await h.run(h.service.publishOnce())
        expect(result.ok).toBe(true)
        expect(result.nodeId).toBe('node-1')
        expect(result.collectedAt).toBe(NOW.toISOString())
        expect(result.idempotencyKey).toBe(
            `node-telemetry:${result.payloadHash}`
        )
        expect(h.publish).toHaveBeenCalledTimes(1)
        const request = h.publish.mock.calls[0]?.[0] as {
            endpoint: string
            payload: {
                schemaVersion: number
                source: string
                nodeId: string
                agentVersion: string
                collectedAt: string
                gpus: { available: boolean; devices: unknown[] }
            }
            idempotencyKey: string
            identity: { nodeId: string; organizationId: string }
        }
        expect(request.endpoint).toBe('http://svc-fleet:3104')
        expect(request.payload).toMatchObject({
            schemaVersion: 1,
            source: 'node-agent',
            nodeId: 'node-1',
            agentVersion: 'agent:v1',
            collectedAt: NOW.toISOString(),
            gpus: { available: false, devices: [] },
        })
        expect(request.idempotencyKey).toBe(result.idempotencyKey)
        expect(request.identity).toEqual({
            nodeId: 'node-1',
            organizationId: 'org-a',
        })

        const built = buildHardwareTelemetryPayload({
            facts: FACTS,
            identity: IDENTITY,
            collectedAt: NOW,
        })
        expect(result.payloadHash).toBe(built.payloadHash)
        expect(result.payloadBytes).toBe(built.payloadBytes)
    })

    it('refuses typed instead of faking success when transport rejects or fails', async () => {
        const rejected = harness({ ack: { accepted: false, duplicate: false } })
        await expect(
            rejected.run(rejected.service.publishOnce())
        ).rejects.toMatchObject({
            _tag: 'HardwareTelemetryPublishRefused',
            code: 'transport_refused',
        })

        const failed = harness({
            transportFailure: new Error('fleet unreachable'),
        })
        const failure = await failed
            .run(failed.service.publishOnce())
            .catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(HardwareTelemetryPublishRefused)
        expect((failure as HardwareTelemetryPublishRefused).code).toBe(
            'transport_unavailable'
        )
    })

    it('refuses typed when identity or endpoint is unavailable', async () => {
        const noIdentity = harness({ identity: null })
        await expect(
            noIdentity.run(noIdentity.service.publishOnce())
        ).rejects.toMatchObject({ code: 'identity_unavailable' })

        const badEndpoint = harness({
            identity: { ...IDENTITY, endpoint: 'not-a-url' },
        })
        await expect(
            badEndpoint.run(badEndpoint.service.publishOnce())
        ).rejects.toMatchObject({ code: 'endpoint_unavailable' })
    })
})

describe('authenticated node telemetry transport', () => {
    it('signs an aud:fleet claim and POSTs the ingest body', async () => {
        const built = buildHardwareTelemetryPayload({
            facts: FACTS,
            identity: IDENTITY,
            collectedAt: NOW,
        })
        const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
            Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({ duplicate: true }),
            })
        )
        const transport = createAuthenticatedNodeTelemetryTransport({
            getSecret: () => Effect.succeed(SECRET),
            fetchImpl: fetchMock as unknown as typeof fetch,
        })
        const ack = await Effect.runPromise(
            transport.publish({
                endpoint: 'http://svc-fleet:3104/',
                payload: built.payload,
                idempotencyKey: built.idempotencyKey,
                identity: {
                    nodeId: IDENTITY.nodeId,
                    organizationId: IDENTITY.organizationId,
                },
            })
        )
        expect(ack).toEqual({ accepted: true, duplicate: true })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0] ?? []
        expect(url).toBe('http://svc-fleet:3104/node-telemetry/ingest')
        expect(init?.method).toBe('POST')
        const headers = init?.headers as Record<string, string>
        const token = headers[SYSTEM_ACTOR_HEADER]
        expect(token).toBeDefined()
        expect(
            verifySystemActorClaim(token ?? '', SECRET, 'fleet')
        ).toMatchObject({
            source: 'node-agent',
            subject: 'node-1',
            deliveryId: 'org-a',
            aud: 'fleet',
        })
        const rawBody = init?.body
        if (typeof rawBody !== 'string') {
            throw new Error('expected the telemetry body to be a JSON string')
        }
        const body = JSON.parse(rawBody) as {
            idempotencyKey: string
            payload: { nodeId: string }
        }
        expect(body.idempotencyKey).toBe(built.idempotencyKey)
        expect(body.payload.nodeId).toBe('node-1')
    })

    it('fails without calling fetch when the platform secret is missing', async () => {
        const fetchMock = vi.fn()
        const transport = createAuthenticatedNodeTelemetryTransport({
            getSecret: () => Effect.succeed(null),
            fetchImpl: fetchMock as unknown as typeof fetch,
        })
        const built = buildHardwareTelemetryPayload({
            facts: FACTS,
            identity: IDENTITY,
            collectedAt: NOW,
        })
        await expect(
            Effect.runPromise(
                transport.publish({
                    endpoint: IDENTITY.endpoint,
                    payload: built.payload,
                    idempotencyKey: built.idempotencyKey,
                    identity: {
                        nodeId: IDENTITY.nodeId,
                        organizationId: IDENTITY.organizationId,
                    },
                })
            )
        ).rejects.toThrow('platform secret unavailable')
        expect(fetchMock).not.toHaveBeenCalled()
    })
})
