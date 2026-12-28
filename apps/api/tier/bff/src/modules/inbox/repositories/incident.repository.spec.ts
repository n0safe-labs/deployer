import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { IncidentRepository } from './incident.repository'

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'

const SECRET = 'platform-secret'
const campaignRow = (index: number) => ({
    id: `row-${String(index)}`,
    channelId: 'channel-1',
    resourceKey: `service:11111111-1111-4111-8111-111111111111`,
    eventType: 'deployment.failed',
    state: 'open' as const,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    notifyCount: 1,
})

const AUDIT_ENTRY = {
    action: 'incident-note' as const,
    actorId: 'user-1',
    targetId: `service:${SERVICE_A}@1764556800000`,
    detail: { body: 'note', resourceKey: `service:${SERVICE_A}` },
}

function provideAuditDeps(
    options: {
        readonly append?: (input: unknown) => Effect.Effect<unknown, unknown>
        readonly resolveRows?: (input: unknown) => Effect.Effect<unknown, unknown>
        readonly acknowledge?: (input: unknown) => Effect.Effect<unknown, unknown>
        readonly resolve?: (input: unknown) => Effect.Effect<unknown, unknown>
        readonly listIncidentRows?: (
            input: unknown
        ) => Effect.Effect<unknown, unknown>
        readonly findIncidentRowsByResourceKey?: (
            input: unknown
        ) => Effect.Effect<unknown, unknown>
        readonly listIncidentDeliveries?: (
            input: unknown
        ) => Effect.Effect<unknown, unknown>
        readonly listIncidentAuditEntries?: (
            input: unknown
        ) => Effect.Effect<unknown, unknown>
        readonly secret?: string | null
        readonly db?: unknown
    } = {}
) {
    const appendAuditEvent = vi.fn(
        options.append ??
            (() => Effect.fail(new Error('unexpected appendAuditEvent')))
    )
    const resolveIncidentRows = vi.fn(
        options.resolveRows ??
            (() => Effect.fail(new Error('unexpected resolveIncidentRows')))
    )
    const acknowledgeIncidentEscalations = vi.fn(
        options.acknowledge ??
            (() =>
                Effect.fail(
                    new Error('unexpected acknowledgeIncidentEscalations')
                ))
    )
    const resolveIncidentEscalations = vi.fn(
        options.resolve ??
            (() =>
                Effect.fail(
                    new Error('unexpected resolveIncidentEscalations')
                ))
    )
    const listIncidentRows = vi.fn(
        options.listIncidentRows ??
            (() => Effect.fail(new Error('unexpected listIncidentRows')))
    )
    const findIncidentRowsByResourceKey = vi.fn(
        options.findIncidentRowsByResourceKey ??
            (() =>
                Effect.fail(
                    new Error('unexpected findIncidentRowsByResourceKey')
                ))
    )
    const listIncidentDeliveries = vi.fn(
        options.listIncidentDeliveries ??
            (() =>
                Effect.fail(new Error('unexpected listIncidentDeliveries')))
    )
    const listIncidentAuditEntries = vi.fn(
        options.listIncidentAuditEntries ??
            (() =>
                Effect.fail(
                    new Error('unexpected listIncidentAuditEntries')
                ))
    )
    const getSecret = vi.fn(() =>
        Effect.succeed(
            options.secret === undefined ? SECRET : options.secret
        )
    )
    const systemActorEffectFor = vi.fn(
        (_name: string, _contract: unknown, _token: string) => ({
            appendAuditEvent,
            resolveIncidentRows,
            acknowledgeIncidentEscalations,
            resolveIncidentEscalations,
            listIncidentRows,
            findIncidentRowsByResourceKey,
            listIncidentDeliveries,
            listIncidentAuditEntries,
        })
    )
    return {
        appendAuditEvent,
        resolveIncidentRows,
        acknowledgeIncidentEscalations,
        resolveIncidentEscalations,
        listIncidentRows,
        findIncidentRowsByResourceKey,
        listIncidentDeliveries,
        listIncidentAuditEntries,
        getSecret,
        systemActorEffectFor,
        provide: <A, E>(
            effect: Effect.Effect<A, E, ServiceClients | PlatformSecret>
        ) =>
            effect.pipe(
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor,
                } as unknown as ServiceClients['Service']),
                Effect.provideService(PlatformSecret, {
                    get: getSecret,
                    accepted: () => Effect.succeed([]),
                } as unknown as PlatformSecret['Service'])
            ),
    }
}

