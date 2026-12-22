import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RunbookApprovalRow,
    RunbookRow,
    RunbookRunRow,
} from '@deployer/schema/global/runtime/runbook'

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

function harness(
    input: {
        readonly runbook?: RunbookRow
        readonly runbooks?: readonly RunbookRow[]
    } = {}
) {
    const books: RunbookRow[] = [
        ...(input.runbooks ?? [input.runbook ?? runbookRow()]),
    ]
    let runbook = books[0] ?? runbookRow()
    const runs: RunbookRunRow[] = []
    const approvals: RunbookApprovalRow[] = []
    const events: {
        runId: string | null
        runbookId: string
        kind: string
        actor: string | null
        detail: Record<string, unknown>
    }[] = []
    const dispatched: string[] = []
    let consumedSlot: string | null = null
    let activeDedupe: RunbookRunRow | null = null

    const findBook = (id: string): RunbookRow | null =>
        books.find((book) => book.id === id) ?? null

    const repository = {
        find: vi.fn((id: string) => Effect.succeed(findBook(id))),
        findAny: vi.fn((id: string) => Effect.succeed(findBook(id))),
        listEnabledByTriggerDedupe: vi.fn(
            (filter: {
                readonly triggerKind: RunbookRow['triggerKind']
                readonly dedupeKey: string
                readonly organizationId?: string
            }) =>
                Effect.succeed(
                    filter.organizationId === undefined
                        ? []
                        : books
                              .filter(
                                  (book) =>
                                      book.enabled &&
                                      book.triggerKind === filter.triggerKind &&
                                      book.organizationId ===
                                          filter.organizationId &&
                                      typeof book.triggerConfig.dedupeKey ===
                                          'string'
                              )
                              .sort(
                                  (left, right) =>
                                      left.createdAt.getTime() -
                                      right.createdAt.getTime()
                              )
                              .slice(0, 50)
                )
        ),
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
                    actionRunId: row.actionRunId ?? null,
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
        updateActionRun: vi.fn((id: string, patch: Record<string, unknown>) =>
            Effect.succeed({ id, ...patch })
        ),
        parkRunForApproval: vi.fn((id: string) => {
            const index = runs.findIndex((run) => run.id === id)
            const current = runs[index]
            if (
                current === undefined ||
                (current.status !== 'queued' && current.status !== 'running')
            ) {
                return Effect.succeed(null)
            }
            const updated: RunbookRunRow = {
                ...current,
                status: 'pending_approval',
            }
            runs[index] = updated
            return Effect.succeed(updated)
        }),
        attachApproval: vi.fn((id: string, approvalId: string) => {
            const index = runs.findIndex((run) => run.id === id)
            const current = runs[index]
            if (current === undefined) return Effect.succeed(null)
            const updated = { ...current, approvalId }
            runs[index] = updated
            return Effect.succeed(updated)
        }),
        appendEvent: vi.fn(
            (event: {
                runId: string | null
                runbookId: string
                kind: string
                actor: string | null
                detail: Record<string, unknown>
            }) => {
                events.push(event)
                return Effect.succeed({
                    id: events.length,
                    ...event,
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
                approvals.find(
                    (approval) =>
                        approval.runId === runId &&
                        (approval.actionRunId === null ||
                            approval.actionRunId === undefined)
                ) ?? null
            return Effect.succeed(found)
        }),
        findApprovalForActionRun: vi.fn((actionRunId: string) => {
            const found =
                approvals.find(
                    (approval) => approval.actionRunId === actionRunId
                ) ?? null
            return Effect.succeed(found)
        }),
        findPendingActionApprovalForRun: vi.fn((runId: string) => {
            const found =
                approvals.find(
                    (approval) =>
                        approval.runId === runId &&
                        typeof approval.actionRunId === 'string' &&
                        approval.status === 'pending'
                ) ?? null
            return Effect.succeed(found)
        }),
        findLatestApprovalForRun: vi.fn((runId: string) => {
            const found =
                approvals
                    .filter((approval) => approval.runId === runId)
                    .at(-1) ?? null
            return Effect.succeed(found)
        }),
        findServiceScope: vi.fn((serviceId: string) =>
            Effect.succeed(
                serviceId === 'service-1'
                    ? { projectId: 'project-1', organizationId: ORG }
                    : null
            )
        ),
        findProjectScope: vi.fn((projectId: string) =>
            Effect.succeed(
                projectId === 'project-1' ? { organizationId: ORG } : null
            )
        ),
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
                const index = books.findIndex((book) => book.id === next.id)
                if (index >= 0) books[index] = next
                else books.push(next)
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
        Effect.provideService(RunbookDispatchPort, h.dispatch)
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

describe('RunbookService webhook system trigger', () => {
    it('executes a webhook-triggered runbook through the system trigger with dryRun', async () => {
        const h = harness({
            runbook: runbookRow({
                triggerKind: 'webhook',
                triggerConfig: { dedupeKey: 'deploy:*' },
            }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'webhook',
                    reason: 'inbound webhook deployment.failed',
                    dedupeKey: 'deploy:prod',
                    organizationId: ORG,
                    dryRun: true,
                })
            })
        )

        expect(result.runbookId).toBe('runbook-1')
        expect(result.trigger).toBe('webhook')
        expect(result.dryRun).toBe(true)
        expect(result.actor).toMatchObject({
            systemActor: 'system:webhook-runner',
            source: 'webhook',
        })
        expect(h.state.dispatched).toEqual(['run-1'])
        expect(
            h.state.events.find((event) => event.kind === 'runbook.triggered')
                ?.detail
        ).toMatchObject({
            trigger: 'webhook',
            dedupeKey: 'deploy:prod',
            dryRun: true,
        })
    })

    it('refuses a webhook trigger from another organization, disabled or wrong-trigger book', async () => {
        const otherOrg = '00000000-0000-0000-0000-000000000002'
        const wrongOrg = await fail(
            harness({
                runbook: runbookRow({
                    triggerKind: 'webhook',
                    triggerConfig: {},
                }),
            }),
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'webhook',
                    reason: 'inbound event',
                    organizationId: otherOrg,
                })
            })
        )
        expect(wrongOrg).toBeInstanceOf(RuntimeConflict)
        expect((wrongOrg as Error).message).toContain('different organization')

        const disabled = await fail(
            harness({
                runbook: runbookRow({
                    enabled: false,
                    triggerKind: 'webhook',
                    triggerConfig: {},
                }),
            }),
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'webhook',
                    reason: 'inbound event',
                    organizationId: ORG,
                })
            })
        )
        expect(disabled).toBeInstanceOf(RuntimeConflict)
        expect((disabled as Error).message).toContain('disabled')

        const wrongKind = await fail(
            harness({
                runbook: runbookRow({
                    triggerKind: 'alert',
                    triggerConfig: {},
                }),
            }),
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'webhook',
                    reason: 'inbound event',
                    organizationId: ORG,
                })
            })
        )
        expect(wrongKind).toBeInstanceOf(RuntimeConflict)
        expect((wrongKind as Error).message).toContain("configured for 'alert'")
    })

    it('dedupes an active webhook run by its dedupe key without creating a second run', async () => {
        const h = harness({
            runbook: runbookRow({
                triggerKind: 'webhook',
                triggerConfig: {},
            }),
        })
        h.state.setActiveDedupe({
            id: 'run-existing',
            runbookId: 'runbook-1',
            organizationId: ORG,
            status: 'running',
            trigger: 'webhook',
            dryRun: false,
            actor: { systemActor: 'system:webhook-runner', source: 'webhook' },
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
                dedupeKey: 'deploy:prod',
            },
            createdAt: AT,
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.triggerSystem({
                    id: 'runbook-1',
                    trigger: 'webhook',
                    reason: 'inbound event',
                    dedupeKey: 'deploy:prod',
                    organizationId: ORG,
                })
            })
        )
        expect(result.id).toBe('run-existing')
        expect(h.state.runs).toHaveLength(0)
        expect(h.state.dispatched).toEqual([])
        expect(
            h.state.events.find(
                (event) => event.kind === 'runbook.trigger-deduped'
            )?.actor
        ).toBe('system:webhook-runner')
    })
})

