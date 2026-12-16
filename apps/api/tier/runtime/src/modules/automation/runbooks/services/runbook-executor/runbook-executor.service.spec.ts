import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type {
    RunbookActionRow,
    RunbookActionRunRow,
    RunbookApprovalRow,
    RunbookRow,
    RunbookRunRow,
} from '@deployer/schema/global/runtime/runbook'

import {
    RunbookRepository,
    type RunbookRepositoryShape,
} from '../../repositories/runbook.repository'
import {
    RunbookDeploymentPort,
    type RunbookDeploymentShape,
} from '../../runbook.ports'

import {
    RunbookExecutor,
    type RunbookExecutorShape,
} from './runbook-executor.service'

const ORG = '00000000-0000-0000-0000-000000000001'
const AT = new Date('2026-12-09T12:00:00.000Z')

const runbookRow = (overrides: Partial<RunbookRow> = {}): RunbookRow => ({
    id: 'runbook-1',
    organizationId: ORG,
    projectId: null,
    serviceId: '11111111-1111-4111-8111-111111111111',
    name: 'recover-web',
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

const actionRow = (
    kind: RunbookActionRow['kind'],
    overrides: Partial<RunbookActionRow> = {}
): RunbookActionRow => ({
    id: `action-${kind}`,
    runbookId: 'runbook-1',
    position: 0,
    kind,
    config: {},
    continueOnFailure: false,
    retries: 0,
    timeoutSeconds: null,
    createdAt: AT,
    ...overrides,
})

const runRow = (overrides: Partial<RunbookRunRow> = {}): RunbookRunRow => ({
    id: 'run-1',
    runbookId: 'runbook-1',
    organizationId: ORG,
    status: 'queued',
    trigger: 'manual',
    dryRun: false,
    actor: { userId: 'user-1' },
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
    },
    createdAt: AT,
    ...overrides,
})

function harness(input: {
    readonly actions: RunbookActionRow[]
    readonly run?: RunbookRunRow
    readonly runbook?: RunbookRow
    readonly latest?: {
        id: string
        environment: string
        environmentId: string | null
        containerName: string | null
        metadata: unknown
    } | null
    readonly containers?: { id: string; name: string; status: string }[]
    readonly restartFails?: boolean
    readonly exec?: Effect.Effect<{ exitCode: number; output: string }>
}) {
    let run = input.run ?? runRow()
    const actionRuns: RunbookActionRunRow[] = []
    const approvals: RunbookApprovalRow[] = []
    const events: { kind: string; detail: Record<string, unknown> }[] = []
    const terminal = new Set([
        'succeeded',
        'partial',
        'failed',
        'cancelled',
        'dry_run',
    ])

    const repository = {
        findRun: vi.fn(() => Effect.succeed(run)),
        findAny: vi.fn(() => Effect.succeed(input.runbook ?? runbookRow())),
        listActions: vi.fn(() => Effect.succeed(input.actions)),
        startRun: vi.fn((_id: string, startedAt: Date) => {
            if (run.status !== 'queued') return Effect.succeed(null)
            run = { ...run, status: 'running', startedAt }
            return Effect.succeed(run)
        }),
        findApprovalForRun: vi.fn(() => Effect.succeed(null)),
        createActionRun: vi.fn(
            (row: Omit<RunbookActionRunRow, 'id' | 'createdAt'>) => {
                const created: RunbookActionRunRow = {
                    ...row,
                    id: `action-run-${String(actionRuns.length + 1)}`,
                    createdAt: new Date(),
                }
                actionRuns.push(created)
                return Effect.succeed(created)
            }
        ),
        listActionRuns: vi.fn(() => Effect.succeed([...actionRuns])),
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
        findApprovalForActionRun: vi.fn((actionRunId: string) =>
            Effect.succeed(
                approvals.find(
                    (approval) => approval.actionRunId === actionRunId
                ) ?? null
            )
        ),
        parkRunForApproval: vi.fn((id: string) => {
            if (run.id !== id) return Effect.succeed(null)
            if (run.status !== 'queued' && run.status !== 'running') {
                return Effect.succeed(null)
            }
            run = { ...run, status: 'pending_approval' }
            return Effect.succeed(run)
        }),
        updateActionRun: vi.fn(
            (id: string, patch: Partial<RunbookActionRunRow>) => {
                const index = actionRuns.findIndex((row) => row.id === id)
                if (index === -1) return Effect.succeed(null)
                const current = actionRuns[index]
                if (current === undefined) return Effect.succeed(null)
                const updated = { ...current, ...patch }
                actionRuns[index] = updated
                return Effect.succeed(updated)
            }
        ),
        finishRun: vi.fn((id: string, patch: Partial<RunbookRunRow>) => {
            if (terminal.has(run.status)) return Effect.succeed(null)
            run = { ...run, ...patch }
            return Effect.succeed(run)
        }),
        appendEvent: vi.fn(
            (event: { kind: string; detail: Record<string, unknown> }) => {
                events.push(event)
                return Effect.succeed({
                    id: events.length,
                    runId: run.id,
                    runbookId: run.runbookId,
                    kind: event.kind,
                    actor: null,
                    detail: event.detail,
                    createdAt: new Date(),
                })
            }
        ),
        findLatestSuccessfulDeployment: vi.fn(() =>
            Effect.succeed(input.latest === undefined ? null : input.latest)
        ),
        listRecentSuccessfulDeployments: vi.fn(() => Effect.succeed([])),
    } as unknown as RunbookRepositoryShape

    const dockerMocks = {
        listByDeployment: vi.fn(() => Effect.succeed(input.containers ?? [])),
        restart: vi.fn((id: string) =>
            input.restartFails === true
                ? Effect.fail(new Error(`engine refused ${id}`))
                : Effect.succeed(undefined)
        ),
        scale: vi.fn(() => Effect.succeed(undefined)),
        listTasks: vi.fn(() =>
            Effect.succeed([{ Status: { State: 'running' } }])
        ),
        capture: vi.fn(
            () => input.exec ?? Effect.succeed({ exitCode: 0, output: 'ok' })
        ),
    }

    const docker = {
        containers: {
            listByDeployment: dockerMocks.listByDeployment,
            restart: dockerMocks.restart,
        },
        swarmServices: {
            scale: dockerMocks.scale,
            listTasks: dockerMocks.listTasks,
        },
        exec: {
            capture: dockerMocks.capture,
        },
    } as unknown as DockerEngineShape

    const deployments = {
        triggerDeploymentAsSystem: vi.fn(() =>
            Effect.succeed({
                deploymentId: 'deployment-new',
                status: 'queued',
                message: 'queued',
            })
        ),
        rollbackDeployment: vi.fn(() =>
            Effect.succeed({ id: 'rollback-deployment' })
        ),
    } as unknown as RunbookDeploymentShape

    return {
        repository,
        docker,
        dockerMocks,
        deployments,
        state: {
            get run() {
                return run
            },
            setRun(next: RunbookRunRow) {
                run = next
            },
            actionRuns,
            approvals,
            events,
        },
    }
}

function execute(
    harnessed: ReturnType<typeof harness>,
    executor: RunbookExecutorShape = new RunbookExecutor.live()
) {
    return executor
        .executeRun('run-1')
        .pipe(
            Effect.provideService(RunbookRepository, harnessed.repository),
            Effect.provideService(DockerEngine, harnessed.docker),
            Effect.provideService(RunbookDeploymentPort, harnessed.deployments)
        ) as Effect.Effect<void>
}

const runningContainers = [
    { id: 'container-1', name: 'web-1', status: 'running' },
]
const latestDeployment = {
    id: 'deployment-1',
    environment: 'production',
    environmentId: null,
    containerName: 'web',
    metadata: { swarmIdentity: { serviceName: 'app_web' } },
}

class OkWebhookExecutor extends RunbookExecutor.live {
    protected override doFetch(): Promise<Response> {
        return Promise.resolve(new Response('ok', { status: 200 }))
    }
}

class FailingWebhookExecutor extends RunbookExecutor.live {
    protected override doFetch(): Promise<Response> {
        return Promise.resolve(new Response('no', { status: 503 }))
    }
}

describe('RunbookExecutor', () => {
    it('runs actions sequentially and records every success', async () => {
        const h = harness({
            actions: [
                actionRow('restart'),
                actionRow('webhook', {
                    id: 'action-webhook',
                    position: 1,
                    config: {
                        url: 'https://example.com/hook',
                        method: 'POST',
                        headers: { authorization: 'Bearer secret' },
                    },
                }),
            ],
            latest: latestDeployment,
            containers: runningContainers,
        })

        await Effect.runPromise(execute(h, new OkWebhookExecutor()))

        expect(h.state.run.status).toBe('succeeded')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'succeeded',
            'succeeded',
        ])
        expect(h.dockerMocks.restart).toHaveBeenCalledWith('container-1')
        const webhookOutcome = h.state.actionRuns[1]?.outcome
        expect(
            (webhookOutcome?.details as { headers: unknown }).headers
        ).toEqual({ authorization: '[redacted]' })
    })

    it('continues after a failure and aggregates to partial', async () => {
        const h = harness({
            actions: [
                actionRow('restart', { continueOnFailure: true }),
                actionRow('webhook', {
                    id: 'action-webhook',
                    position: 1,
                    config: { url: 'https://example.com/hook' },
                }),
            ],
            latest: latestDeployment,
            containers: runningContainers,
            restartFails: true,
        })

        await Effect.runPromise(execute(h, new OkWebhookExecutor()))

        expect(h.state.run.status).toBe('partial')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'failed',
            'succeeded',
        ])
        expect(h.state.run.error).toContain('engine refused')
    })

    it('stops a hard failure and records the remaining action as skipped', async () => {
        const h = harness({
            actions: [
                actionRow('restart'),
                actionRow('webhook', {
                    id: 'action-webhook',
                    position: 1,
                    config: { url: 'https://example.com/hook' },
                }),
            ],
            latest: latestDeployment,
            containers: runningContainers,
            restartFails: true,
        })

        await Effect.runPromise(execute(h, new FailingWebhookExecutor()))

        expect(h.state.run.status).toBe('failed')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'failed',
            'skipped',
        ])
        expect(h.state.actionRuns[1]?.error).toContain('previous action failed')
    })

    it('plans a dry run without restarting anything', async () => {
        const h = harness({
            actions: [
                actionRow('restart'),
                actionRow('webhook', {
                    id: 'action-webhook',
                    position: 1,
                    config: { url: 'https://example.com/hook' },
                }),
            ],
            run: runRow({ dryRun: true }),
            latest: latestDeployment,
            containers: runningContainers,
        })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('dry_run')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'dry_run',
            'dry_run',
        ])
        expect(h.dockerMocks.restart).not.toHaveBeenCalled()
        expect(h.dockerMocks.capture).not.toHaveBeenCalled()
    })

    it('records a non-swarm scale as unsupported, never as success', async () => {
        const h = harness({
            actions: [actionRow('scale', { config: { replicas: 2 } })],
            latest: { ...latestDeployment, metadata: {} },
        })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('failed')
        expect(h.state.actionRuns[0]?.status).toBe('unsupported')
        expect(h.state.actionRuns[0]?.error).toContain('swarm')
    })

    it('persists a non-2xx webhook outcome with its status code', async () => {
        const h = harness({
            actions: [
                actionRow('webhook', {
                    config: { url: 'https://example.com/hook' },
                }),
            ],
        })

        await Effect.runPromise(execute(h, new FailingWebhookExecutor()))

        expect(h.state.run.status).toBe('failed')
        expect(h.state.actionRuns[0]?.status).toBe('failed')
        expect(
            (h.state.actionRuns[0]?.outcome?.details as { statusCode: number })
                .statusCode
        ).toBe(503)
    })

    it('times a hanging command out and persists the timeout outcome', async () => {
        const h = harness({
            actions: [
                actionRow('run_command', {
                    config: { command: 'sleep 999' },
                    timeoutSeconds: 1,
                }),
            ],
            latest: latestDeployment,
            containers: runningContainers,
            exec: Effect.never,
        })

        await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(execute(h))
                yield* Effect.yieldNow
                yield* TestClock.adjust('2 seconds')
                yield* Fiber.join(fiber)
            }).pipe(Effect.provide(TestClock.layer()))
        )

        expect(h.state.run.status).toBe('failed')
        expect(h.state.actionRuns[0]?.status).toBe('failed')
        expect(h.state.actionRuns[0]?.error).toContain(
            'exceeded its 1s timeout'
        )
        expect(
            (h.state.actionRuns[0]?.outcome as { timedOut: boolean }).timedOut
        ).toBe(true)
    })

    it('parks an approval action, persists a step approval, and resumes only after the decision', async () => {
        const h = harness({
            actions: [
                actionRow('approval', {
                    id: 'action-approval',
                    config: {
                        approverUserIds: ['approver-1'],
                        ttlSeconds: 600,
                    },
                }),
                actionRow('wait', {
                    id: 'action-wait',
                    position: 1,
                    config: { seconds: 1 },
                }),
            ],
        })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('pending_approval')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual(['pending'])
        expect(h.state.approvals).toHaveLength(1)
        expect(h.state.approvals[0]).toMatchObject({
            runId: 'run-1',
            actionRunId: 'action-run-1',
            approverUserIds: ['approver-1'],
            status: 'pending',
        })
        expect(
            h.state.events.some(
                (event) => event.kind === 'runbook.approval-requested'
            )
        ).toBe(true)
        expect(
            h.state.events.some(
                (event) =>
                    event.kind === 'runbook.status-changed' &&
                    event.detail.status === 'pending_approval'
            )
        ).toBe(true)
        // No side effect happened before the approval decision.
        expect(h.state.actionRuns).toHaveLength(1)

        const approval = h.state.approvals[0]!
        h.state.approvals[0] = {
            ...approval,
            status: 'approved',
            decidedBy: 'approver-1',
            decidedAt: new Date(),
        }
        h.state.setRun({ ...h.state.run, status: 'queued' })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('succeeded')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'succeeded',
            'succeeded',
        ])
        expect(h.state.actionRuns[0]?.outcome?.summary).toContain(
            'Approved by approver-1'
        )
        expect(h.state.actionRuns[1]?.kind).toBe('wait')
    })

    it('fails an approval action with empty approvers as approval_unavailable and never auto-approves', async () => {
        const h = harness({
            actions: [
                actionRow('approval', {
                    config: { approverUserIds: [] },
                }),
            ],
        })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('failed')
        expect(h.state.actionRuns[0]?.status).toBe('failed')
        expect(h.state.actionRuns[0]?.error).toContain('approval_unavailable')
        expect(h.state.approvals).toHaveLength(0)
        expect(h.state.run.status).not.toBe('pending_approval')
    })

    it('plans approval and wait as dry_run without persisting an approval gate', async () => {
        const h = harness({
            actions: [
                actionRow('approval', {
                    config: { approverUserIds: ['approver-1'] },
                }),
                actionRow('wait', {
                    id: 'action-wait',
                    position: 1,
                    config: { seconds: 5 },
                }),
            ],
            run: runRow({ dryRun: true }),
        })

        await Effect.runPromise(execute(h))

        expect(h.state.run.status).toBe('dry_run')
        expect(h.state.actionRuns.map((row) => row.status)).toEqual([
            'dry_run',
            'dry_run',
        ])
        expect(h.state.approvals).toHaveLength(0)
    })
})
