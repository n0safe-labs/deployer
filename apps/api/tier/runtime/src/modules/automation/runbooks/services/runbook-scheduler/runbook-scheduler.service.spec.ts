import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    RunbookRepository,
    type RunbookRepositoryShape,
} from '../../repositories/runbook.repository'

import { RunbookScheduler } from './runbook-scheduler.service'
import { RunbookService, type RunbookServiceShape } from '../runbook/runbook.service'

import type { RunbookScheduleInputRow } from '../../repositories/runbook.repository'

const ORG = '00000000-0000-0000-0000-000000000001'
const OLD = new Date('2020-01-01T00:00:00.000Z')

function scheduleInput(
    overrides: {
        readonly expression?: string
        readonly enabled?: boolean
        readonly createdAt?: Date
        readonly lastRunAt?: Date | null
    } = {}
): RunbookScheduleInputRow {
    return {
        runbook: {
            id: 'runbook-1',
            organizationId: ORG,
            projectId: null,
            serviceId: null,
            name: 'nightly-recover',
            description: '',
            enabled: overrides.enabled ?? true,
            triggerKind: 'schedule',
            triggerConfig: {
                expression: overrides.expression ?? '0 * * * *',
                timezone: 'UTC',
            },
            approvalRequired: false,
            approverUserIds: [],
            dryRunDefault: false,
            retryLimit: 0,
            timeoutSeconds: 300,
            rowVersion: 1,
            createdBy: 'user-1',
            createdAt: overrides.createdAt ?? OLD,
            updatedAt: OLD,
        },
        lastRunAt: overrides.lastRunAt ?? null,
    }
}

function harness(input: {
    readonly inputs?: RunbookScheduleInputRow[]
    readonly leader?: boolean
    readonly consumed?: boolean
}) {
    const triggered: { id: string; scheduledFor: Date }[] = []
    const repositoryMocks = {
        listScheduleInputs: vi.fn(() =>
            Effect.succeed(input.inputs ?? [scheduleInput()])
        ),
        hasRunForSlot: vi.fn(() => Effect.succeed(input.consumed ?? false)),
    }
    const repository = repositoryMocks as unknown as RunbookRepositoryShape

    const serviceMocks = {
        triggerSchedule: vi.fn((call: { id: string; scheduledFor: Date }) => {
            triggered.push(call)
            return Effect.succeed({
                id: 'run-1',
                runbookId: call.id,
                organizationId: ORG,
                status: 'queued' as const,
                trigger: 'schedule' as const,
                dryRun: false,
                actor: { systemActor: 'system:runbook-scheduler' },
                approvalId: null,
                startedAt: null,
                finishedAt: null,
                error: null,
                summary: {
                    total: 0,
                    succeeded: 0,
                    failed: 0,
                    skipped: 0,
                    unsupported: 0,
                    dryRun: 0,
                    scheduledFor: call.scheduledFor.toISOString(),
                },
                createdAt: new Date(),
            })
        }),
        expireStaleApprovals: vi.fn(() => Effect.succeed(0)),
    }
    const service = serviceMocks as unknown as RunbookServiceShape

    let holder = input.leader === false ? 'other' : null
    const leaderMocks = {
        isLeader: vi.fn(() => holder === 'me'),
        tryAcquire: vi.fn(() =>
            Effect.sync(() => {
                holder ??= 'me'
                return holder === 'me'
            })
        ),
        release: vi.fn(() => Effect.succeed(undefined)),
    }
    const leader = leaderMocks as never

    return {
        repository,
        repositoryMocks,
        service,
        serviceMocks,
        leader,
        leaderMocks,
        triggered,
        run: () =>
            new RunbookScheduler.live()
                .runCycle()
                .pipe(
                    Effect.provideService(RunbookRepository, repository),
                    Effect.provideService(RunbookService, service),
                    Effect.provideService(ControlPlaneLeaderService, leader),
                    Effect.provideService(DatabasePort, {} as never)
                ) as Effect.Effect<Date | null>,
    }
}

describe('RunbookScheduler', () => {
    it('fires one due slot through the service', async () => {
        const h = harness({})
        const next = await Effect.runPromise(h.run())

        expect(h.triggered).toHaveLength(1)
        expect(h.triggered[0]?.scheduledFor.toISOString()).toBe(
            '2020-01-01T01:00:00.000Z'
        )
        expect(h.serviceMocks.expireStaleApprovals).toHaveBeenCalledTimes(1)
        expect(next).not.toBeNull()
    })

    it('does nothing on a replica without the lease', async () => {
        const h = harness({ leader: false })
        const next = await Effect.runPromise(h.run())

        expect(h.triggered).toEqual([])
        expect(next).not.toBeNull()
        expect(next!.getTime()).toBeGreaterThan(Date.now())
    })

    it('does not refire a slot another cycle already consumed', async () => {
        const h = harness({ consumed: true })
        await Effect.runPromise(h.run())

        expect(h.triggered).toEqual([])
        expect(h.repositoryMocks.hasRunForSlot).toHaveBeenCalledWith(
            'runbook-1',
            '2020-01-01T01:00:00.000Z'
        )
    })

    it('wakes at the next future occurrence when nothing is due', async () => {
        const h = harness({
            inputs: [
                scheduleInput({
                    expression: '0 0 1 1 *',
                    createdAt: new Date(Date.now() - 60_000),
                }),
            ],
        })
        const next = await Effect.runPromise(h.run())

        expect(h.triggered).toEqual([])
        expect(next).not.toBeNull()
        expect(next!.getTime()).toBeGreaterThan(Date.now())
    })

    it('polls on the bounded safety delay with no schedule books', async () => {
        const h = harness({ inputs: [] })
        const next = await Effect.runPromise(h.run())

        expect(next).toBeNull()
        expect(h.triggered).toEqual([])
    })
})