describe('RunbookService system dispatch', () => {
    it('matches only enabled runbooks with the trigger kind and configured dedupe key', async () => {
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-match',
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'metric-rule:r1' },
                }),
                runbookRow({
                    id: 'runbook-disabled',
                    enabled: false,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'metric-rule:r1' },
                }),
                runbookRow({
                    id: 'runbook-incident',
                    triggerKind: 'incident',
                    triggerConfig: { dedupeKey: 'metric-rule:r1' },
                }),
                runbookRow({
                    id: 'runbook-unconfigured',
                    triggerKind: 'alert',
                    triggerConfig: {},
                }),
                runbookRow({
                    id: 'runbook-other-key',
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'other-key' },
                }),
            ],
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'metric-rule:r1',
                    reason: 'cpu high',
                    eventType: 'platform.health.down',
                    organizationId: ORG,
                })
            })
        )

        expect(result.matched).toBe(1)
        expect(result.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-match',
        ])
        expect(result.failures).toEqual([])
        expect(h.state.dispatched).toEqual(['run-1'])
        expect(
            h.state.events.find((event) => event.kind === 'runbook.triggered')
                ?.detail
        ).toMatchObject({ dedupeKey: 'metric-rule:r1', trigger: 'alert' })
    })

    it('filters candidate books by organization when one is supplied', async () => {
        const otherOrg = '00000000-0000-0000-0000-000000000002'
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-org-a',
                    organizationId: ORG,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'shared-key' },
                }),
                runbookRow({
                    id: 'runbook-org-b',
                    organizationId: otherOrg,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'shared-key' },
                }),
            ],
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'shared-key',
                    reason: 'service down',
                    organizationId: otherOrg,
                })
            })
        )

        expect(result.matched).toBe(1)
        expect(result.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-org-b',
        ])
        expect(h.state.dispatched).toEqual(['run-1'])
    })

    it('returns the existing active run and appends a deduped audit event', async () => {
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-1',
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'cpu-high' },
                }),
            ],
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
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'cpu-high',
                    reason: 'cpu high',
                    organizationId: ORG,
                })
            })
        )

        expect(result.matched).toBe(1)
        expect(result.runs.map((entry) => entry.id)).toEqual(['run-existing'])
        expect(result.failures).toEqual([])
        expect(h.state.runs).toHaveLength(0)
        expect(h.state.dispatched).toEqual([])
        expect(h.state.events).toContainEqual(
            expect.objectContaining({
                kind: 'runbook.trigger-deduped',
                runId: 'run-existing',
                actor: 'system:alert-dispatcher',
                detail: { dedupeKey: 'cpu-high', trigger: 'alert' },
            })
        )
    })

    it('is an honest zero-match no-op when no book matches', async () => {
        const h = harness({
            runbook: runbookRow({ triggerKind: 'manual' }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'unmatched',
                    reason: 'cpu high',
                })
            })
        )

        expect(result).toEqual({ matched: 0, runs: [], failures: [] })
        expect(h.state.runs).toHaveLength(0)
        expect(h.state.events).toHaveLength(0)
        expect(h.state.dispatched).toEqual([])
    })

    it('isolates one candidate refusal and reports it beside the successful run', async () => {
        const good = runbookRow({
            id: 'runbook-good',
            triggerKind: 'alert',
            triggerConfig: { dedupeKey: 'iso' },
        })
        const bad = runbookRow({
            id: 'runbook-bad',
            enabled: false,
            triggerKind: 'alert',
            triggerConfig: { dedupeKey: 'iso' },
        })
        const h = harness({ runbooks: [good, bad] })
        vi.spyOn(h.repository, 'listEnabledByTriggerDedupe').mockImplementation(
            () => Effect.succeed([good, bad])
        )

        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'iso',
                    reason: 'cpu high',
                    organizationId: ORG,
                })
            })
        )

        expect(result.matched).toBe(2)
        expect(result.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-good',
        ])
        expect(result.failures).toHaveLength(1)
        expect(result.failures[0]).toMatchObject({ runbookId: 'runbook-bad' })
        expect(result.failures[0]?.reason).toContain('disabled')
        expect(h.state.dispatched).toEqual(['run-1'])
    })
})

