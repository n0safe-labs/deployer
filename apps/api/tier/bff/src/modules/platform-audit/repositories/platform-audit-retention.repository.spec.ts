import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { PlatformAuditRetentionRepository } from './platform-audit-retention.repository'

const unexpected = () => Effect.fail(new Error('unexpected call'))

const SECRET = 'platform-secret'
const NOW = new Date('2026-12-05T12:00:00.000Z')
const RELEASE_AT = new Date('2026-12-06T10:00:00.000Z')

const AUTH_ROW = {
    id: 'hold-auth-1',
    scope: 'auth_audit' as const,
    actorUserId: 'user-1',
    resourceType: 'service',
    resourceId: 'svc-1',
    projectId: 'proj-1',
    windowFrom: '2026-12-01T00:00:00.000Z',
    windowTo: '2026-12-02T00:00:00.000Z',
    reason: 'Litigation hold',
    createdBy: 'admin-1',
    releasedBy: null,
    releasedAt: null,
    createdAt: '2026-12-05T12:00:00.000Z',
}

const AUTH_ROW_MAPPED = {
    ...AUTH_ROW,
    windowFrom: new Date('2026-12-01T00:00:00.000Z'),
    windowTo: new Date('2026-12-02T00:00:00.000Z'),
    createdAt: new Date('2026-12-05T12:00:00.000Z'),
}

const CREATE_AUTH_INPUT = {
    scope: 'auth_audit' as const,
    actorUserId: 'user-1',
    resourceType: 'service',
    resourceId: 'svc-1',
    projectId: 'proj-1',
    windowFrom: '2026-12-01T00:00:00.000Z',
    windowTo: '2026-12-02T00:00:00.000Z',
    reason: 'Litigation hold',
    createdBy: 'admin-1',
}

const PLATFORM_ROW = {
    id: 'hold-platform-1',
    scope: 'platform_audit' as const,
    actorUserId: 'user-1',
    resourceType: 'service',
    resourceId: 'svc-1',
    projectId: 'proj-1',
    windowFrom: '2026-12-01T00:00:00.000Z',
    windowTo: '2026-12-02T00:00:00.000Z',
    reason: 'Litigation hold',
    createdBy: 'admin-1',
    releasedBy: null,
    releasedAt: null,
    createdAt: '2026-12-05T12:00:00.000Z',
}

const PLATFORM_ROW_MAPPED = {
    ...PLATFORM_ROW,
    windowFrom: new Date('2026-12-01T00:00:00.000Z'),
    windowTo: new Date('2026-12-02T00:00:00.000Z'),
    createdAt: NOW,
}

const CREATE_PLATFORM_INPUT = {
    scope: 'platform_audit' as const,
    actorUserId: 'user-1',
    resourceType: 'service',
    resourceId: 'svc-1',
    projectId: 'proj-1',
    windowFrom: '2026-12-01T00:00:00.000Z',
    windowTo: '2026-12-02T00:00:00.000Z',
    reason: 'Litigation hold',
    createdBy: 'admin-1',
}

const RELEASE_AUTH_INPUT = {
    id: 'hold-auth-1',
    releasedBy: 'admin-1',
    releasedAt: RELEASE_AT,
    scope: 'auth_audit' as const,
}

const RELEASE_PLATFORM_INPUT = {
    id: 'hold-platform-1',
    releasedBy: 'admin-1',
    releasedAt: RELEASE_AT,
    scope: 'platform_audit' as const,
}

type ClientDoubles = Record<string, ReturnType<typeof vi.fn>>
type PartialClientDoubles = Record<
    string,
    ReturnType<typeof vi.fn> | ((...args: unknown[]) => unknown)
>

function partialDoubles(
    defaults: ClientDoubles,
    overrides: PartialClientDoubles | undefined
): ClientDoubles {
    return {
        ...defaults,
        ...(overrides ?? {}),
    } as unknown as ClientDoubles
}

