import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    Runbook,
    RunbookAction,
    RunbookCreateBody,
    RunbookRun,
    RunbookRunDetail,
    RunbookUpdateBody,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from '../../platform-audit/services/platform-audit.service'
import { RunbooksClientsPort } from '../runbooks.clients.port'

import { RunbooksService, type RunbookAuditActor } from './runbooks.service'

const RUNBOOK_ID = '11111111-1111-4111-8111-111111111111'
const RUN_ID = '22222222-2222-4222-8222-222222222222'
const ACTION_ID = '33333333-3333-4333-8333-333333333333'
const PROJECT_ID = '44444444-4444-4444-8444-444444444444'
const SERVICE_ID = '55555555-5555-4555-8555-555555555555'
const NOW = '2026-01-01T00:00:00.000Z'
const ACTOR: RunbookAuditActor = { userId: 'user-1', label: 'Ada Lovelace' }

function action(overrides: Partial<RunbookAction> = {}): RunbookAction {
    return {
        id: ACTION_ID,
        position: 0,
        kind: 'webhook',
        config: {
            url: 'https://hooks.example.test/run',
            headers: { authorization: '[redacted]' },
        },
        continueOnFailure: false,
        retries: 0,
        timeoutSeconds: null,
        createdAt: NOW,
        ...overrides,
    }
}

