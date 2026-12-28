import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RunbookApprovalRow,
    RunbookRow,
    RunbookRunRow,
} from '@deployer/schema/global/runtime/runbook'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    RuntimeConflict,
    RuntimeForbidden,
} from '../../../../../core/runtime.errors'
import {
    RunbookRepository,
    type RunbookRepositoryShape,
} from '../../repositories/runbook.repository'
import { RunbookDispatchPort } from '../../runbook.ports'

import { RunbookService } from './runbook.service'

const ORG = '00000000-0000-0000-0000-000000000001'
const AT = new Date('2026-12-09T12:00:00.000Z')

const runbookRow = (overrides: Partial<RunbookRow> = {}): RunbookRow => ({
    id: 'runbook-1',
    organizationId: ORG,
    projectId: null,
    serviceId: null,
    name: 'recover',
    description: '',
    enabled: true,
    triggerKind: 'manual',
    triggerConfig: {},
    approvalRequired: false,
    approverUserIds: [],
    dryRunDefault: false,
    retryLimit: 0,
    timeoutSeconds: 300,
    rowVersion: 1,
    createdBy: 'user-1',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
})

function harness(input: { readonly runbook?: RunbookRow } = {}) {
    let runbook = input.runbook ?? runbookRow()
    const runs: RunbookRunRow[] = []
    const approvals: RunbookApprovalRow[] = []
    const events: { kind: string; detail: Record<string, unknown> }[] = []
    const dispatched: string[] = []
    let consumedSlot: string | null = null
    let activeDedupe: RunbookRunRow | null = null

    const repository = {
        find: vi.fn(() => Effect.succeed(runbook)),
        findAny: vi.fn(() => Effect.succeed(runbook)),
        createRun: vi.fn((row: Omit<RunbookRunRow, 'id' | 'createdAt'>) => {
            const created: RunbookRunRow = {
                ...row,
                id: `run-${String(runs.length + 1)}`,
                createdAt: new Date(),
            }
            runs.push(created)
            return Effect.succeed(created)
        }),
        createApproval: vi.fn(
            (
                row: Omit<
                    RunbookApprovalRow,
                    | 'id'
                    | 'status'
                    | 'decidedBy'
                    | 'decidedAt'
                    | 'comment'
                    | 'createdAt'
                >
            ) => {
                const created: RunbookApprovalRow = {
                    ...row,
                    id: `approval-${String(approvals.length + 1)}`,
                    status: 'pending',
                    decidedBy: null,
                    decidedAt: null,
                    comment: null,
                    createdAt: new Date(),
                }
                approvals.push(created)
                return Effect.succeed(created)
            }
        ),
        attachApproval: vi.fn((id: string, approvalId: string) => {
            const index = runs.findIndex((run) => run.id === id)
            const current = runs[index]
            if (current === undefined) return Effect.succeed(null)
            const updated = { ...current, approvalId }
            runs[index] = updated
            return Effect.succeed(updated)
        }),
        appendEvent: vi.fn(
            (event: { kind: string; detail: Record<string, unknown> }) => {
                events.push(event)
                return Effect.succeed({
                    id: events.length,
                    runId: runs.at(-1)?.id ?? null,
                    runbookId: runbook.id,
                    kind: event.kind,
                    actor: null,
                    detail: event.detail,
                    createdAt: new Date(),
                })
            }
        ),
        findRun: vi.fn((id: string) => {
            const found = runs.find((run) => run.id === id) ?? null
            return Effect.succeed(found)
        }),
        findApprovalForRun: vi.fn((runId: string) => {
            const found =
                approvals.find((approval) => approval.runId === runId) ?? null
            return Effect.succeed(found)
        }),
        decideApproval: vi.fn(
            (
                id: string,
                patch: {
                    status: RunbookApprovalRow['status']
                    decidedBy: string | null
                    decidedAt: Date
                    comment?: string | null
                }
            ) => {
                const index = approvals.findIndex(
                    (approval) => approval.id === id
                )
                const current = approvals[index]
                if (current?.status !== 'pending') {
                    return Effect.succeed(null)
                }
                const updated: RunbookApprovalRow = {
                    ...current,
                    ...patch,
                }
                approvals[index] = updated
                return Effect.succeed(updated)
            }
        ),
        cancelRun: vi.fn((id: string, finishedAt: Date) => {
            const index = runs.findIndex((run) => run.id === id)
            const current = runs[index]
            if (current === undefined) return Effect.succeed(null)
            if (
                !['pending_approval', 'queued', 'running'].includes(
                    current.status
                )
            ) {
                return Effect.succeed(null)
            }
            const updated: RunbookRunRow = {
                ...current,
                status: 'cancelled',
                finishedAt,
                actor: current.actor ?? null,
            }
            runs[index] = updated
            return Effect.succeed(updated)
        }),
        queueRun: vi.fn((id: string) => {
            const index = runs.findIndex((run) => run.id === id)
            const current = runs[index]
            if (current?.status !== 'pending_approval') {
                return Effect.succeed(null)
            }
            const updated: RunbookRunRow = { ...current, status: 'queued' }
            runs[index] = updated
            return Effect.succeed(updated)
        }),
        hasRunForSlot: vi.fn(() => Effect.succeed(consumedSlot !== null)),
        findActiveRunByDedupe: vi.fn(() => Effect.succeed(activeDedupe)),
    } as unknown as RunbookRepositoryShape

    const dispatch = {
        dispatch: vi.fn((runId: string) => {
            dispatched.push(runId)
        }),
    }

    return {
        repository,
        dispatch,
        state: {
            get runbook() {
                return runbook
            },
            setRunbook(next: RunbookRow) {
                runbook = next
            },
            runs,
            approvals,
            events,
            dispatched,
            consumeSlot(slot: string | null) {
                consumedSlot = slot
            },
            setActiveDedupe(run: RunbookRunRow | null) {
                activeDedupe = run
            },
        },
    }
}

