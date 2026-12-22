import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    hasDirectApprovalAuthority,
    mergeScheduledPatch,
    type FeatureFlagApprovalAuthority,
    type FeatureFlagApprovalDelegationRecord,
    type FeatureFlagDueOutcome,
    type FeatureFlagRecord,
    type FeatureFlagScheduleRecord,
} from '../feature-flag.model'
import { FeatureFlagScheduleRepository } from '../repositories/feature-flag-schedule.repository'

import { FeatureFlagScheduleScheduler } from './feature-flag-schedule-scheduler.service'

const ORG = currentOrganizationId()
const OTHER_ORG = 'other-org'
const FLAG_ID = '11111111-1111-4111-8111-111111111111'
const SECOND_FLAG_ID = '22222222-2222-4222-8222-222222222222'
const APPROVER = 'approver-1'
const DELEGATE = 'delegate-1'
const REQUESTER = 'requester-1'
const DUE_AT = '2026-12-16T12:30:00.000Z'

const baseFlag = (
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
    rowVersion: 1,
    createdBy: REQUESTER,
    updatedBy: REQUESTER,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

type UserRow = { id: string; role: string; banned: boolean }
type StoredFlag = { org: string; record: FeatureFlagRecord }

function makeBackgroundStore(
    seed: {
        readonly users?: readonly UserRow[]
        readonly delegations?: readonly FeatureFlagApprovalDelegationRecord[]
        readonly schedules?: readonly FeatureFlagScheduleRecord[]
        readonly flags?: readonly StoredFlag[]
        readonly failForFlagIds?: readonly string[]
    } = {}
) {
    const users = new Map<string, UserRow>(
        (
            seed.users ?? [
                { id: APPROVER, role: 'admin', banned: false },
                { id: DELEGATE, role: 'user', banned: false },
            ]
        ).map((row) => [row.id, { ...row }])
    )
    const memberships = new Set<string>([`${ORG}:${DELEGATE}`])
    const flags = new Map<string, StoredFlag>(
        (
            seed.flags ?? [
                { org: ORG, record: baseFlag() },
                {
                    org: ORG,
                    record: baseFlag({
                        id: SECOND_FLAG_ID,
                        key: 'checkout.v3',
                    }),
                },
            ]
        ).map((entry) => [
            entry.record.id,
            { ...entry, record: { ...entry.record } },
        ])
    )
    const schedules: FeatureFlagScheduleRecord[] = (seed.schedules ?? []).map(
        (row) => ({ ...row })
    )
    const delegations = (seed.delegations ?? []).map((row) => ({ ...row }))
    const events: { flagId: string; action: string; actorId: string }[] = []
    const failForFlagIds = new Set(seed.failForFlagIds ?? [])

    const authorityAt = (
        organizationId: string,
        actorId: string,
        flagId: string,
        at: Date
    ): FeatureFlagApprovalAuthority => {
        const actor = users.get(actorId)
        if (actor === undefined) {
            return { allowed: false, direct: false, delegationId: null }
        }
        if (hasDirectApprovalAuthority(actor)) {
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
                !hasDirectApprovalAuthority(delegator)
            ) {
                continue
            }
            return { allowed: true, direct: false, delegationId: delegation.id }
        }
        return { allowed: false, direct: false, delegationId: null }
    }

    const repository = {
        listDueSchedulesForBackground: vi.fn(
            (input: { readonly at: Date; readonly limit: number }) =>
                Effect.succeed(
                    schedules
                        .filter(
                            (row) =>
                                Date.parse(row.scheduledFor) <=
                                    input.at.getTime() &&
                                (row.status === 'pending_approval' ||
                                    row.status === 'approved')
                        )
                        .sort((left, right) =>
                            left.scheduledFor.localeCompare(right.scheduledFor)
                        )
                        .slice(0, input.limit)
                )
        ),
        applyDueSchedule: vi.fn(
            (
                organizationId: string,
                scheduleId: string,
                at: Date
            ): Effect.Effect<FeatureFlagDueOutcome, Error> => {
                const index = schedules.findIndex(
                    (row) =>
                        row.id === scheduleId &&
                        row.organizationId === organizationId
                )
                const schedule = schedules[index]
                if (schedule === undefined) {
                    return Effect.succeed({ kind: 'not_found' })
                }
                if (Date.parse(schedule.scheduledFor) > at.getTime()) {
                    return Effect.succeed({ kind: 'not_due' })
                }
                if (schedule.status === 'pending_approval') {
                    return Effect.succeed({
                        kind: 'pending_approval',
                        organizationId,
                        schedule,
                        code: 'flag_change_pending_approval',
                    })
                }
                if (schedule.status !== 'approved') {
                    return Effect.succeed({ kind: 'not_due' })
                }
                if (failForFlagIds.has(schedule.flagId)) {
                    return Effect.fail(new Error('simulated row failure'))
                }
                const refuse = (
                    code:
                        | 'flag_change_pending_approval'
                        | 'flag_schedule_conflict',
                    reason: string
                ): FeatureFlagDueOutcome => {
                    const next: FeatureFlagScheduleRecord = {
                        ...schedule,
                        status: 'refused',
                        failureCode: code,
                        failureReason: reason,
                        updatedAt: at.toISOString(),
                    }
                    schedules[index] = next
                    return {
                        kind: 'refused',
                        organizationId,
                        schedule: next,
                        code,
                        reason,
                    }
                }
                if (schedule.approvedBy === null) {
                    return Effect.succeed(
                        refuse(
                            'flag_change_pending_approval',
                            'missing approver'
                        )
                    )
                }
                const authority = authorityAt(
                    organizationId,
                    schedule.approvedBy,
                    schedule.flagId,
                    at
                )
                if (!authority.allowed) {
                    return Effect.succeed(
                        refuse(
                            'flag_change_pending_approval',
                            'approver authority ended'
                        )
                    )
                }
                const stored = flags.get(schedule.flagId)
                if (stored?.org !== organizationId) {
                    return Effect.succeed(
                        refuse('flag_schedule_conflict', 'flag deleted')
                    )
                }
                if (
                    stored.record.scopeKind !== schedule.flagScopeKind ||
                    stored.record.scopeRef !== schedule.scopeRef
                ) {
                    return Effect.succeed(
                        refuse('flag_schedule_conflict', 'scope changed')
                    )
                }
                if (stored.record.rowVersion !== schedule.baseRowVersion) {
                    return Effect.succeed(
                        refuse('flag_schedule_conflict', 'row version stale')
                    )
                }
                const merged = mergeScheduledPatch(
                    stored.record,
                    schedule.patch
                )
                if (!merged.ok) {
                    return Effect.succeed(
                        refuse('flag_schedule_conflict', merged.reason)
                    )
                }
                const nextFlag: FeatureFlagRecord = {
                    ...merged.next,
                    rowVersion: stored.record.rowVersion + 1,
                    updatedAt: at.toISOString(),
                }
                flags.set(schedule.flagId, {
                    org: organizationId,
                    record: nextFlag,
                })
                events.push({
                    flagId: schedule.flagId,
                    action: 'value_changed',
                    actorId: schedule.approvedBy,
                })
                const nextSchedule: FeatureFlagScheduleRecord = {
                    ...schedule,
                    status: 'applied',
                    appliedAt: at.toISOString(),
                    appliedBy: schedule.approvedBy,
                    updatedAt: at.toISOString(),
                }
                schedules[index] = nextSchedule
                return Effect.succeed({
                    kind: 'applied',
                    organizationId,
                    schedule: nextSchedule,
                    flag: nextFlag,
                })
            }
        ),
    }

    const auditInputs: unknown[] = []
    const audit = {
        recordQuietly: vi.fn((input: unknown) => {
            auditInputs.push(input)
            return Effect.void
        }),
    }

    return {
        users,
        flags,
        schedules,
        delegations,
        events,
        repository,
        audit,
        auditInputs,
    }
}