describe('RunbookService wildcard and organization dispatch', () => {
    it('matches wildcard configured dedupe keys and keeps exact matching', async () => {
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-wildcard',
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'service:prod:*' },
                }),
                runbookRow({
                    id: 'runbook-exact',
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'alert:cpu-high' },
                }),
                runbookRow({
                    id: 'runbook-no-key',
                    triggerKind: 'alert',
                    triggerConfig: {},
                }),
            ],
        })
        const wildcard = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'service:prod:api',
                    reason: 'down',
                    organizationId: ORG,
                })
            })
        )
        expect(wildcard.matched).toBe(1)
        expect(wildcard.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-wildcard',
        ])

        const exact = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:cpu-high',
                    reason: 'high cpu',
                    organizationId: ORG,
                })
            })
        )
        expect(exact.matched).toBe(1)
        expect(exact.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-exact',
        ])

        const unmatched = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'service:staging:api',
                    reason: 'down',
                    organizationId: ORG,
                })
            })
        )
        expect(unmatched).toEqual({ matched: 0, runs: [], failures: [] })
    })

    it('matches organization-wide runbooks within the derived organization scope', async () => {
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-org-wide',
                    projectId: null,
                    serviceId: null,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'alert:*' },
                }),
                runbookRow({
                    id: 'runbook-sibling-project',
                    projectId: 'project-2',
                    serviceId: null,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: 'alert:*' },
                }),
            ],
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:disk-full',
                    reason: 'disk',
                    projectId: 'project-1',
                    serviceId: 'service-1',
                })
            })
        )
        expect(result.matched).toBe(1)
        expect(result.runs.map((entry) => entry.runbookId)).toEqual([
            'runbook-org-wide',
        ])
    })

    it('never matches another tenant and refuses an org-less cross-tenant sweep', async () => {
        const otherOrg = '00000000-0000-0000-0000-000000000002'
        const h = harness({
            runbooks: [
                runbookRow({
                    id: 'runbook-org-a',
                    organizationId: ORG,
                    triggerKind: 'alert',
                    triggerConfig: { dedupeKey: '*' },
                }),
            ],
        })
        const crossTenant = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:x',
                    reason: 'x',
                    organizationId: otherOrg,
                })
            })
        )
        expect(crossTenant).toEqual({ matched: 0, runs: [], failures: [] })

        const mismatchedScope = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:x',
                    reason: 'x',
                    organizationId: otherOrg,
                    serviceId: 'service-1',
                })
            })
        )
        expect(mismatchedScope).toEqual({ matched: 0, runs: [], failures: [] })

        const noScope = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:x',
                    reason: 'x',
                })
            })
        )
        expect(noScope).toEqual({ matched: 0, runs: [], failures: [] })
        expect(h.state.dispatched).toEqual([])
    })

    it('bounds the candidate set so a wildcard cannot fan out unbounded', async () => {
        const books = Array.from({ length: 55 }, (_, index) =>
            runbookRow({
                id: `runbook-${String(index)}`,
                name: `book-${String(index)}`,
                triggerKind: 'alert',
                triggerConfig: { dedupeKey: 'alert:*' },
            })
        )
        const h = harness({ runbooks: books })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.dispatchSystem({
                    trigger: 'alert',
                    dedupeKey: 'alert:storm',
                    reason: 'storm',
                    organizationId: ORG,
                })
            })
        )
        expect(result.matched).toBe(50)
        expect(result.runs).toHaveLength(50)
    })
})

