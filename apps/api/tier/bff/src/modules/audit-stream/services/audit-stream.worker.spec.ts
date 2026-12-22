import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { makeAuditSiemWorld, makeEvent } from '../testing/audit-stream.fake'

import {
    AuditSiemService,
    type AuditSiemServiceOptions,
    type AuditSiemServiceShape,
} from './audit-stream.service'
import {
    AuditSiemWorker,
    readAuditSiemWorkerIntervalMs,
} from './audit-stream.worker'

import type { AuditSiemActor } from '../audit-stream.rules'

const SUPER: AuditSiemActor = {
    userId: 'super-1',
    label: 'Super',
    role: 'superAdmin',
}
const ADMIN_A: AuditSiemActor = {
    userId: 'admin-a',
    label: 'Admin A',
    role: 'admin',
    organizationIds: ['org-a'],
}
const T0 = new Date('2026-12-16T12:00:00.000Z')

function serviceFor(
    options: AuditSiemServiceOptions = {}
): AuditSiemServiceShape {
    return new AuditSiemService.live(options)
}

function run(
    world: ReturnType<typeof makeAuditSiemWorld>,
    effect: unknown
): Promise<unknown> {
    return Effect.runPromise(world.provide(effect as never) as never)
}

type CreateInput = Parameters<AuditSiemServiceShape['create']>[0]

function createInput(overrides: Partial<CreateInput> = {}): CreateInput {
    return {
        name: 'Webhook sink',
        kind: 'webhook',
        endpoint: 'https://93.184.216.34/hook',
        config: { tls: false },
        filter: {
            sources: ['platform_audit'],
            actionPrefixes: [],
            resourceTypePrefixes: [],
        },
        retryPolicy: {
            maxAttempts: 5,
            backoffBaseMs: 1000,
            backoffMaxMs: 60_000,
            timeoutMs: 10_000,
        },
        batchSize: 100,
        credential: 'webhook-secret-1',
        ...overrides,
    }
}

function parseRequest(request: unknown): {
    readonly headers: Record<string, string>
    readonly body: {
        readonly batchKey: string
        readonly events: {
            readonly id: number
            readonly eventId: string
            readonly dedupeKey: string
        }[]
    }
} {
    const http = request as {
        headers: Record<string, string>
        body: string
    }
    return {
        headers: http.headers,
        body: JSON.parse(http.body) as {
            batchKey: string
            events: {
                id: number
                eventId: string
                dedupeKey: string
            }[]
        },
    }
}