const claimOf = (fake: ReturnType<typeof provideAuditDeps>) => {
    const token = fake.systemActorEffectFor.mock.calls[0]?.[2] ?? ''
    return verifySystemActorClaim(token, SECRET, 'identity')
}

describe('IncidentRepository.recordAuditEntry', () => {
    it('appends through identity with a fresh svc-bff claim and never inserts locally', async () => {
        const insert = vi.fn(() => {
            throw new Error('the BFF must not insert auth_audit_events')
        })
        const fake = provideAuditDeps({
            append: () => Effect.succeed({ id: 88 }),
            db: { insert },
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .recordAuditEntry(AUDIT_ENTRY)
                .pipe(fake.provide)
        )

        expect(result).toBe(88)
        expect(insert).not.toHaveBeenCalled()
        expect(fake.appendAuditEvent).toHaveBeenCalledTimes(1)
        expect(fake.appendAuditEvent).toHaveBeenCalledWith({
            action: AUDIT_ENTRY.action,
            actorId: AUDIT_ENTRY.actorId,
            targetId: AUDIT_ENTRY.targetId,
            detail: AUDIT_ENTRY.detail,
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        const token = fake.systemActorEffectFor.mock.calls[0]?.[2] ?? ''
        const claim = verifySystemActorClaim(token, SECRET, 'identity')
        expect(claim?.aud).toBe('identity')
        expect(claim?.source).toBe('svc-bff')
    })

    it('propagates identity failure as StorageFailure with no direct insert fallback', async () => {
        const insert = vi.fn(() => {
            throw new Error('the BFF must not insert auth_audit_events')
        })
        const fake = provideAuditDeps({
            append: () => Effect.fail(new Error('identity down')),
            db: { insert },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .recordAuditEntry(AUDIT_ENTRY)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(insert).not.toHaveBeenCalled()
        expect(fake.appendAuditEvent).toHaveBeenCalledTimes(1)
        expect(fake.systemActorEffectFor).toHaveBeenCalledTimes(1)
    })

    it('fails as StorageFailure before calling identity when the platform secret is missing', async () => {
        const insert = vi.fn(() => {
            throw new Error('the BFF must not insert auth_audit_events')
        })
        const fake = provideAuditDeps({
            append: () => Effect.succeed({ id: 1 }),
            secret: null,
            db: { insert },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .recordAuditEntry(AUDIT_ENTRY)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(insert).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.appendAuditEvent).not.toHaveBeenCalled()
    })
})

describe('IncidentRepository.resolveRows', () => {
    it('resolves through identity with exact ids and never updates locally', async () => {
        const update = vi.fn(() => {
            throw new Error('the BFF must not update notification_incidents')
        })
        const fake = provideAuditDeps({
            resolveRows: () => Effect.succeed({ updated: 2 }),
            db: { update },
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .resolveRows(['row-1', 'row-2'])
                .pipe(fake.provide)
        )

        expect(result).toBeUndefined()
        expect(update).not.toHaveBeenCalled()
        expect(fake.resolveIncidentRows).toHaveBeenCalledTimes(1)
        expect(fake.resolveIncidentRows).toHaveBeenCalledWith({
            incidentRowIds: ['row-1', 'row-2'],
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake)).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
        expect(fake.getSecret).toHaveBeenCalledTimes(1)
    })

    it('propagates identity failure as StorageFailure with no local update fallback', async () => {
        const update = vi.fn(() => {
            throw new Error('the BFF must not update notification_incidents')
        })
        const fake = provideAuditDeps({
            resolveRows: () => Effect.fail(new Error('identity down')),
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .resolveRows(['row-1'])
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.resolveIncidentRows).toHaveBeenCalledTimes(1)
        expect(fake.systemActorEffectFor).toHaveBeenCalledTimes(1)
    })

    it('fails as StorageFailure before calling identity when the platform secret is missing', async () => {
        const update = vi.fn(() => {
            throw new Error('the BFF must not update notification_incidents')
        })
        const fake = provideAuditDeps({
            resolveRows: () => Effect.succeed({ updated: 1 }),
            secret: null,
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .resolveRows(['row-1'])
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.resolveIncidentRows).not.toHaveBeenCalled()
    })

    it('does not call identity when there are no ids', async () => {
        const update = vi.fn(() => {
            throw new Error('the BFF must not update notification_incidents')
        })
        const fake = provideAuditDeps({
            resolveRows: () => Effect.fail(new Error('unexpected call')),
            secret: null,
            db: { update },
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live().resolveRows([]).pipe(fake.provide)
        )

        expect(result).toBeUndefined()
        expect(update).not.toHaveBeenCalled()
        expect(fake.getSecret).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.resolveIncidentRows).not.toHaveBeenCalled()
    })
})

const RESOURCE_KEY = `service:${SERVICE_A}`
const AT = new Date('2026-12-05T12:34:56.789Z')

describe('IncidentRepository.acknowledgeEscalations', () => {
    it('acknowledges through identity with exact inputs and returns the updated count', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            acknowledge: () => Effect.succeed({ updated: 3 }),
            db: { update },
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .acknowledgeEscalations(RESOURCE_KEY, 'user-1', AT)
                .pipe(fake.provide)
        )

        expect(result).toBe(3)
        expect(update).not.toHaveBeenCalled()
        expect(fake.acknowledgeIncidentEscalations).toHaveBeenCalledTimes(1)
        expect(fake.acknowledgeIncidentEscalations).toHaveBeenCalledWith({
            resourceKey: RESOURCE_KEY,
            userId: 'user-1',
            at: AT.toISOString(),
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake)).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
    })

    it('propagates identity failure as StorageFailure with no local update fallback', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            acknowledge: () => Effect.fail(new Error('identity down')),
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .acknowledgeEscalations(RESOURCE_KEY, 'user-1', AT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.acknowledgeIncidentEscalations).toHaveBeenCalledTimes(1)
        expect(fake.systemActorEffectFor).toHaveBeenCalledTimes(1)
    })

    it('fails as StorageFailure before calling identity when the platform secret is missing', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            acknowledge: () => Effect.succeed({ updated: 1 }),
            secret: null,
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .acknowledgeEscalations(RESOURCE_KEY, 'user-1', AT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.acknowledgeIncidentEscalations).not.toHaveBeenCalled()
    })
})

describe('IncidentRepository.resolveEscalations', () => {
    it('resolves through identity with exact inputs and returns the updated count', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            resolve: () => Effect.succeed({ updated: 4 }),
            db: { update },
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .resolveEscalations(RESOURCE_KEY, AT)
                .pipe(fake.provide)
        )

        expect(result).toBe(4)
        expect(update).not.toHaveBeenCalled()
        expect(fake.resolveIncidentEscalations).toHaveBeenCalledTimes(1)
        expect(fake.resolveIncidentEscalations).toHaveBeenCalledWith({
            resourceKey: RESOURCE_KEY,
            at: AT.toISOString(),
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake)).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
    })

    it('propagates identity failure as StorageFailure with no local update fallback', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            resolve: () => Effect.fail(new Error('identity down')),
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .resolveEscalations(RESOURCE_KEY, AT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.resolveIncidentEscalations).toHaveBeenCalledTimes(1)
        expect(fake.systemActorEffectFor).toHaveBeenCalledTimes(1)
    })

    it('fails as StorageFailure before calling identity when the platform secret is missing', async () => {
        const update = vi.fn(() => {
            throw new Error(
                'the BFF must not update notification_incident_escalations'
            )
        })
        const fake = provideAuditDeps({
            resolve: () => Effect.succeed({ updated: 1 }),
            secret: null,
            db: { update },
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .resolveEscalations(RESOURCE_KEY, AT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(update).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
        expect(fake.resolveIncidentEscalations).not.toHaveBeenCalled()
    })
})

describe('IncidentRepository.listRows tenant scope', () => {
    it('reads no rows at all for a page that publishes no service', async () => {
        const fake = provideAuditDeps()

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .listRows({ since: null, serviceIds: [] })
                .pipe(fake.provide)
        )

        expect(result).toEqual({ rows: [], truncated: false })
        expect(fake.listIncidentRows).not.toHaveBeenCalled()
        expect(fake.getSecret).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
    })

    it('passes the exact scope and window to identity and maps timestamps to ISO', async () => {
        const fake = provideAuditDeps({
            listIncidentRows: () =>
                Effect.succeed({
                    rows: [campaignRow(0)],
                    truncated: false,
                }),
        })

        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .listRows({
                    since: '2026-12-01T00:00:00.000Z',
                    serviceIds: [SERVICE_A, SERVICE_B],
                })
                .pipe(fake.provide)
        )

        expect(fake.listIncidentRows).toHaveBeenCalledWith({
            since: new Date('2026-12-01T00:00:00.000Z'),
            serviceIds: [SERVICE_A, SERVICE_B],
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake)).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
        expect(result.rows).toEqual([
            {
                id: 'row-0',
                channelId: 'channel-1',
                resourceKey: `service:${SERVICE_A}`,
                eventType: 'deployment.failed',
                state: 'open',
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                notifyCount: 1,
            },
        ])
    })

    it('preserves the contract truncation flag at and below the cap', async () => {
        const capped = provideAuditDeps({
            listIncidentRows: () =>
                Effect.succeed({
                    rows: Array.from({ length: 2_000 }, (_, index) =>
                        campaignRow(index)
                    ),
                    truncated: true,
                }),
        })
        const result = await Effect.runPromise(
            new IncidentRepository.live()
                .listRows({ since: null })
                .pipe(capped.provide)
        )

        expect(result.rows).toHaveLength(2_000)
        expect(result.truncated).toBe(true)
        expect(capped.listIncidentRows).toHaveBeenCalledTimes(1)

        const below = provideAuditDeps({
            listIncidentRows: () =>
                Effect.succeed({
                    rows: [campaignRow(0)],
                    truncated: false,
                }),
        })
        const belowResult = await Effect.runPromise(
            new IncidentRepository.live()
                .listRows({ since: null })
                .pipe(below.provide)
        )

        expect(belowResult.rows).toHaveLength(1)
        expect(belowResult.truncated).toBe(false)
    })
})

describe('IncidentRepository remaining reads', () => {
    it('skips identity for empty delivery and audit target lists', async () => {
        const fake = provideAuditDeps()
        const repository = new IncidentRepository.live()

        await expect(
            Effect.runPromise(repository.listDeliveries([]).pipe(fake.provide))
        ).resolves.toEqual([])
        await expect(
            Effect.runPromise(repository.listAuditEntries([]).pipe(fake.provide))
        ).resolves.toEqual([])
        expect(fake.listIncidentDeliveries).not.toHaveBeenCalled()
        expect(fake.listIncidentAuditEntries).not.toHaveBeenCalled()
        expect(fake.getSecret).not.toHaveBeenCalled()
    })

    it('passes exact ids and maps delivery and audit rows to view strings', async () => {
        const fake = provideAuditDeps({
            listIncidentDeliveries: () =>
                Effect.succeed({
                    deliveries: [
                        {
                            id: 'delivery-1',
                            channelId: 'channel-1',
                            channelName: null,
                            status: 'failed',
                            statusCode: 500,
                            error: 'boom',
                            createdAt: new Date('2026-12-02T00:00:00.000Z'),
                        },
                    ],
                }),
            listIncidentAuditEntries: () =>
                Effect.succeed({
                    entries: [
                        {
                            id: 7,
                            action: 'incident-note',
                            actorId: 'user-1',
                            targetId: 'target-1',
                            detail: { body: 'note' },
                            createdAt: new Date('2026-12-03T00:00:00.000Z'),
                        },
                    ],
                }),
        })
        const repository = new IncidentRepository.live()

        const deliveries = await Effect.runPromise(
            repository.listDeliveries(['row-1']).pipe(fake.provide)
        )
        const entries = await Effect.runPromise(
            repository.listAuditEntries(['target-1']).pipe(fake.provide)
        )

        expect(fake.listIncidentDeliveries).toHaveBeenCalledWith({
            incidentRowIds: ['row-1'],
        })
        expect(fake.listIncidentAuditEntries).toHaveBeenCalledWith({
            targetIds: ['target-1'],
        })
        expect(deliveries).toEqual([
            {
                id: 'delivery-1',
                channelId: 'channel-1',
                channelName: null,
                status: 'failed',
                statusCode: 500,
                error: 'boom',
                createdAt: '2026-12-02T00:00:00.000Z',
            },
        ])
        expect(entries).toEqual([
            {
                id: 7,
                action: 'incident-note',
                actorId: 'user-1',
                targetId: 'target-1',
                detail: { body: 'note' },
                createdAt: '2026-12-03T00:00:00.000Z',
            },
        ])
    })

    it('maps identity failures to StorageFailure', async () => {
        const fake = provideAuditDeps({
            findIncidentRowsByResourceKey: () =>
                Effect.fail(new Error('identity down')),
        })

        const exit = await Effect.runPromiseExit(
            new IncidentRepository.live()
                .findRowsByResourceKey(`service:${SERVICE_A}`)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(fake.findIncidentRowsByResourceKey).toHaveBeenCalledWith({
            resourceKey: `service:${SERVICE_A}`,
        })
    })
})