function withServices<A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) {
    return effect.pipe(
        Effect.provideService(RunbookService, new RunbookService.live()),
        Effect.provideService(RunbookRepository, h.repository),
        Effect.provideService(RunbookDispatchPort, h.dispatch),
        Effect.provideService(DatabasePort, {} as never)
    )
}

const run = <A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) => Effect.runPromise(withServices(h, effect) as Effect.Effect<A, E>)

const fail = <A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) =>
    Effect.runPromise(
        Effect.flip(withServices(h, effect)) as Effect.Effect<E, A>
    )

describe('RunbookService approval gating', () => {
    it('queues a plain manual run and dispatches it', async () => {
        const h = harness()
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )

        expect(result.status).toBe('queued')
        expect(h.state.dispatched).toEqual(['run-1'])
        expect(h.state.events.map((event) => event.kind)).toContain(
            'runbook.triggered'
        )
    })

    it('parks a run needing approval and never dispatches it', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: ['approver-1'],
            }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )

        expect(result.status).toBe('pending_approval')
        expect(result.approvalId).toBe('approval-1')
        expect(h.state.approvals).toHaveLength(1)
        expect(h.state.approvals[0]?.status).toBe('pending')
        expect(h.state.dispatched).toEqual([])
    })

    it('persists approval_unavailable when the approver list is empty', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: [],
            }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )

        expect(result.status).toBe('failed')
        expect(result.error).toContain('approval_unavailable')
        expect(h.state.approvals).toHaveLength(0)
        expect(h.state.dispatched).toEqual([])
    })

    it('approves as a listed approver, then dispatches', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: ['approver-1'],
            }),
        })
        const pending = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )
        const approved = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.approve({
                    id: 'runbook-1',
                    runId: pending.id,
                    requesterId: 'approver-1',
                    comment: 'go',
                })
            })
        )

        expect(approved.status).toBe('queued')
        expect(h.state.approvals[0]?.status).toBe('approved')
        expect(h.state.approvals[0]?.decidedBy).toBe('approver-1')
        expect(h.state.dispatched).toEqual([pending.id])
    })

    it('refuses an unlisted approver', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: ['approver-1'],
            }),
        })
        const pending = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )
        const error = await fail(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.approve({
                    id: 'runbook-1',
                    runId: pending.id,
                    requesterId: 'someone-else',
                })
            })
        )

        expect(error).toBeInstanceOf(RuntimeForbidden)
        expect(h.state.dispatched).toEqual([])
    })

    it('expires a stale approval and cancels its run instead of approving', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: ['approver-1'],
            }),
        })
        const pending = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )
        const approval = h.state.approvals[0]
        if (approval === undefined) throw new Error('approval missing')
        h.state.approvals[0] = {
            ...approval,
            expiresAt: new Date('2026-12-09T11:00:00.000Z'),
        }
        const error = await fail(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.approve({
                    id: 'runbook-1',
                    runId: pending.id,
                    requesterId: 'approver-1',
                })
            })
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(h.state.approvals[0]).toMatchObject({ status: 'expired' })
        expect(h.state.runs[0]).toMatchObject({ status: 'cancelled' })
        expect(h.state.dispatched).toEqual([])
    })

    it('rejects a run and cancels it', async () => {
        const h = harness({
            runbook: runbookRow({
                approvalRequired: true,
                approverUserIds: ['approver-1'],
            }),
        })
        const pending = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.trigger({
                    id: 'runbook-1',
                    requesterId: 'user-1',
                })
            })
        )
        const rejected = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.reject({
                    id: 'runbook-1',
                    runId: pending.id,
                    requesterId: 'approver-1',
                    comment: 'not now',
                })
            })
        )

        expect(rejected.status).toBe('cancelled')
        expect(h.state.approvals[0]?.status).toBe('rejected')
        expect(h.state.dispatched).toEqual([])
    })
})

