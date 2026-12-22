import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { FeatureFlagScheduleRepository } from '../repositories/feature-flag-schedule.repository'
import { FeatureFlagRepository } from '../repositories/feature-flag.repository'

import {
    FeatureFlagScheduleService,
    type FeatureFlagScheduleServiceShape,
} from './feature-flag-schedule.service'

import type {
    FeatureFlagApprovalAuthority,
    FeatureFlagApprovalDelegationRecord,
    FeatureFlagRecord,
    FeatureFlagScheduleRecord,
} from '../feature-flag.model'

const ORG = currentOrganizationId()
const OTHER_ORG = 'other-org'
const FLAG_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_FLAG_ID = '22222222-2222-4222-8222-222222222222'
const OPERATOR = 'operator-1'
const APPROVER = 'approver-1'
const DELEGATE = 'delegate-1'
const OUTSIDER = 'outsider-1'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const FUTURE = '2026-12-16T13:00:00.000Z'
const LATER = '2026-12-17T12:00:00.000Z'

const flagRecord = (
    overrides: Partial<FeatureFlagRecord> = {}
): FeatureFlagRecord => ({
    id: FLAG_ID,
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: '',
    kind: 'boolean',
    value: true,
    enabled: true,
    scopeKind: 'platform',
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 2,
    createdBy: OPERATOR,
    updatedBy: OPERATOR,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

type FakeUser = {
    readonly id: string
    readonly role: string
    readonly banned: boolean
}

function makeStore(seed: { readonly flagOrg?: string } = {}) {
    const flagOrg = seed.flagOrg ?? ORG
    const flags = new Map<
        string,
        { readonly org: string; record: FeatureFlagRecord }
    >([
        [FLAG_ID, { org: flagOrg, record: flagRecord() }],
        [
            OTHER_FLAG_ID,
            {
                org: flagOrg,
                record: flagRecord({
                    id: OTHER_FLAG_ID,
                    key: 'checkout.v3',
                    rowVersion: 1,
                }),
            },
        ],
    ])
    const users = new Map<string, FakeUser>([
        [OPERATOR, { id: OPERATOR, role: 'admin', banned: false }],
        [APPROVER, { id: APPROVER, role: 'superAdmin', banned: false }],
        [DELEGATE, { id: DELEGATE, role: 'user', banned: false }],
        [OUTSIDER, { id: OUTSIDER, role: 'user', banned: false }],
    ])
    const memberships = new Set<string>([
        `${ORG}:${DELEGATE}`,
        `${ORG}:${OPERATOR}`,
        `${ORG}:${APPROVER}`,
    ])
    const schedules: FeatureFlagScheduleRecord[] = []
    const delegations: FeatureFlagApprovalDelegationRecord[] = []
    const approvals: {
        scheduleId: string
        approverId: string
        decision: 'approved' | 'rejected'
        reason: string
        delegationId: string | null
    }[] = []
    let sequence = 0
    const id = (prefix: string) => `${prefix}-${String((sequence += 1))}`

    const authorityOf = (
        organizationId: string,
        actorId: string,
        flagId: string,
        at: Date
    ): FeatureFlagApprovalAuthority => {
        const actor = users.get(actorId)
        if (actor === undefined) {
            return { allowed: false, direct: false, delegationId: null }
        }
        if (
            (actor.role === 'superAdmin' || actor.role === 'admin') &&
            !actor.banned
        ) {
            return { allowed: true, direct: true, delegationId: null }
        }
        if (!memberships.has(`${organizationId}:${actorId}`)) {
            return { allowed: false, direct: false, delegationId: null }
        }
        for (const delegation of delegations) {
            if (
                delegation.organizationId !== organizationId ||
                delegation.delegateId !== actorId ||
                delegation.revokedAt !== null ||
                Date.parse(delegation.startsAt) > at.getTime() ||
                Date.parse(delegation.expiresAt) <= at.getTime()
            ) {
                continue
            }
            if (
                delegation.scopeKind === 'flag' &&
                delegation.flagId !== flagId
            ) {
                continue
            }
            const delegator = users.get(delegation.delegatorId)
            if (
                delegator === undefined ||
                delegator.banned ||
                (delegator.role !== 'superAdmin' && delegator.role !== 'admin')
            ) {
                continue
            }
            return {
                allowed: true,
                direct: false,
                delegationId: delegation.id,
            }
        }
        return { allowed: false, direct: false, delegationId: null }
    }

    const flagRepository = {
        findById: vi.fn((id: string) =>
            Effect.succeed(
                (() => {
                    const entry = flags.get(id)
                    if (entry?.org !== currentOrganizationId()) {
                        return null
                    }
                    return entry.record
                })()
            )
        ),
    }

    const scheduleRepository = {
        listSchedules: vi.fn((flagId: string) =>
            Effect.succeed(
                schedules
                    .filter(
                        (row) =>
                            row.organizationId === currentOrganizationId() &&
                            row.flagId === flagId
                    )
                    .sort((left, right) =>
                        left.scheduledFor.localeCompare(right.scheduledFor)
                    )
            )
        ),
        findScheduleById: vi.fn((scheduleId: string) =>
            Effect.succeed(
                schedules.find(
                    (row) =>
                        row.id === scheduleId &&
                        row.organizationId === currentOrganizationId()
                ) ?? null
            )
        ),
        insertSchedule: vi.fn(
            (input: {
                readonly flagId: string
                readonly flagScopeKind: FeatureFlagRecord['scopeKind']
                readonly scopeRef: string
                readonly patch: FeatureFlagScheduleRecord['patch']
                readonly baseRowVersion: number
                readonly scheduledFor: string
                readonly requestedBy: string
                readonly note: string
            }) => {
                const record: FeatureFlagScheduleRecord = {
                    id: id('schedule'),
                    organizationId: currentOrganizationId(),
                    flagId: input.flagId,
                    flagScopeKind: input.flagScopeKind,
                    scopeRef: input.scopeRef,
                    patch: input.patch,
                    baseRowVersion: input.baseRowVersion,
                    scheduledFor: input.scheduledFor,
                    status: 'pending_approval',
                    requestedBy: input.requestedBy,
                    approvedBy: null,
                    approvedAt: null,
                    appliedAt: null,
                    appliedBy: null,
                    failureCode: null,
                    failureReason: null,
                    cancelledBy: null,
                    cancelledAt: null,
                    cancelNote: '',
                    note: input.note,
                    createdAt: NOW.toISOString(),
                    updatedAt: NOW.toISOString(),
                }
                schedules.push(record)
                return Effect.succeed(record)
            }
        ),
        decideSchedule: vi.fn(
            (
                scheduleId: string,
                input: {
                    readonly approverId: string
                    readonly decision: 'approved' | 'rejected'
                    readonly reason: string
                    readonly delegationId: string | null
                    readonly decidedAt: string
                }
            ) => {
                const index = schedules.findIndex(
                    (row) =>
                        row.id === scheduleId &&
                        row.organizationId === currentOrganizationId()
                )
                const current = schedules[index]
                if (current === undefined)
                    return Effect.succeed({ kind: 'not_found' })
                if (
                    input.decision === 'approved' &&
                    current.status === 'approved' &&
                    current.approvedBy === input.approverId &&
                    approvals.some(
                        (row) =>
                            row.scheduleId === scheduleId &&
                            row.approverId === input.approverId &&
                            row.decision === 'approved'
                    )
                ) {
                    return Effect.succeed({
                        kind: 'idempotent',
                        schedule: current,
                    })
                }
                if (current.status !== 'pending_approval') {
                    return Effect.succeed({
                        kind: 'conflict',
                        schedule: current,
                    })
                }
                approvals.push({
                    scheduleId,
                    approverId: input.approverId,
                    decision: input.decision,
                    reason: input.reason,
                    delegationId: input.delegationId,
                })
                const next: FeatureFlagScheduleRecord = {
                    ...current,
                    status:
                        input.decision === 'approved' ? 'approved' : 'rejected',
                    ...(input.decision === 'approved'
                        ? {
                              approvedBy: input.approverId,
                              approvedAt: input.decidedAt,
                          }
                        : { failureReason: input.reason }),
                    updatedAt: input.decidedAt,
                }
                schedules[index] = next
                return Effect.succeed({ kind: 'updated', schedule: next })
            }
        ),
        cancelSchedule: vi.fn(
            (scheduleId: string, actorId: string, note: string, at: Date) => {
                const index = schedules.findIndex(
                    (row) =>
                        row.id === scheduleId &&
                        row.organizationId === currentOrganizationId()
                )
                const current = schedules[index]
                if (current === undefined)
                    return Effect.succeed({ kind: 'not_found' })
                if (
                    current.status !== 'pending_approval' &&
                    current.status !== 'approved'
                ) {
                    return Effect.succeed({
                        kind: 'conflict',
                        schedule: current,
                    })
                }
                const next: FeatureFlagScheduleRecord = {
                    ...current,
                    status: 'cancelled',
                    cancelledBy: actorId,
                    cancelledAt: at.toISOString(),
                    cancelNote: note,
                    updatedAt: at.toISOString(),
                }
                schedules[index] = next
                return Effect.succeed({ kind: 'updated', schedule: next })
            }
        ),
        listDueSchedules: vi.fn(
            (input: { readonly flagId?: string; readonly at: Date }) =>
                Effect.succeed(
                    schedules.filter(
                        (row) =>
                            row.organizationId === currentOrganizationId() &&
                            Date.parse(row.scheduledFor) <=
                                input.at.getTime() &&
                            (row.status === 'pending_approval' ||
                                row.status === 'approved') &&
                            (input.flagId === undefined ||
                                row.flagId === input.flagId)
                    )
                )
        ),
        listDueSchedulesForBackground: vi.fn(() => Effect.succeed([])),
        applyDueSchedule: vi.fn(),
        resolveApprovalAuthority: vi.fn(
            (input: {
                readonly organizationId: string
                readonly actorId: string
                readonly flagId: string
                readonly at: Date
            }) =>
                Effect.succeed(
                    authorityOf(
                        input.organizationId,
                        input.actorId,
                        input.flagId,
                        input.at
                    )
                )
        ),
        findUser: vi.fn((userId: string) =>
            Effect.succeed(
                (() => {
                    const found = users.get(userId)
                    return found === undefined ? null : { ...found }
                })()
            )
        ),
        isOrganizationMember: vi.fn((organizationId: string, userId: string) =>
            Effect.succeed(memberships.has(`${organizationId}:${userId}`))
        ),
        flagExistsInOrganization: vi.fn(
            (organizationId: string, flagId: string) =>
                Effect.succeed(flags.get(flagId)?.org === organizationId)
        ),
        listDelegations: vi.fn(() =>
            Effect.succeed(
                delegations.filter(
                    (row) => row.organizationId === currentOrganizationId()
                )
            )
        ),
        findDelegationById: vi.fn((delegationId: string) =>
            Effect.succeed(
                delegations.find(
                    (row) =>
                        row.id === delegationId &&
                        row.organizationId === currentOrganizationId()
                ) ?? null
            )
        ),
        insertDelegation: vi.fn(
            (input: {
                readonly delegatorId: string
                readonly delegateId: string
                readonly scopeKind: FeatureFlagApprovalDelegationRecord['scopeKind']
                readonly flagId: string | null
                readonly startsAt: string
                readonly expiresAt: string
                readonly note: string
                readonly createdBy: string
            }) => {
                const record: FeatureFlagApprovalDelegationRecord = {
                    id: id('delegation'),
                    organizationId: currentOrganizationId(),
                    delegatorId: input.delegatorId,
                    delegateId: input.delegateId,
                    scopeKind: input.scopeKind,
                    flagId: input.flagId,
                    startsAt: input.startsAt,
                    expiresAt: input.expiresAt,
                    revokedAt: null,
                    revokedBy: null,
                    note: input.note,
                    createdBy: input.createdBy,
                    createdAt: NOW.toISOString(),
                    updatedAt: NOW.toISOString(),
                }
                delegations.push(record)
                return Effect.succeed(record)
            }
        ),
        revokeDelegation: vi.fn(
            (delegationId: string, actorId: string, at: Date) => {
                const index = delegations.findIndex(
                    (row) =>
                        row.id === delegationId &&
                        row.organizationId === currentOrganizationId()
                )
                const current = delegations[index]
                if (current === undefined) {
                    throw new Error('delegation not found')
                }
                const next: FeatureFlagApprovalDelegationRecord = {
                    ...current,
                    revokedAt: at.toISOString(),
                    revokedBy: actorId,
                    updatedAt: at.toISOString(),
                }
                delegations[index] = next
                return Effect.succeed(next)
            }
        ),
    }

    const audits: unknown[] = []
    const audit = {
        recordQuietly: vi.fn((input: unknown) => {
            audits.push(input)
            return Effect.void
        }),
    }

    return {
        flags,
        users,
        schedules,
        delegations,
        approvals,
        audits,
        flagRepository,
        scheduleRepository,
        audit,
    }
}

function makeService(store: ReturnType<typeof makeStore>, now = NOW) {
    const service = new FeatureFlagScheduleService.live({ now: () => now })
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | FeatureFlagRepository
            | FeatureFlagScheduleRepository
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    FeatureFlagRepository,
                    store.flagRepository as unknown as FeatureFlagRepository['Service']
                ),
                Effect.provideService(
                    FeatureFlagScheduleRepository,
                    store.scheduleRepository as unknown as FeatureFlagScheduleRepository['Service']
                ),
                Effect.provideService(
                    PlatformAuditService,
                    store.audit as unknown as PlatformAuditService['Service']
                ),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { service, run }
}

const createInput = (
    overrides: Record<string, unknown> = {}
): Parameters<FeatureFlagScheduleServiceShape['schedule']>[2] => ({
    rowVersion: 2,
    scheduledFor: FUTURE,
    patch: { enabled: false, value: false, kind: 'boolean' },
    note: 'scheduled kill switch',
    ...overrides,
})

describe('FeatureFlagScheduleService.schedule', () => {
    it('stores a pending snapshot and records an audit event', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)

        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )

        expect(created).toMatchObject({
            flagId: FLAG_ID,
            flagScopeKind: 'platform',
            scopeRef: 'platform',
            baseRowVersion: 2,
            status: 'pending_approval',
            requestedBy: OPERATOR,
            scheduledFor: FUTURE,
        })
        expect(store.audits).toHaveLength(1)
    })

    it('refuses a scheduled time not in the future', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)

        await expect(
            run(
                service.schedule(
                    OPERATOR,
                    FLAG_ID,
                    createInput({ scheduledFor: NOW.toISOString() })
                )
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })
        expect(store.schedules).toHaveLength(0)
    })

    it('refuses a stale base rowVersion', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)

        await expect(
            run(
                service.schedule(
                    OPERATOR,
                    FLAG_ID,
                    createInput({ rowVersion: 1 })
                )
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagStaleError' })
        expect(store.schedules).toHaveLength(0)
    })

    it('refuses a merged patch that breaks kind/value rules', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)

        await expect(
            run(
                service.schedule(
                    OPERATOR,
                    FLAG_ID,
                    createInput({ patch: { kind: 'number' } })
                )
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })
        expect(store.schedules).toHaveLength(0)
    })

    it('does not expose a flag from another tenant', async () => {
        const store = makeStore({ flagOrg: OTHER_ORG })
        const { service, run } = makeService(store)

        await expect(
            run(service.schedule(OPERATOR, FLAG_ID, createInput()))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagNotFoundError' })
    })
})