const scheduleRecord = (
    overrides: Partial<FeatureFlagScheduleRecord> = {}
): FeatureFlagScheduleRecord => ({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    organizationId: ORG,
    flagId: FLAG_ID,
    flagScopeKind: 'platform',
    scopeRef: 'platform',
    patch: { enabled: false, value: false, kind: 'boolean' },
    baseRowVersion: 1,
    scheduledFor: DUE_AT,
    status: 'approved',
    requestedBy: REQUESTER,
    approvedBy: APPROVER,
    approvedAt: '2026-12-16T12:05:00.000Z',
    appliedAt: null,
    appliedBy: null,
    failureCode: null,
    failureReason: null,
    cancelledBy: null,
    cancelledAt: null,
    cancelNote: '',
    note: 'scheduled change',
    createdAt: '2026-12-16T12:01:00.000Z',
    updatedAt: '2026-12-16T12:05:00.000Z',
    ...overrides,
})

function makeScheduler(
    store: ReturnType<typeof makeBackgroundStore>,
    now = new Date('2026-12-16T12:35:00.000Z')
) {
    const scheduler = new FeatureFlagScheduleScheduler.live({
        now: () => now,
        tickMs: 30_000,
        batchSize: 10,
    })
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | FeatureFlagScheduleRepository
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    FeatureFlagScheduleRepository,
                    store.repository as unknown as FeatureFlagScheduleRepository['Service']
                ),
                Effect.provideService(
                    PlatformAuditService,
                    store.audit as unknown as PlatformAuditService['Service']
                ),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { scheduler, run }
}

