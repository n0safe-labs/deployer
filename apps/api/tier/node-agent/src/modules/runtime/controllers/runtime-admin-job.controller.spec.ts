import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { SERVICE_DOOR_PROCEDURES } from '../../../transport/service-door'
import { RuntimeAdminJobService } from '../services/runtime-admin-job.service'

import { RuntimeAdminJobController } from './runtime-admin-job.controller'

import type { RuntimeAdminJobServiceShape } from '../services/runtime-admin-job.service'

const EXEC_INPUT = {
    jobId: 'job-1',
    nodeId: 'node-a',
    leaseOwner: 'worker-1',
    attempt: 1,
    leaseMs: 5_000,
    idempotencyKey: 'key-1',
    payload: {
        kind: 'task' as const,
        image: `registry.example/app@sha256:${'a'.repeat(64)}`,
        command: ['echo', 'ok'],
        timeoutMs: 1_000,
        maxOutputBytes: 65_536,
        ownershipLabels: { 'deployer.managed': 'true' },
        hardening: {
            runAsUid: 1000,
            runAsGid: 1000,
            pidsLimit: 128,
            memoryBytes: 268_435_456,
            nanoCpus: 500_000_000,
        },
    },
}

const HEARTBEAT_INPUT = {
    jobId: 'job-1',
    leaseOwner: 'worker-1',
    attempt: 1,
    leaseMs: 5_000,
}

function world() {
    const execute = vi.fn(() =>
        Effect.succeed({
            ok: true as const,
            nodeId: 'node-a',
            jobId: 'job-1',
            replayed: false,
            result: {
                taskId: 'task-1',
                exitCode: 0,
                outputTruncated: false,
                timedOut: false,
                durationMs: 5,
            },
        })
    )
    const heartbeat = vi.fn(() =>
        Effect.succeed({
            ok: true,
            nodeId: 'node-a',
            jobId: 'job-1',
            leaseExpiresAt: new Date(1_005_000).toISOString(),
            heartbeatAt: new Date(1_000_000).toISOString(),
            reason: null,
        })
    )
    const service = {
        exec: execute,
        heartbeat,
    } as unknown as RuntimeAdminJobServiceShape
    const context = (
        options: { readonly nodeDoor?: boolean; readonly door?: string } = {}
    ) => ({
        ...effectContext(
            Context.empty().pipe(
                Context.add(RuntimeAdminJobService, service as never)
            )
        ),
        nodeDoor: options.nodeDoor ?? true,
        door: options.door ?? 'admin',
    })
    return { execute, heartbeat, context }
}

describe('RuntimeAdminJobController', () => {
    it('declares admin-door procedures and stays outside the service-door allowlist', () => {
        expect(RuntimeAdminJobController.procedures).toMatchObject({
            exec: {
                door: 'node',
                group: 'runtimeAdminJob',
                key: 'exec',
            },
            heartbeat: {
                door: 'node',
                group: 'runtimeAdminJob',
                key: 'heartbeat',
            },
        })
        for (const id of [
            'runtimeAdminJob.exec',
            'runtimeAdminJob.heartbeat',
        ]) {
            expect(SERVICE_DOOR_PROCEDURES).not.toContain(id)
        }
    })

    it('serves exec and heartbeat on the admin door', async () => {
        const { execute, heartbeat, context } = world()
        const controller = new RuntimeAdminJobController()
        await expect(
            callProcedure(controller.exec(), EXEC_INPUT, context())
        ).resolves.toMatchObject({
            ok: true,
            nodeId: 'node-a',
            jobId: 'job-1',
        })
        await expect(
            callProcedure(controller.heartbeat(), HEARTBEAT_INPUT, context())
        ).resolves.toMatchObject({ ok: true, nodeId: 'node-a' })
        expect(execute).toHaveBeenCalledWith(EXEC_INPUT)
        expect(heartbeat).toHaveBeenCalledWith(HEARTBEAT_INPUT)
    })

    it('refuses callers that did not arrive on the admin door', async () => {
        const { execute, heartbeat, context } = world()
        const controller = new RuntimeAdminJobController()
        await expect(
            callProcedure(
                controller.exec(),
                EXEC_INPUT,
                context({ nodeDoor: false })
            )
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.exec(),
                EXEC_INPUT,
                context({ nodeDoor: true, door: 'service' })
            )
        ).rejects.toBeDefined()
        await expect(
            callProcedure(
                controller.heartbeat(),
                HEARTBEAT_INPUT,
                context({ nodeDoor: true, door: 'service' })
            )
        ).rejects.toBeDefined()
        expect(execute).not.toHaveBeenCalled()
        expect(heartbeat).not.toHaveBeenCalled()
    })
})