describe('RunbookService action-level approval decisions', () => {
    const pendingRun = (): RunbookRunRow => ({
        id: 'run-action',
        runbookId: 'runbook-1',
        organizationId: ORG,
        status: 'pending_approval',
        trigger: 'manual',
        dryRun: false,
        actor: { userId: 'user-1' },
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
        },
        createdAt: AT,
    })

    const seedActionApproval = (h: ReturnType<typeof harness>) => {
        h.state.runs.push(pendingRun())
        h.state.approvals.push({
            id: 'approval-action',
            runbookId: 'runbook-1',
            runId: 'run-action',
            actionRunId: 'action-run-1',
            requestedBy: 'user-1',
            approverUserIds: ['approver-1'],
            status: 'pending',
            decidedBy: null,
            decidedAt: null,
            comment: null,
            expiresAt: new Date(Date.now() + 600_000),
            createdAt: AT,
        })
    }

    it('approves a step approval and dispatches the parked run', async () => {
        const h = harness()
        seedActionApproval(h)
        const approved = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.approve({
                    id: 'runbook-1',
                    runId: 'run-action',
                    requesterId: 'approver-1',
                    comment: 'go',
                })
            })
        )
        expect(approved.status).toBe('queued')
        expect(h.state.approvals[0]?.status).toBe('approved')
        expect(h.state.dispatched).toEqual(['run-action'])
    })

    it('rejects a step approval, fails the pending action run, and cancels the run', async () => {
        const h = harness()
        seedActionApproval(h)
        const rejected = await run(
            h,
            Effect.gen(function* () {
                const service = yield* RunbookService
                return yield* service.reject({
                    id: 'runbook-1',
                    runId: 'run-action',
                    requesterId: 'approver-1',
                    comment: 'no',
                })
            })
        )
        expect(rejected.status).toBe('cancelled')
        expect(h.state.approvals[0]?.status).toBe('rejected')
        expect(h.repository.updateActionRun).toHaveBeenCalledWith(
            'action-run-1',
            expect.objectContaining({ status: 'failed' })
        )
        expect(h.state.dispatched).toEqual([])
    })
})