function runbook(overrides: Partial<Runbook> = {}): Runbook {
    return {
        id: RUNBOOK_ID,
        organizationId: 'org-1',
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        name: 'Recover API',
        description: 'Restart and notify',
        enabled: true,
        triggerKind: 'manual',
        triggerConfig: {},
        approvalRequired: false,
        approverUserIds: [],
        dryRunDefault: false,
        retryLimit: 1,
        timeoutSeconds: 300,
        rowVersion: 4,
        createdBy: 'user-1',
        actions: [action()],
        warning: null,
        nextRunAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function run(overrides: Partial<RunbookRun> = {}): RunbookRun {
    return {
        id: RUN_ID,
        runbookId: RUNBOOK_ID,
        organizationId: 'org-1',
        status: 'succeeded',
        trigger: 'manual',
        dryRun: false,
        actor: { userId: 'user-1' },
        approvalId: null,
        startedAt: NOW,
        finishedAt: NOW,
        error: null,
        summary: { total: 1, succeeded: 1, failed: 0 },
        createdAt: NOW,
        ...overrides,
    }
}

function runDetail(
    overrides: Partial<RunbookRunDetail> = {}
): RunbookRunDetail {
    return {
        run: run(),
        actions: [
            {
                id: ACTION_ID,
                runId: RUN_ID,
                actionId: ACTION_ID,
                position: 0,
                kind: 'webhook',
                status: 'succeeded',
                attempts: 1,
                outcome: {
                    summary: 'Webhook answered HTTP 200',
                    details: { statusCode: 200 },
                    timedOut: false,
                },
                error: null,
                startedAt: NOW,
                finishedAt: NOW,
                createdAt: NOW,
            },
        ],
        approval: null,
        events: [],
        ...overrides,
    }
}

function harness() {
    const recorded: PlatformAuditEventInput[] = []
    const audit = {
        recordQuietly: vi.fn((input: PlatformAuditEventInput) => {
            recorded.push(input)
            return Effect.void
        }),
    }
    const client = {
        list: vi.fn(() => Effect.succeed({ data: [runbook()] })),
        get: vi.fn(() => Effect.succeed(runbook())),
        create: vi.fn(() => Effect.succeed(runbook())),
        update: vi.fn(() => Effect.succeed(runbook({ rowVersion: 5 }))),
        delete: vi.fn(() => Effect.succeed({ deleted: true as const })),
        listActions: vi.fn(() => Effect.succeed({ data: [action()] })),
        replaceActions: vi.fn(() => Effect.succeed({ data: [action()] })),
        trigger: vi.fn(() => Effect.succeed(run())),
        approve: vi.fn(() => Effect.succeed(run({ status: 'queued' }))),
        reject: vi.fn(() => Effect.succeed(run({ status: 'cancelled' }))),
        listRuns: vi.fn(() => Effect.succeed({ data: [run()] })),
        getRun: vi.fn(() => Effect.succeed(runDetail())),
        cancel: vi.fn(() => Effect.succeed(run({ status: 'cancelled' }))),
    }
    const effectFor = vi.fn((_service: string, _contract: unknown) => client)
    const service = new RunbooksService.live()
    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | RunbooksClientsPort
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(RunbooksClientsPort, {
                    effectFor,
                } as never),
                Effect.provideService(PlatformAuditService, audit as never),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
    return { service, client, effectFor, audit, recorded, provide }
}

describe('runbooks service forwarding', () => {
    it('forwards list filters and limit to the runtime', async () => {
        const { service, client, effectFor, provide } = harness()
        const result = await provide(
            service.list({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                triggerKind: 'schedule',
                limit: 25,
            })
        )

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(client.list).toHaveBeenCalledWith({
            query: {
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                triggerKind: 'schedule',
                limit: 25,
            },
        })
        expect(result.data).toHaveLength(1)
    })

    it('forwards get, listActions, listRuns and getRun reads', async () => {
        const { service, client, provide } = harness()

        await provide(service.get(RUNBOOK_ID))
        await provide(service.listActions(RUNBOOK_ID))
        await provide(service.listRuns(RUNBOOK_ID, 10))
        const detail = await provide(service.getRun(RUNBOOK_ID, RUN_ID))

        expect(client.get).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
        })
        expect(client.listActions).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
        })
        expect(client.listRuns).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
            query: { limit: 10 },
        })
        expect(client.getRun).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID, runId: RUN_ID },
        })
        expect(detail.run.id).toBe(RUN_ID)
    })

    it('forwards create, update and delete and audits each with the row ids', async () => {
        const { service, client, recorded, provide } = harness()
        const createBody: RunbookCreateBody = {
            name: 'Recover API',
            description: 'Restart and notify',
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
            enabled: true,
            triggerKind: 'manual',
            triggerConfig: {},
            approvalRequired: false,
            approverUserIds: [],
            dryRunDefault: false,
            retryLimit: 1,
            timeoutSeconds: 300,
            actions: [],
        }
        const updateBody: RunbookUpdateBody = {
            name: 'Recover API v2',
            expectedRowVersion: 4,
        }

        await provide(service.create(ACTOR, createBody))
        await provide(service.update(ACTOR, RUNBOOK_ID, updateBody))
        await provide(service.remove(ACTOR, RUNBOOK_ID))

        expect(client.create).toHaveBeenCalledWith({ body: createBody })
        expect(client.update).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
            body: updateBody,
        })
        expect(client.delete).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
        })
        expect(recorded.map((event) => event.action)).toEqual([
            'runbook.created',
            'runbook.updated',
            'runbook.deleted',
        ])
        for (const event of recorded) {
            expect(event.resourceType).toBe('runbook')
            expect(event.resourceId).toBe(RUNBOOK_ID)
            expect(event.projectId).toBe(PROJECT_ID)
            expect(event.serviceId).toBe(SERVICE_ID)
            expect(event.actorUserId).toBe('user-1')
            expect(event.actorLabel).toBe('Ada Lovelace')
        }
    })

    it('forwards replaceActions, trigger, approve, reject and cancel', async () => {
        const { service, client, recorded, provide } = harness()
        const actions = [
            {
                kind: 'webhook' as const,
                config: {
                    url: 'https://hooks.example.test/run',
                    headers: { authorization: 'Bearer super-secret' },
                    body: 'payload-secret',
                },
                continueOnFailure: false,
                retries: 0,
                timeoutSeconds: null,
            },
        ]

        await provide(service.replaceActions(ACTOR, RUNBOOK_ID, { actions }))
        client.trigger.mockReturnValueOnce(
            Effect.succeed(run({ dryRun: true })) as never
        )
        await provide(service.trigger(ACTOR, RUNBOOK_ID, { dryRun: true }))
        await provide(
            service.approve(ACTOR, RUNBOOK_ID, RUN_ID, {
                comment: 'looks safe to me',
            })
        )
        await provide(
            service.reject(ACTOR, RUNBOOK_ID, RUN_ID, {
                comment: 'not now',
            })
        )
        await provide(service.cancel(ACTOR, RUNBOOK_ID, RUN_ID))

        expect(client.replaceActions).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
            body: { actions },
        })
        expect(client.trigger).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID },
            body: { dryRun: true },
        })
        expect(client.approve).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID, runId: RUN_ID },
            body: { comment: 'looks safe to me' },
        })
        expect(client.reject).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID, runId: RUN_ID },
            body: { comment: 'not now' },
        })
        expect(client.cancel).toHaveBeenCalledWith({
            params: { id: RUNBOOK_ID, runId: RUN_ID },
            body: {},
        })
        expect(recorded.map((event) => event.action)).toEqual([
            'runbook.actions-replaced',
            'runbook.triggered',
            'runbook.approved',
            'runbook.rejected',
            'runbook.cancelled',
        ])
        expect(recorded[0]?.metadata).toMatchObject({
            method: 'PUT',
            path: `/runbooks/${RUNBOOK_ID}/actions`,
        })
        expect(recorded[1]?.summary).toContain('dryRun=true')
        expect(recorded[2]?.metadata).toMatchObject({
            method: 'POST',
            path: `/runbooks/${RUNBOOK_ID}/runs/${RUN_ID}/approve`,
        })
        const serialized = JSON.stringify(recorded)
        expect(serialized).not.toContain('super-secret')
        expect(serialized).not.toContain('payload-secret')
        expect(serialized).not.toContain('hooks.example.test')
        expect(serialized).not.toContain('looks safe to me')
        expect(serialized).not.toContain('not now')
    })

    it('never writes action configs, commands or webhook bodies into audit events', async () => {
        const { service, recorded, provide } = harness()
        const createBody: RunbookCreateBody = {
            name: 'Secret book',
            description: '',
            enabled: true,
            triggerKind: 'manual',
            triggerConfig: {},
            approvalRequired: false,
            approverUserIds: [],
            dryRunDefault: false,
            retryLimit: 0,
            timeoutSeconds: 300,
            actions: [
                {
                    kind: 'run_command',
                    config: {
                        command: 'psql --password hunter2',
                        containerId: 'c-1',
                    },
                    continueOnFailure: false,
                    retries: 0,
                },
            ],
        }

        await provide(service.create(ACTOR, createBody))

        expect(recorded).toHaveLength(1)
        const serialized = JSON.stringify(recorded[0])
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('psql')
        expect(serialized).not.toContain('run_command')
        expect(serialized).not.toContain('actions')
        expect(serialized).not.toContain('config')
        expect(recorded[0]?.summary).toBe("Created runbook 'Recover API'")
    })

    it('propagates runtime failures without writing a success audit row', async () => {
        const { service, client, recorded, provide } = harness()
        const conflict = Object.assign(new Error('stale row version'), {
            _tag: 'RuntimeConflict',
        })
        client.update.mockReturnValueOnce(Effect.fail(conflict) as never)

        await expect(
            provide(
                service.update(ACTOR, RUNBOOK_ID, {
                    name: 'Stale',
                    expectedRowVersion: 1,
                })
            )
        ).rejects.toBe(conflict)
        expect(recorded).toHaveLength(0)
    })
})