describe('FeatureFlagScheduleScheduler.tick', () => {
    it('applies an approved due change once and records the apply audit', async () => {
        const store = makeBackgroundStore({
            schedules: [scheduleRecord()],
        })
        const { scheduler, run } = makeScheduler(store)

        const first = await run(scheduler.tick())
        const second = await run(scheduler.tick())

        expect(first).toHaveLength(1)
        expect(first[0]).toMatchObject({ kind: 'applied' })
        expect(second).toEqual([])
        expect(store.flags.get(FLAG_ID)?.record).toMatchObject({
            enabled: false,
            value: false,
            rowVersion: 2,
        })
        expect(store.events).toHaveLength(1)
        expect(store.auditInputs).toEqual([
            expect.objectContaining({
                action: 'flag.schedule.apply',
                actorLabel: 'system:feature-flag-scheduler',
            }),
        ])
    })

    it('leaves a pending-approval due change untouched with a typed refusal', async () => {
        const store = makeBackgroundStore({
            schedules: [
                scheduleRecord({
                    status: 'pending_approval',
                    approvedBy: null,
                    approvedAt: null,
                }),
            ],
        })
        const { scheduler, run } = makeScheduler(store)

        const outcomes = await run(scheduler.tick())

        expect(outcomes).toEqual([
            expect.objectContaining({
                kind: 'pending_approval',
                code: 'flag_change_pending_approval',
            }),
        ])
        expect(store.schedules[0]?.status).toBe('pending_approval')
        expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(1)
        expect(store.events).toHaveLength(0)
        expect(store.auditInputs).toHaveLength(0)
    })

    it('refuses a due approved change after the approver loses authority', async () => {
        const store = makeBackgroundStore({
            users: [{ id: APPROVER, role: 'user', banned: false }],
            schedules: [scheduleRecord()],
        })
        const { scheduler, run } = makeScheduler(store)

        const outcomes = await run(scheduler.tick())

        expect(outcomes[0]).toMatchObject({
            kind: 'refused',
            code: 'flag_change_pending_approval',
        })
        expect(store.schedules[0]).toMatchObject({
            status: 'refused',
            failureCode: 'flag_change_pending_approval',
        })
        expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(1)
        expect(store.events).toHaveLength(0)
        expect(store.auditInputs).toEqual([
            expect.objectContaining({ action: 'flag.schedule.refuse' }),
        ])
    })

    it('refuses when a delegate approver lost the delegation before due time', async () => {
        const store = makeBackgroundStore({
            users: [
                { id: APPROVER, role: 'admin', banned: false },
                { id: DELEGATE, role: 'user', banned: false },
            ],
            delegations: [
                {
                    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                    organizationId: ORG,
                    delegatorId: APPROVER,
                    delegateId: DELEGATE,
                    scopeKind: 'organization',
                    flagId: null,
                    startsAt: '2026-12-16T11:00:00.000Z',
                    expiresAt: '2026-12-16T14:00:00.000Z',
                    revokedAt: '2026-12-16T12:10:00.000Z',
                    revokedBy: APPROVER,
                    note: '',
                    createdBy: APPROVER,
                    createdAt: '2026-12-16T11:00:00.000Z',
                    updatedAt: '2026-12-16T12:10:00.000Z',
                },
            ],
            schedules: [scheduleRecord({ approvedBy: DELEGATE })],
        })
        const { scheduler, run } = makeScheduler(store)

        const outcomes = await run(scheduler.tick())

        expect(outcomes[0]).toMatchObject({
            kind: 'refused',
            code: 'flag_change_pending_approval',
        })
        expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(1)
        expect(store.events).toHaveLength(0)
    })

    it.each([
        ['stale row version', () => ({ baseRowVersion: 9 }), {}],
        [
            'scope changed',
            () => ({}),
            { scopeKind: 'project' as const, scopeRef: 'project-1' },
        ],
        ['flag deleted', () => ({}), null],
    ])(
        'refuses with flag_schedule_conflict when %s',
        async (_label, scheduleOverride, flagOverride) => {
            const seededFlag =
                flagOverride === null
                    ? []
                    : [
                          {
                              org: ORG,
                              record: baseFlag(flagOverride),
                          },
                      ]
            const store = makeBackgroundStore({
                flags: seededFlag,
                schedules: [scheduleRecord(scheduleOverride())],
            })
            const { scheduler, run } = makeScheduler(store)

            const outcomes = await run(scheduler.tick())

            expect(outcomes[0]).toMatchObject({
                kind: 'refused',
                code: 'flag_schedule_conflict',
            })
            expect(store.schedules[0]).toMatchObject({
                status: 'refused',
                failureCode: 'flag_schedule_conflict',
            })
            if (flagOverride !== null) {
                expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(1)
            }
            expect(store.events).toHaveLength(0)
        }
    )

    it('isolates a per-row failure so the rest of the batch still applies', async () => {
        const store = makeBackgroundStore({
            schedules: [
                scheduleRecord({
                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    flagId: SECOND_FLAG_ID,
                }),
                scheduleRecord({
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    flagId: FLAG_ID,
                }),
            ],
            failForFlagIds: [SECOND_FLAG_ID],
        })
        const { scheduler, run } = makeScheduler(store)

        const outcomes = await run(scheduler.tick())

        expect(outcomes).toHaveLength(1)
        expect(outcomes[0]).toMatchObject({ kind: 'applied' })
        expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(2)
        expect(store.flags.get(SECOND_FLAG_ID)?.record.rowVersion).toBe(1)
    })

    it('uses the row organization explicitly regardless of request tenant context', async () => {
        const otherSchedule = scheduleRecord({
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            organizationId: OTHER_ORG,
            flagId: '33333333-3333-4333-8333-333333333333',
        })
        const store = makeBackgroundStore({
            flags: [
                { org: ORG, record: baseFlag() },
                {
                    org: OTHER_ORG,
                    record: baseFlag({
                        id: '33333333-3333-4333-8333-333333333333',
                        key: 'other.flag',
                    }),
                },
            ],
            schedules: [scheduleRecord(), otherSchedule],
        })
        const { scheduler, run } = makeScheduler(store)

        const outcomes = await runWithTenant('foreign-tenant', () =>
            run(scheduler.tick())
        )

        expect(outcomes.map((outcome) => outcome.kind)).toEqual([
            'applied',
            'applied',
        ])
        expect(store.repository.applyDueSchedule).toHaveBeenCalledWith(
            ORG,
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            expect.any(Date)
        )
        expect(store.repository.applyDueSchedule).toHaveBeenCalledWith(
            OTHER_ORG,
            'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            expect.any(Date)
        )
        expect(store.flags.get(FLAG_ID)?.record.rowVersion).toBe(2)
        expect(
            store.flags.get('33333333-3333-4333-8333-333333333333')?.record
                .rowVersion
        ).toBe(2)
    })
})