function provideDeps(options: {
    readonly orchestrator?: PartialClientDoubles
    readonly identity?: PartialClientDoubles
    readonly secret?: string | null
}) {
    const orchestrator = partialDoubles(
        {
            createLegalHold: vi.fn(unexpected),
            releaseLegalHold: vi.fn(unexpected),
            getRetentionPolicy: vi.fn(unexpected),
            listRetentionPolicies: vi.fn(unexpected),
            upsertRetentionPolicy: vi.fn(unexpected),
            listLegalHolds: vi.fn(unexpected),
            getLegalHold: vi.fn(unexpected),
            listRetentionRuns: vi.fn(unexpected),
            recordRetentionRun: vi.fn(unexpected),
        },
        options.orchestrator
    )
    const identity = partialDoubles(
        {
            createAuthAuditLegalHold: vi.fn(unexpected),
            releaseAuthAuditLegalHold: vi.fn(unexpected),
        },
        options.identity
    )
    const getSecret = vi.fn(() =>
        Effect.succeed(
            options.secret === undefined ? SECRET : options.secret
        )
    )
    const systemActorEffectFor = vi.fn(
        (name: string, _contract: unknown, _token: string) =>
            name === 'identity' ? identity : orchestrator
    )
    return {
        orchestrator,
        identity,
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

const claimOf = (
    fake: ReturnType<typeof provideDeps>,
    service: 'identity' | 'orchestrator' = 'identity'
) => {
    const call = fake.systemActorEffectFor.mock.calls.find(
        (entry) => entry[0] === service
    )
    const token = call?.[2] ?? ''
    return verifySystemActorClaim(token, SECRET, service)
}

describe('PlatformAuditRetentionRepository.createHold auth_audit', () => {
    it('creates through identity with exact fields and a fresh svc-bff claim, never touching orchestrator', async () => {
        const fake = provideDeps({
            identity: {
                createAuthAuditLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.succeed(AUTH_ROW)),
            },
        })

        const result = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .createHold(CREATE_AUTH_INPUT)
                .pipe(fake.provide)
        )

        expect(result).toEqual(AUTH_ROW_MAPPED)
        expect(result.windowFrom).toBeInstanceOf(Date)
        expect(result.windowTo).toBeInstanceOf(Date)
        expect(result.createdAt).toBeInstanceOf(Date)
        expect(fake.identity.createAuthAuditLegalHold).toHaveBeenCalledTimes(
            1
        )
        expect(fake.identity.createAuthAuditLegalHold).toHaveBeenCalledWith({
            scope: 'auth_audit',
            actorUserId: 'user-1',
            resourceType: 'service',
            resourceId: 'svc-1',
            projectId: 'proj-1',
            windowFrom: '2026-12-01T00:00:00.000Z',
            windowTo: '2026-12-02T00:00:00.000Z',
            reason: 'Litigation hold',
            createdBy: 'admin-1',
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake, 'identity')).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
        expect(fake.getSecret).toHaveBeenCalledTimes(1)
        expect(fake.systemActorEffectFor).not.toHaveBeenCalledWith(
            'orchestrator',
            expect.anything(),
            expect.anything()
        )
        expect(fake.orchestrator.createLegalHold).not.toHaveBeenCalled()
    })

    it('propagates identity failure as StorageFailure with no orchestrator fallback', async () => {
        const fake = provideDeps({
            identity: {
                createAuthAuditLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.fail(new Error('identity down'))),
            },
        })

        const exit = await Effect.runPromiseExit(
            new PlatformAuditRetentionRepository.live()
                .createHold(CREATE_AUTH_INPUT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(fake.identity.createAuthAuditLegalHold).toHaveBeenCalledTimes(
            1
        )
        expect(fake.orchestrator.createLegalHold).not.toHaveBeenCalled()
    })
})

describe('PlatformAuditRetentionRepository.createHold platform_audit', () => {
    it('creates through the orchestrator contract with exact fields and an orchestrator claim', async () => {
        const fake = provideDeps({
            orchestrator: {
                createLegalHold: vi.fn().mockReturnValue(Effect.succeed(PLATFORM_ROW)),
            },
        })

        const result = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .createHold(CREATE_PLATFORM_INPUT)
                .pipe(fake.provide)
        )

        expect(result).toEqual(PLATFORM_ROW_MAPPED)
        expect(result.windowFrom).toBeInstanceOf(Date)
        expect(result.windowTo).toBeInstanceOf(Date)
        expect(result.createdAt).toBeInstanceOf(Date)
        expect(fake.orchestrator.createLegalHold).toHaveBeenCalledTimes(1)
        expect(fake.orchestrator.createLegalHold).toHaveBeenCalledWith({
            scope: 'platform_audit',
            actorUserId: 'user-1',
            resourceType: 'service',
            resourceId: 'svc-1',
            projectId: 'proj-1',
            windowFrom: '2026-12-01T00:00:00.000Z',
            windowTo: '2026-12-02T00:00:00.000Z',
            reason: 'Litigation hold',
            createdBy: 'admin-1',
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'orchestrator',
            orchestratorPlatformInternalContract,
            expect.any(String)
        )
        expect(claimOf(fake, 'orchestrator')).toMatchObject({
            source: 'svc-bff',
            aud: 'orchestrator',
        })
        expect(fake.identity.createAuthAuditLegalHold).not.toHaveBeenCalled()
    })

    it('wraps orchestrator failure as StorageFailure and fails before the call when the secret is missing', async () => {
        const failing = provideDeps({
            orchestrator: {
                createLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.fail(new Error('orchestrator down'))),
            },
        })
        const exit = await Effect.runPromiseExit(
            new PlatformAuditRetentionRepository.live()
                .createHold(CREATE_PLATFORM_INPUT)
                .pipe(failing.provide)
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
        expect(failing.orchestrator.createLegalHold).toHaveBeenCalledTimes(1)

        const missing = provideDeps({
            secret: null,
            orchestrator: {
                createLegalHold: vi.fn().mockReturnValue(Effect.succeed(PLATFORM_ROW)),
            },
        })
        const missingExit = await Effect.runPromiseExit(
            new PlatformAuditRetentionRepository.live()
                .createHold(CREATE_PLATFORM_INPUT)
                .pipe(missing.provide)
        )
        expect(Exit.isFailure(missingExit)).toBe(true)
        if (!Exit.isFailure(missingExit)) return
        expect(Cause.squash(missingExit.cause)).toBeInstanceOf(
            StorageFailure
        )
        expect(missing.systemActorEffectFor).not.toHaveBeenCalled()
        expect(missing.orchestrator.createLegalHold).not.toHaveBeenCalled()
    })
})

describe('PlatformAuditRetentionRepository.releaseHold', () => {
    it('releases auth_audit through identity with ISO releasedAt and maps the row', async () => {
        const releasedRow = {
            ...AUTH_ROW,
            releasedBy: 'admin-1',
            releasedAt: '2026-12-06T10:00:00.000Z',
        }
        const fake = provideDeps({
            identity: {
                releaseAuthAuditLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.succeed({ hold: releasedRow })),
            },
        })

        const result = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .releaseHold(RELEASE_AUTH_INPUT)
                .pipe(fake.provide)
        )

        expect(result).toEqual({
            ...AUTH_ROW_MAPPED,
            releasedBy: 'admin-1',
            releasedAt: RELEASE_AT,
        })
        expect(result?.releasedAt).toBeInstanceOf(Date)
        expect(fake.identity.releaseAuthAuditLegalHold).toHaveBeenCalledTimes(
            1
        )
        expect(fake.identity.releaseAuthAuditLegalHold).toHaveBeenCalledWith({
            id: 'hold-auth-1',
            releasedBy: 'admin-1',
            releasedAt: RELEASE_AT.toISOString(),
        })
        expect(claimOf(fake, 'identity')).toMatchObject({
            source: 'svc-bff',
            aud: 'identity',
        })
        expect(fake.orchestrator.releaseLegalHold).not.toHaveBeenCalled()
    })

    it('releases platform_audit through orchestrator with scope and ISO releasedAt', async () => {
        const releasedRow = {
            ...PLATFORM_ROW,
            releasedBy: 'admin-1',
            releasedAt: '2026-12-06T10:00:00.000Z',
        }
        const fake = provideDeps({
            orchestrator: {
                releaseLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.succeed({ hold: releasedRow })),
            },
        })

        const result = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .releaseHold(RELEASE_PLATFORM_INPUT)
                .pipe(fake.provide)
        )

        expect(result).toEqual({
            ...PLATFORM_ROW_MAPPED,
            releasedBy: 'admin-1',
            releasedAt: RELEASE_AT,
        })
        expect(fake.orchestrator.releaseLegalHold).toHaveBeenCalledWith({
            id: 'hold-platform-1',
            scope: 'platform_audit',
            releasedBy: 'admin-1',
            releasedAt: RELEASE_AT.toISOString(),
        })
        expect(claimOf(fake, 'orchestrator')).toMatchObject({
            source: 'svc-bff',
            aud: 'orchestrator',
        })
        expect(fake.identity.releaseAuthAuditLegalHold).not.toHaveBeenCalled()
    })

    it('returns null when the owning service reports the hold was already released or missing', async () => {
        const fake = provideDeps({
            identity: {
                releaseAuthAuditLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.succeed({ hold: null })),
            },
            orchestrator: {
                releaseLegalHold: vi.fn().mockReturnValue(Effect.succeed({ hold: null })),
            },
        })

        const auth = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .releaseHold(RELEASE_AUTH_INPUT)
                .pipe(fake.provide)
        )
        const platform = await Effect.runPromise(
            new PlatformAuditRetentionRepository.live()
                .releaseHold(RELEASE_PLATFORM_INPUT)
                .pipe(fake.provide)
        )

        expect(auth).toBeNull()
        expect(platform).toBeNull()
        expect(fake.identity.releaseAuthAuditLegalHold).toHaveBeenCalledTimes(
            1
        )
        expect(fake.orchestrator.releaseLegalHold).toHaveBeenCalledTimes(1)
    })

    it('propagates failure as StorageFailure', async () => {
        const fake = provideDeps({
            orchestrator: {
                releaseLegalHold: vi
                    .fn()
                    .mockReturnValue(Effect.fail(new Error('orchestrator down'))),
            },
        })

        const exit = await Effect.runPromiseExit(
            new PlatformAuditRetentionRepository.live()
                .releaseHold(RELEASE_PLATFORM_INPUT)
                .pipe(fake.provide)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})

describe('PlatformAuditRetentionRepository governance contracts', () => {
    it('maps policy, holds and run rows with Date fields', async () => {
        const fake = provideDeps({
            orchestrator: {
                getRetentionPolicy: vi.fn().mockReturnValue(Effect.succeed({
                    id: 'policy-1',
                    scope: 'platform_audit',
                    enabled: true,
                    retentionDays: 30,
                    maxRows: null,
                    updatedBy: 'admin-1',
                    createdAt: '2026-12-01T00:00:00.000Z',
                    updatedAt: '2026-12-02T00:00:00.000Z',
                })),
                listRetentionPolicies: vi.fn().mockReturnValue(Effect.succeed({
                    policies: [
                        {
                            id: 'policy-1',
                            scope: 'platform_audit',
                            enabled: true,
                            retentionDays: 30,
                            maxRows: null,
                            updatedBy: 'admin-1',
                            createdAt: '2026-12-01T00:00:00.000Z',
                            updatedAt: '2026-12-02T00:00:00.000Z',
                        },
                    ],
                })),
                upsertRetentionPolicy: vi.fn().mockReturnValue(Effect.succeed({
                    id: 'policy-1',
                    scope: 'platform_audit',
                    enabled: false,
                    retentionDays: 45,
                    maxRows: null,
                    updatedBy: 'admin-2',
                    createdAt: '2026-12-01T00:00:00.000Z',
                    updatedAt: '2026-12-03T00:00:00.000Z',
                })),
                listLegalHolds: vi.fn().mockReturnValue(Effect.succeed({
                    holds: [PLATFORM_ROW],
                })),
                getLegalHold: vi.fn().mockReturnValue(Effect.succeed(AUTH_ROW)),
                listRetentionRuns: vi
                    .fn()
                    .mockReturnValueOnce(Effect.succeed({
                        runs: [
                            {
                                id: 7,
                                scope: 'platform_audit',
                                trigger: 'scheduled',
                                status: 'succeeded',
                                cutoff: null,
                                eligible: 0,
                                deleted: 0,
                                blockedByHold: 0,
                                checkpointId: null,
                                error: null,
                                startedAt: '2026-12-05T00:00:00.000Z',
                                finishedAt: null,
                            },
                        ],
                    }))
                    .mockReturnValue(Effect.succeed({
                        runs: [
                            {
                                id: 6,
                                scope: 'auth_audit',
                                trigger: 'manual',
                                status: 'failed',
                                cutoff: null,
                                eligible: null,
                                deleted: null,
                                blockedByHold: null,
                                checkpointId: null,
                                error: 'boom',
                                startedAt: '2026-12-04T00:00:00.000Z',
                                finishedAt: null,
                            },
                        ],
                    })),
                recordRetentionRun: vi.fn().mockReturnValue(Effect.succeed({
                    id: 8,
                    scope: 'platform_audit',
                    trigger: 'manual',
                    status: 'failed',
                    cutoff: null,
                    eligible: null,
                    deleted: null,
                    blockedByHold: null,
                    checkpointId: null,
                    error: 'boom',
                    startedAt: '2026-12-06T00:00:00.000Z',
                    finishedAt: null,
                })),
            },
        })
        const repo = new PlatformAuditRetentionRepository.live()
        const run = (effect: Effect.Effect<unknown, StorageFailure>) =>
            Effect.runPromise(effect.pipe(fake.provide))

        const policy = await run(repo.policy('platform_audit'))
        expect(policy).toMatchObject({
            id: 'policy-1',
            retentionDays: 30,
        })
        expect((policy as { createdAt: Date }).createdAt).toBeInstanceOf(Date)

        const policies = await run(repo.listPolicies())
        expect(policies).toHaveLength(1)

        const upserted = await run(
            repo.upsertPolicy({
                scope: 'platform_audit',
                enabled: false,
                retentionDays: 45,
                maxRows: null,
                updatedBy: 'admin-2',
            })
        )
        expect(upserted).toMatchObject({
            enabled: false,
            retentionDays: 45,
            updatedBy: 'admin-2',
        })
        expect(fake.orchestrator.upsertRetentionPolicy).toHaveBeenCalledWith({
            scope: 'platform_audit',
            enabled: false,
            retentionDays: 45,
            maxRows: null,
            updatedBy: 'admin-2',
        })

        const holds = await run(repo.listHolds({ scope: 'platform_audit' }))
        expect(holds).toEqual([PLATFORM_ROW_MAPPED])
        expect(fake.orchestrator.listLegalHolds).toHaveBeenCalledWith({
            scope: 'platform_audit',
            limit: 500,
        })

        const active = await run(repo.activeHolds('platform_audit'))
        expect(active).toEqual([PLATFORM_ROW_MAPPED])
        expect(fake.orchestrator.listLegalHolds).toHaveBeenLastCalledWith({
            scope: 'platform_audit',
            active: true,
            limit: 500,
        })

        const byId = await run(repo.holdById('hold-auth-1'))
        expect(byId).toEqual(AUTH_ROW_MAPPED)

        const latest = await run(repo.latestRun('platform_audit'))
        expect(latest).toMatchObject({ id: 7, startedAt: new Date('2026-12-05T00:00:00.000Z') })
        expect(fake.orchestrator.listRetentionRuns).toHaveBeenCalledWith({
            scope: 'platform_audit',
            limit: 1,
        })

        const failed = await run(repo.latestFailedRun('auth_audit'))
        expect(failed).toMatchObject({ id: 6, status: 'failed' })
        expect(fake.orchestrator.listRetentionRuns).toHaveBeenLastCalledWith({
            scope: 'auth_audit',
            status: 'failed',
            limit: 1,
        })

        const recorded = await run(
            repo.recordRun({
                scope: 'platform_audit',
                trigger: 'manual',
                status: 'failed',
                cutoff: null,
                eligible: null,
                deleted: null,
                blockedByHold: null,
                checkpointId: null,
                error: 'boom',
                startedAt: new Date('2026-12-06T00:00:00.000Z'),
                finishedAt: null,
            })
        )
        expect(recorded).toMatchObject({
            id: 8,
            startedAt: new Date('2026-12-06T00:00:00.000Z'),
        })
        expect(fake.orchestrator.recordRetentionRun).toHaveBeenCalledWith({
            scope: 'platform_audit',
            trigger: 'manual',
            status: 'failed',
            cutoff: null,
            eligible: null,
            deleted: null,
            blockedByHold: null,
            checkpointId: null,
            error: 'boom',
            startedAt: new Date('2026-12-06T00:00:00.000Z'),
            finishedAt: null,
        })
    })
})
