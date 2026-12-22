import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    BffScheduleExecutorState,
    ScheduleExecutorMutationResult,
} from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'

import { ScheduleExecutorsClientsPort } from '../schedule-executors.clients.port'

import { ScheduleExecutorsService } from './schedule-executors.service'

const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'

const mapping = {
    id: '11111111-1111-4111-8111-111111111111',
    scheduleId: SCHEDULE_ID,
    organizationId: 'org-1',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: SERVICE_ID,
    provider: 'nomad' as const,
    clusterId: '',
    namespace: 'batch',
    externalUid: null,
    externalName: 'nightly',
    jobName: 'nightly',
    datacenter: 'dc1',
    status: 'failed' as const,
    specHash: 'a'.repeat(64),
    lastSyncedAt: null,
    lastError: 'deployment failed',
    refusalCode: 'external_resource_failed',
    dependency: null,
    idempotencyKey: 'key-1',
    rowVersion: 3,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const state: BffScheduleExecutorState = {
    scheduleId: SCHEDULE_ID,
    mappings: [mapping],
    operations: [],
    generatedAt: '2026-12-16T01:00:00.000Z',
}

const operation = {
    id: '55555555-5555-4555-8555-555555555555',
    scheduleId: SCHEDULE_ID,
    organizationId: 'org-1',
    projectId: mapping.projectId,
    serviceId: SERVICE_ID,
    provider: 'nomad' as const,
    operation: 'trigger' as const,
    idempotencyKey: 'trigger-1',
    requestHash: 'b'.repeat(64),
    status: 'succeeded' as const,
    externalUid: null,
    externalName: 'nightly-t-12345678',
    error: null,
    refusalCode: null,
    dependency: null,
    manualPath: null,
    detail: { created: true },
    actorId: 'owner-1',
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:01.000Z',
}

const mutation: ScheduleExecutorMutationResult = {
    mapping,
    operation,
}

function world(overrides: Record<string, unknown> = {}) {
    const client = {
        status: vi.fn(() => Effect.succeed(state)),
        operations: vi.fn(() =>
            Effect.succeed({ scheduleId: SCHEDULE_ID, data: [operation] })
        ),
        configure: vi.fn(() => Effect.succeed(mutation)),
        update: vi.fn(() => Effect.succeed(mutation)),
        suspend: vi.fn(() => Effect.succeed(mutation)),
        resume: vi.fn(() => Effect.succeed(mutation)),
        trigger: vi.fn(() => Effect.succeed(mutation)),
        sync: vi.fn(() => Effect.succeed(mutation)),
        delete: vi.fn(() => Effect.succeed(mutation)),
        ...overrides,
    }
    const effectFor = vi.fn(() => client)
    const port = { effectFor }
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ScheduleExecutorsClientsPort,
                    port as never
                )
            ) as Effect.Effect<A, E>
        )
    return {
        client,
        effectFor,
        run,
        service: new ScheduleExecutorsService.live(),
    }
}

describe('bff ScheduleExecutorsService forwarding', () => {
    it('calls runtime contract through effectFor and preserves credentials path + honest status', async () => {
        const w = world()
        const answer = await w.run(
            w.service.status(SERVICE_ID, SCHEDULE_ID, {
                provider: 'nomad',
                limit: 20,
            })
        )
        expect(w.effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(w.client.status).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            query: { provider: 'nomad', limit: 20 },
        })
        expect(answer.mappings[0]).toMatchObject({
            status: 'failed',
            lastError: 'deployment failed',
            refusalCode: 'external_resource_failed',
        })
    })

    it('forwards exact configure/update/suspend/resume/trigger/sync/delete payloads', async () => {
        const w = world()
        const configureBody = {
            provider: 'nomad' as const,
            namespace: 'batch',
            datacenter: 'dc1',
            jobName: 'nightly',
            idempotencyKey: 'create-1',
        }
        await w.run(w.service.configure(SERVICE_ID, SCHEDULE_ID, configureBody))
        expect(w.client.configure).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: configureBody,
        })

        const updateBody = {
            provider: 'nomad' as const,
            namespace: 'batch',
            datacenter: 'dc1',
            jobName: 'nightly',
            expectedRowVersion: 2,
            idempotencyKey: 'update-1',
        }
        await w.run(w.service.update(SERVICE_ID, SCHEDULE_ID, updateBody))
        expect(w.client.update).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: updateBody,
        })

        const action = {
            provider: 'nomad' as const,
            expectedRowVersion: 3,
            idempotencyKey: 'act-1',
        }
        await w.run(w.service.suspend(SERVICE_ID, SCHEDULE_ID, action))
        await w.run(w.service.resume(SERVICE_ID, SCHEDULE_ID, action))
        await w.run(w.service.trigger(SERVICE_ID, SCHEDULE_ID, action))
        await w.run(w.service.sync(SERVICE_ID, SCHEDULE_ID, action))
        expect(w.client.suspend).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: action,
        })
        expect(w.client.resume).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: action,
        })
        expect(w.client.trigger).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: action,
        })
        expect(w.client.sync).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            body: action,
        })

        const query = {
            provider: 'nomad' as const,
            expectedRowVersion: 3,
            idempotencyKey: 'delete-1',
        }
        await w.run(w.service.delete(SERVICE_ID, SCHEDULE_ID, query))
        expect(w.client.delete).toHaveBeenCalledWith({
            params: { scheduleId: SCHEDULE_ID },
            query,
        })
    })

    it('propagates typed runtime refusals unchanged instead of faking success', async () => {
        const refusal = {
            _tag: 'ScheduleExecutorDependencyMissing',
            code: 'dependency_missing',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN.',
            reason: 'NOMAD_TOKEN is missing',
        }
        const w = world({
            configure: vi.fn(() => Effect.fail(refusal)),
        })
        const error = await w
            .run(
                w.service.configure(SERVICE_ID, SCHEDULE_ID, {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc1',
                    idempotencyKey: 'create-1',
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toBe(refusal)
    })
})