describe('FeatureFlagScheduleService decisions', () => {
    it('refuses self-approval', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(APPROVER, FLAG_ID, createInput())
        )

        await expect(
            run(service.approve(APPROVER, created.id, {}))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })
        expect(store.schedules[0]?.status).toBe('pending_approval')
    })

    it('refuses approval from a non-delegate non-admin', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )

        await expect(
            run(service.approve(OUTSIDER, created.id, {}))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagForbiddenError' })
        expect(store.schedules[0]?.status).toBe('pending_approval')
    })

    it('approves once and treats a repeated approval by the same approver as idempotent', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )

        const first = await run(
            service.approve(APPROVER, created.id, { note: 'looks good' })
        )
        const second = await run(service.approve(APPROVER, created.id, {}))

        expect(first.status).toBe('approved')
        expect(first.approvedBy).toBe(APPROVER)
        expect(second.status).toBe('approved')
        expect(store.approvals).toHaveLength(1)
        expect(store.audits).toHaveLength(2) // schedule + one approval
    })

    it('rejects with the supplied reason and refuses terminal schedules', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )

        const rejected = await run(
            service.reject(APPROVER, created.id, { reason: 'freeze window' })
        )
        expect(rejected.status).toBe('rejected')
        await expect(
            run(service.approve(APPROVER, created.id, {}))
        ).rejects.toMatchObject({
            code: 'flag_schedule_conflict',
            data: { reason: 'flag_schedule_conflict' },
        })
    })

    it('cancels pending or approved schedules and refuses terminal conflicts', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )
        await run(service.approve(APPROVER, created.id, {}))

        const cancelled = await run(
            service.cancel(APPROVER, created.id, { note: 'changed plan' })
        )
        expect(cancelled.status).toBe('cancelled')
        await expect(
            run(service.cancel(APPROVER, created.id, {}))
        ).rejects.toMatchObject({ code: 'flag_schedule_conflict' })
    })

    it('refuses approval from a delegate after revocation or expiry', async () => {
        const store = makeStore()
        let clock = NOW
        const service = new FeatureFlagScheduleService.live({
            now: () => clock,
        })
        const run = <A, E>(
            effect: Effect.Effect<
                A,
                E,
                | FeatureFlagRepository
                | FeatureFlagScheduleRepository
                | PlatformAuditService
                | PlatformAuditRepository
                | DatabasePort
            >
        ) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        FeatureFlagRepository,
                        store.flagRepository as unknown as FeatureFlagRepository['Service']
                    ),
                    Effect.provideService(
                        FeatureFlagScheduleRepository,
                        store.scheduleRepository as unknown as FeatureFlagScheduleRepository['Service']
                    ),
                    Effect.provideService(
                        PlatformAuditService,
                        store.audit as unknown as PlatformAuditService['Service']
                    ),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )
        const delegation = await run(
            service.createDelegation(OPERATOR, {
                delegatorId: APPROVER,
                delegateId: DELEGATE,
                scopeKind: 'organization',
                flagId: null,
                expiresAt: LATER,
            })
        )
        const approved = await run(service.approve(DELEGATE, created.id, {}))
        expect(approved.status).toBe('approved')
        expect(store.approvals[0]?.delegationId).toBe(delegation.id)

        const second = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )
        await run(service.revokeDelegation(OPERATOR, delegation.id))
        await expect(
            run(service.approve(DELEGATE, second.id, {}))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagForbiddenError' })

        const third = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )
        await run(
            service.createDelegation(OPERATOR, {
                delegatorId: APPROVER,
                delegateId: DELEGATE,
                scopeKind: 'flag',
                flagId: FLAG_ID,
                expiresAt: LATER,
            })
        )
        clock = new Date('2026-12-18T00:00:00.000Z')
        await expect(
            run(service.approve(DELEGATE, third.id, {}))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagForbiddenError' })
    })
})