describe('AuditSiemService delivery worker', () => {
    it('retries the same deterministic batch with exponential backoff and never advances on failure', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 1,
            leaseOwner: () => 'test-worker',
        })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string } }
        world.seedEvent(
            makeEvent({ id: 1, source: 'platform_audit', metadata: { a: 1 } })
        )
        world.seedEvent(
            makeEvent({ id: 2, source: 'platform_audit', metadata: { b: 2 } })
        )
        world.setTransportResult(() => ({
            ok: true,
            statusCode: 500,
            body: 'upstream error',
        }))

        const first = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                batchKey: string
                attempt: number
                nextAttemptAt: string
            }[]
        }
        expect(first.outcomes[0]).toMatchObject({
            kind: 'failed',
            attempt: 1,
            nextAttemptAt: '2026-12-16T12:00:01.000Z',
        })
        const afterFail = world.checkpoint(created.sink.id, 'platform_audit')
        expect(afterFail).toMatchObject({
            lastDeliveredId: 0,
            consecutiveFailures: 1,
            lastAttemptStatus: 'failed',
            lastHttpStatus: 500,
        })
        expect(afterFail?.lastDeliveredAt).toBeNull()
        expect(world.deliveryRows()).toHaveLength(1)
        expect(world.deliveryRows()[0]).toMatchObject({
            status: 'failed',
            attempt: 1,
            eventCount: 2,
            firstEventId: 1,
            lastEventId: 2,
        })
        const firstRequest = parseRequest(world.transportCalls[0])
        expect(firstRequest.headers['X-Audit-Siem-Batch-Key']).toBe(
            first.outcomes[0]?.batchKey
        )

        world.setNow(new Date('2026-12-16T12:00:00.500Z'))
        const beforeDue = (await run(world, service.processDue())) as {
            outcomes: unknown[]
        }
        expect(beforeDue.outcomes).toEqual([])
        expect(world.transportCalls).toHaveLength(1)

        world.setNow(new Date('2026-12-16T12:00:01.000Z'))
        world.setTransportResult(() => ({
            ok: true,
            statusCode: 204,
            body: '',
        }))
        const retry = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                batchKey: string
                attempt: number
                lastDeliveredId: number
            }[]
        }
        expect(retry.outcomes[0]).toMatchObject({
            kind: 'delivered',
            attempt: 2,
            lastDeliveredId: 2,
        })
        expect(retry.outcomes[0]?.batchKey).toBe(first.outcomes[0]?.batchKey)
        const secondRequest = parseRequest(world.transportCalls[1])
        expect(secondRequest.headers['X-Audit-Siem-Batch-Key']).toBe(
            firstRequest.headers['X-Audit-Siem-Batch-Key']
        )
        expect(
            secondRequest.body.events.map((event) => event.dedupeKey)
        ).toEqual(firstRequest.body.events.map((event) => event.dedupeKey))
        expect(secondRequest.body.events.map((event) => event.eventId)).toEqual(
            ['platform_audit:1', 'platform_audit:2']
        )
        expect(JSON.stringify(secondRequest)).not.toContain('webhook-secret-1')
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')
        ).toMatchObject({
            lastDeliveredId: 2,
            consecutiveFailures: 0,
            lastAttemptStatus: 'delivered',
            lastError: null,
            leaseOwner: null,
        })
        expect(world.deliveryRows().map((row) => row.status)).toEqual([
            'failed',
            'delivered',
        ])
        expect(world.deliveryRows().map((row) => row.batchKey)).toEqual([
            first.outcomes[0]?.batchKey,
            first.outcomes[0]?.batchKey,
        ])
    })

    it('keeps ordered batches and advances only after each successful acknowledgement', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 1,
        })
        const created = (await run(
            world,
            service.create(createInput({ batchSize: 2 }), SUPER)
        )) as { sink: { id: string } }
        for (let id = 1; id <= 5; id += 1) {
            world.seedEvent(makeEvent({ id, source: 'platform_audit' }))
        }
        world.setTransportResult(() => ({
            ok: true,
            statusCode: 200,
            body: '',
        }))
        const first = (await run(world, service.processDue())) as {
            outcomes: { kind: string; lastDeliveredId: number }[]
        }
        expect(first.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 2,
        })

        world.setTransportResult(() => ({
            ok: true,
            statusCode: 500,
            body: '',
        }))
        const failed = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                batchKey: string
                attempt: number
                httpStatus: number | null
            }[]
        }
        expect(failed.outcomes[0]).toMatchObject({
            kind: 'failed',
            attempt: 1,
            httpStatus: 500,
        })
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(2)

        world.setNow(new Date('2026-12-16T12:00:01.000Z'))
        world.setTransportResult(() => ({
            ok: true,
            statusCode: 200,
            body: '',
        }))
        const retry = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                lastDeliveredId: number
                batchKey: string
                attempt: number
            }[]
        }
        expect(retry.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 4,
            attempt: 2,
        })
        expect(retry.outcomes[0]?.batchKey).toBe(failed.outcomes[0]?.batchKey)
        world.setNow(new Date('2026-12-16T12:00:02.000Z'))
        const last = (await run(world, service.processDue())) as {
            outcomes: { kind: string; lastDeliveredId: number }[]
        }
        expect(last.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 5,
        })
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(5)
        expect(world.deliveryRows().map((row) => row.status)).toEqual([
            'delivered',
            'failed',
            'delivered',
            'delivered',
        ])
    })

    it('reclaims an expired lease but skips a live lease from another replica', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 1,
        })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string } }
        world.seedEvent(makeEvent({ id: 1, source: 'platform_audit' }))
        const row = world.checkpoint(created.sink.id, 'platform_audit')
        expect(row).not.toBeNull()
        if (row === null) throw new Error('missing checkpoint')
        world.putCheckpoint({
            ...row,
            leaseOwner: 'crashed-replica',
            leaseExpiresAt: new Date('2026-12-16T12:00:30.000Z'),
        })
        const blocked = (await run(world, service.processDue())) as {
            outcomes: unknown[]
        }
        expect(blocked.outcomes).toEqual([])
        expect(world.transportCalls).toHaveLength(0)

        world.setNow(new Date('2026-12-16T12:00:31.000Z'))
        const reclaimed = (await run(world, service.processDue())) as {
            outcomes: { kind: string; lastDeliveredId: number }[]
        }
        expect(reclaimed.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 1,
        })
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.leaseOwner
        ).toBeNull()
    })

    it('filters events, skips empty filtered batches, preserves state across disable/enable and cascades delete', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 1,
        })
        const created = (await run(
            world,
            service.create(
                createInput({
                    filter: {
                        sources: ['platform_audit'],
                        actionPrefixes: ['service.'],
                        resourceTypePrefixes: ['service'],
                    },
                }),
                SUPER
            )
        )) as { sink: { id: string } }
        world.seedEvent(
            makeEvent({
                id: 1,
                source: 'platform_audit',
                action: 'service.update',
                resourceType: 'service',
            })
        )
        world.seedEvent(
            makeEvent({
                id: 2,
                source: 'platform_audit',
                action: 'deploy.create',
                resourceType: 'deployment',
            })
        )
        world.seedEvent(
            makeEvent({
                id: 3,
                source: 'platform_audit',
                action: 'service.delete',
                resourceType: 'service',
            })
        )
        const delivered = (await run(world, service.processDue())) as {
            outcomes: { kind: string; lastDeliveredId: number }[]
        }
        expect(delivered.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 3,
        })
        const request = parseRequest(world.transportCalls[0])
        expect(request.body.events.map((event) => event.id)).toEqual([1, 3])
        expect(world.deliveryRows()[0]).toMatchObject({
            firstEventId: 1,
            lastEventId: 3,
            eventCount: 2,
        })

        world.seedEvent(
            makeEvent({
                id: 4,
                source: 'platform_audit',
                action: 'deploy.create',
                resourceType: 'deployment',
            })
        )
        const filtered = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                scannedUpTo: number
                skipped: number
            }[]
        }
        expect(filtered.outcomes[0]).toMatchObject({
            kind: 'filtered',
            scannedUpTo: 4,
            skipped: 1,
        })
        expect(world.transportCalls).toHaveLength(1)
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(4)

        await run(world, service.disable(created.sink.id, 1, SUPER))
        world.seedEvent(
            makeEvent({
                id: 5,
                source: 'platform_audit',
                action: 'service.update',
                resourceType: 'service',
            })
        )
        const whileDisabled = (await run(world, service.processDue())) as {
            outcomes: unknown[]
        }
        expect(whileDisabled.outcomes).toEqual([])
        expect(world.transportCalls).toHaveLength(1)
        await run(world, service.enable(created.sink.id, 2, SUPER))
        const resumed = (await run(world, service.processDue())) as {
            outcomes: { kind: string; lastDeliveredId: number }[]
        }
        expect(resumed.outcomes[0]).toMatchObject({
            kind: 'delivered',
            lastDeliveredId: 5,
        })
        expect(
            parseRequest(world.transportCalls[1]).body.events.map((e) => e.id)
        ).toEqual([5])
        expect(world.deliveryRows()).toHaveLength(2)

        await run(world, service.remove(created.sink.id, 3, SUPER))
        expect(world.checkpoints.size).toBe(0)
        expect(world.deliveries).toHaveLength(0)
        const afterDelete = (await run(world, service.processDue())) as {
            outcomes: unknown[]
        }
        expect(afterDelete.outcomes).toEqual([])
        expect(world.auditCalls.map((call) => call.action)).toEqual([
            'audit-siem.sink.created',
            'audit-siem.sink.disabled',
            'audit-siem.sink.enabled',
            'audit-siem.sink.deleted',
        ])
    })

    it('delivers only provably attributed events to an org-scoped sink', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 4,
        })
        const created = (await run(
            world,
            service.create(
                createInput({
                    name: 'Org A sink',
                    organizationId: 'org-a',
                    filter: {
                        sources: ['platform_audit', 'auth_audit'],
                        actionPrefixes: [],
                        resourceTypePrefixes: [],
                    },
                }),
                ADMIN_A
            )
        )) as { sink: { id: string } }
        world.seedEvent(
            makeEvent({
                id: 1,
                source: 'platform_audit',
                summary: 'B-only secret',
                attributionOrganizationId: 'org-b',
            })
        )
        world.seedEvent(
            makeEvent({
                id: 2,
                source: 'platform_audit',
                summary: 'A-owned',
                attributionOrganizationId: 'org-a',
            })
        )
        world.seedEvent(
            makeEvent({
                id: 3,
                source: 'platform_audit',
                summary: 'Global unattributed',
                attributionOrganizationId: null,
            })
        )
        world.seedEvent(
            makeEvent({
                id: 4,
                source: 'auth_audit',
                summary: 'B auth',
                attributionOrganizationId: 'org-b',
            })
        )
        world.seedEvent(
            makeEvent({
                id: 5,
                source: 'auth_audit',
                summary: 'A auth',
                attributionOrganizationId: 'org-a',
            })
        )
        const result = (await run(world, service.processDue())) as {
            outcomes: { kind: string; source: string }[]
        }
        expect(
            result.outcomes.filter((outcome) => outcome.kind === 'delivered')
        ).toHaveLength(2)
        const serialized = JSON.stringify(world.transportCalls)
        expect(serialized).toContain('A-owned')
        expect(serialized).toContain('A auth')
        expect(serialized).not.toContain('B-only secret')
        expect(serialized).not.toContain('Global unattributed')
        expect(serialized).not.toContain('B auth')
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(2)
        expect(
            world.checkpoint(created.sink.id, 'auth_audit')?.lastDeliveredId
        ).toBe(5)
        expect(
            world.readCalls.every((call) => call.organizationId === 'org-a')
        ).toBe(true)
        const status = (await run(
            world,
            service.status(created.sink.id, ADMIN_A)
        )) as {
            checkpoints: {
                source: string
                latestEventId: number | null
                lagEvents: number | null
            }[]
        }
        expect(status.checkpoints).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: 'platform_audit',
                    latestEventId: 2,
                    lagEvents: 0,
                }),
                expect.objectContaining({
                    source: 'auth_audit',
                    latestEventId: 5,
                    lagEvents: 0,
                }),
            ])
        )
    })

    it('fails honestly when splunk_hec has no readable sealed credential', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({
            now: () => world.now,
            maxClaims: 1,
        })
        const created = (await run(
            world,
            service.create(
                createInput({
                    name: 'HEC',
                    kind: 'splunk_hec',
                    endpoint: 'https://93.184.216.34:8088',
                    credential: 'hec-token-123',
                }),
                SUPER
            )
        )) as { sink: { id: string } }
        world.credentials.set(created.sink.id, null)
        world.seedEvent(makeEvent({ id: 1, source: 'platform_audit' }))
        const result = (await run(world, service.processDue())) as {
            outcomes: {
                kind: string
                error: string
                httpStatus: number | null
            }[]
        }
        expect(result.outcomes[0]).toMatchObject({
            kind: 'failed',
            httpStatus: null,
        })
        expect(result.outcomes[0]?.error).toContain('sink_credential_required')
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(0)
        expect(world.transportCalls).toHaveLength(0)
        expect(world.deliveryRows()[0]).toMatchObject({
            status: 'failed',
            httpStatus: null,
        })
    })
})

describe('AuditSiemWorker lifecycle', () => {
    it('runs one tick through AuditSiemService and bounds interval parsing', async () => {
        const world = makeAuditSiemWorld({ now: T0 })
        const service = serviceFor({ now: () => world.now, maxClaims: 1 })
        await run(world, service.create(createInput(), SUPER))
        world.seedEvent(makeEvent({ id: 1, source: 'platform_audit' }))
        const worker = new AuditSiemWorker.live({ intervalMs: 5000 })
        const result = await Effect.runPromise<
            { outcomes: { kind: string }[] },
            unknown
        >(
            world.provide(
                Effect.provideService(
                    worker.tick(),
                    AuditSiemService,
                    service as never
                )
            ) as never
        )
        expect(result.outcomes[0]?.kind).toBe('delivered')
        expect(readAuditSiemWorkerIntervalMs({})).toBe(15_000)
        expect(
            readAuditSiemWorkerIntervalMs({
                AUDIT_SIEM_WORKER_INTERVAL_MS: '100',
            })
        ).toBe(1000)
        expect(
            readAuditSiemWorkerIntervalMs({
                AUDIT_SIEM_WORKER_INTERVAL_MS: 'bogus',
            })
        ).toBe(15_000)
    })
})