describe('RunbookService triggers', () => {
    it('fires a schedule slot once and records it on the run', async () => {
        const h = harness({
            runbook: runbookRow({
                triggerKind: 'schedule',
                triggerConfig: { expression: '0 * * * *', timezone: 'UTC' },
            }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSchedule({
                    id: 'runbook-1',
                    scheduledFor: new Date('2026-12-09T12:00:00.000Z'),
                    now: AT,
                })
            })
        )

        expect(result?.trigger).toBe('schedule')
        expect(result?.summary.scheduledFor).toBe('2026-12-09T12:00:00.000Z')
        expect(h.state.dispatched).toEqual(['run-1'])

        h.state.consumeSlot('2026-12-09T12:00:00.000Z')
        const second = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSchedule({
                    id: 'runbook-1',
                    scheduledFor: new Date('2026-12-09T12:00:00.000Z'),
                    now: AT,
                })
            })
        )
        expect(second).toBeNull()
    })

    it('refuses a system trigger whose kind does not match the runbook', async () => {
        const h = harness()
        const error = await fail(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'alert',
                    reason: 'cpu high',
                })
            })
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(h.state.runs).toHaveLength(0)
    })

    it('dedupes an active alert run by key', async () => {
        const h = harness({
            runbook: runbookRow({ triggerKind: 'alert' }),
        })
        const existing: RunbookRunRow = {
            id: 'run-existing',
            runbookId: 'runbook-1',
            organizationId: ORG,
            status: 'running',
            trigger: 'alert',
            dryRun: false,
            actor: { systemActor: 'system:alert-dispatcher' },
            approvalId: null,
            startedAt: AT,
            finishedAt: null,
            error: null,
            summary: {
                total: 0,
                succeeded: 0,
                failed: 0,
                skipped: 0,
                unsupported: 0,
                dryRun: 0,
                dedupeKey: 'cpu-high',
            },
            createdAt: AT,
        }
        h.state.setActiveDedupe(existing)
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'alert',
                    reason: 'cpu high',
                    dedupeKey: 'cpu-high',
                })
            })
        )

        expect(result.id).toBe('run-existing')
        expect(h.state.runs).toHaveLength(0)
        expect(h.state.dispatched).toEqual([])
    })
})