describe('FeatureFlagScheduleService delegations and due list', () => {
    it('validates delegation scope, membership and self-delegation', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)

        await expect(
            run(
                service.createDelegation(OPERATOR, {
                    delegatorId: APPROVER,
                    delegateId: APPROVER,
                    scopeKind: 'organization',
                    flagId: null,
                    expiresAt: LATER,
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })

        await expect(
            run(
                service.createDelegation(OPERATOR, {
                    delegatorId: APPROVER,
                    delegateId: OUTSIDER,
                    scopeKind: 'organization',
                    flagId: null,
                    expiresAt: LATER,
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })

        await expect(
            run(
                service.createDelegation(OPERATOR, {
                    delegatorId: APPROVER,
                    delegateId: DELEGATE,
                    scopeKind: 'flag',
                    flagId: '33333333-3333-4333-8333-333333333333',
                    expiresAt: LATER,
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })

        await expect(
            run(
                service.createDelegation(OPERATOR, {
                    delegatorId: OPERATOR,
                    delegateId: DELEGATE,
                    scopeKind: 'organization',
                    flagId: null,
                    expiresAt: NOW.toISOString(),
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })
    })

    it('scopes flag delegations to one flag and filters listDue/ listDelegations for delegates', async () => {
        const store = makeStore()
        const { service, run } = makeService(
            store,
            new Date('2026-12-16T13:30:00.000Z')
        )
        // Schedules were created while NOW was 12:00; create them with the same
        // injected clock as the service so FUTURE is due at 13:30.
        const creator = new FeatureFlagScheduleService.live({ now: () => NOW })
        const runCreator = <A, E>(
            effect: Effect.Effect<
                A,
                E,
                | FeatureFlagRepository
                | FeatureFlagScheduleRepository
                | PlatformAuditService
                | PlatformAuditRepository
                | DatabasePort
            >
        ) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        FeatureFlagRepository,
                        store.flagRepository as unknown as FeatureFlagRepository['Service']
                    ),
                    Effect.provideService(
                        FeatureFlagScheduleRepository,
                        store.scheduleRepository as unknown as FeatureFlagScheduleRepository['Service']
                    ),
                    Effect.provideService(
                        PlatformAuditService,
                        store.audit as unknown as PlatformAuditService['Service']
                    ),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        const dueFlag = await runCreator(
            creator.schedule(OPERATOR, FLAG_ID, createInput())
        )
        const dueOther = await runCreator(
            creator.schedule(
                OPERATOR,
                OTHER_FLAG_ID,
                createInput({ rowVersion: 1, patch: { value: false } })
            )
        )

        await run(
            service.createDelegation(OPERATOR, {
                delegatorId: APPROVER,
                delegateId: DELEGATE,
                scopeKind: 'flag',
                flagId: FLAG_ID,
                expiresAt: LATER,
            })
        )

        const delegateDue = await run(service.listDue(DELEGATE))
        expect(delegateDue.items.map((item) => item.id)).toEqual([dueFlag.id])

        const adminDue = await run(service.listDue(APPROVER))
        expect(adminDue.items.map((item) => item.id).sort()).toEqual(
            [dueFlag.id, dueOther.id].sort()
        )

        const outsiderDue = await run(service.listDue(OUTSIDER))
        expect(outsiderDue.items).toEqual([])

        const delegateList = await run(service.listDelegations(DELEGATE))
        expect(delegateList.items).toHaveLength(1)
        const adminList = await run(service.listDelegations(APPROVER))
        expect(adminList.items).toHaveLength(1)
        const outsiderList = await run(service.listDelegations(OUTSIDER))
        expect(outsiderList.items).toHaveLength(0)
    })

    it('isolates tenants for schedules, delegations and mutations', async () => {
        const store = makeStore()
        const { service, run } = makeService(store)
        const created = await run(
            service.schedule(OPERATOR, FLAG_ID, createInput())
        )
        await run(
            service.createDelegation(OPERATOR, {
                delegatorId: APPROVER,
                delegateId: DELEGATE,
                scopeKind: 'organization',
                flagId: null,
                expiresAt: LATER,
            })
        )

        const foreign = await runWithTenant(OTHER_ORG, async () => {
            const list = await run(service.schedules(FLAG_ID))
            const delegations = await run(service.listDelegations(APPROVER))
            const approve = await Effect.runPromise(
                Effect.result(service.approve(APPROVER, created.id, {})).pipe(
                    Effect.provideService(
                        FeatureFlagRepository,
                        store.flagRepository as unknown as FeatureFlagRepository['Service']
                    ),
                    Effect.provideService(
                        FeatureFlagScheduleRepository,
                        store.scheduleRepository as unknown as FeatureFlagScheduleRepository['Service']
                    ),
                    Effect.provideService(
                        PlatformAuditService,
                        store.audit as unknown as PlatformAuditService['Service']
                    ),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
            return { list, delegations, approve }
        })

        expect(foreign.list.items).toEqual([])
        expect(foreign.delegations.items).toEqual([])
        expect(foreign.approve._tag).toBe('Failure')
        if (foreign.approve._tag === 'Failure') {
            expect(foreign.approve.failure).toMatchObject({
                _tag: 'FeatureFlagScheduleNotFoundError',
            })
        }
    })
})
