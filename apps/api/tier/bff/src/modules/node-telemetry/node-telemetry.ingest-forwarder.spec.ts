import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    verifySystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { NodeTelemetryIngestAuthUnavailable } from './node-telemetry.errors'
import { NodeTelemetryIngestForwarderImpl } from './node-telemetry.ingest-forwarder'

const SECRET = 'a-platform-secret-long-enough-for-tests'
const RECEIPT = {
    snapshotId: '00000000-0000-4000-8000-000000000001',
    nodeId: 'node-1',
    duplicate: false,
    payloadHash: 'a'.repeat(64),
    payloadBytes: 100,
    redactedFields: [],
    receivedAt: '2026-12-16T12:00:00.000Z',
    collectedAt: '2026-12-16T12:00:00.000Z',
    staleAfter: '2026-12-16T12:15:00.000Z',
    expiresAt: '2027-01-15T12:00:00.000Z',
}

const secrets = (value: string | null): PlatformSecretShape => ({
    get: () => Effect.succeed(value),
    accepted: () => Effect.succeed(value === null ? [] : [value]),
})

const input = {
    idempotencyKey: 'node-telemetry:' + 'a'.repeat(64),
    payload: {} as never,
}

describe('BFF node telemetry ingest forwarder', () => {
    it('re-signs a fleet-audience system actor claim and forwards the ingest body', async () => {
        let headers: Readonly<Record<string, string>> = {}
        const ingest = vi.fn(() => Promise.resolve(RECEIPT))
        const services = {
            clientForWithHeaders: vi.fn(
                (
                    _name: string,
                    _contract: unknown,
                    provider: () => Readonly<Record<string, string>>
                ) => {
                    headers = provider()
                    return { ingest }
                }
            ),
        }
        const forwarder = new NodeTelemetryIngestForwarderImpl(
            services as never,
            secrets(SECRET)
        )
        const result = await Effect.runPromise(
            forwarder.ingest(
                {
                    source: 'node-agent',
                    deliveryId: 'org-a',
                    subject: 'node-1',
                },
                input
            )
        )
        expect(result).toEqual(RECEIPT)
        expect(services.clientForWithHeaders).toHaveBeenCalledWith(
            'fleet',
            expect.anything(),
            expect.any(Function)
        )
        expect(ingest).toHaveBeenCalledWith(input)
        const token = headers[SYSTEM_ACTOR_HEADER]
        expect(token).toBeDefined()
        expect(
            verifySystemActorClaim(token ?? '', SECRET, 'fleet')
        ).toMatchObject({
            source: 'node-agent',
            deliveryId: 'org-a',
            subject: 'node-1',
            aud: 'fleet',
        })
    })

    it('refuses typed when the platform secret is unavailable', async () => {
        const services = { clientForWithHeaders: vi.fn() }
        const forwarder = new NodeTelemetryIngestForwarderImpl(
            services,
            secrets(null)
        )
        await expect(
            Effect.runPromise(
                forwarder.ingest(
                    {
                        source: 'node-agent',
                        deliveryId: 'org-a',
                        subject: 'node-1',
                    },
                    input
                )
            )
        ).rejects.toBeInstanceOf(NodeTelemetryIngestAuthUnavailable)
    })
})
