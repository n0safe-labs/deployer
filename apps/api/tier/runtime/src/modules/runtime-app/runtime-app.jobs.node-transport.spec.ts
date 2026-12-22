import { describe, expect, it } from 'vitest'

import type { ClientContext, ClientLink } from '@orpc/client'

import {
    liveJobNodeAdminTransportPort,
    resolveNodeAdminSocketFromEnv,
} from './runtime-app.jobs.node-transport'

const DIGEST = 'a'.repeat(64)

const PAYLOAD = {
    kind: 'task',
    image: `registry.example/app@sha256:${DIGEST}`,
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
}

const ENV = {
    NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
        node_a: '/run/node-a.sock',
    }),
}

type Call = {
    readonly path: readonly string[]
    readonly input: unknown
}

function heartbeatResponse(nodeId = 'node_a', jobId = 'j1') {
    return {
        ok: true,
        nodeId,
        jobId,
        leaseExpiresAt: new Date(2_000_000).toISOString(),
        heartbeatAt: new Date(1_000_000).toISOString(),
        reason: null,
    }
}

function successResponse(nodeId = 'node_a', jobId = 'j1') {
    return {
        ok: true,
        nodeId,
        jobId,
        replayed: false,
        result: {
            taskId: 'task-1',
            exitCode: 0,
            outputTruncated: false,
            timedOut: false,
            durationMs: 5,
        },
    }
}

function makeLink(options: {
    readonly onExec: (input: unknown) => unknown | Promise<unknown>
    readonly onHeartbeat?: (input: unknown) => unknown
}) {
    const calls: Call[] = []
    let closes = 0
    const link = {
        call: async (path: readonly string[], input: unknown) => {
            calls.push({ path: [...path], input })
            if (path[0] === 'runtimeAdminJob' && path[1] === 'exec') {
                return await options.onExec(input)
            }
            if (path[0] === 'runtimeAdminJob' && path[1] === 'heartbeat') {
                return options.onHeartbeat?.(input) ?? heartbeatResponse()
            }
            throw new Error(`unexpected path ${path.join('.')}`)
        },
        closeAll: async () => {
            closes += 1
        },
    }
    return {
        link: link as unknown as ClientLink<ClientContext>,
        calls,
        closes: () => closes,
    }
}

const baseInput = (overrides: Record<string, unknown> = {}) => ({
    nodeId: 'node_a',
    jobId: 'j1',
    leaseOwner: 'worker-1',
    attempt: 1,
    leaseMs: 5_000,
    idempotencyKey: 'key-1',
    payload: PAYLOAD,
    ...overrides,
})

describe('runtime-app node-admin job transport', () => {
    it('resolves sockets from env and refuses missing configuration without throwing', async () => {
        expect(resolveNodeAdminSocketFromEnv('node_a', {})).toMatchObject({
            ok: false,
            code: 'job_executor_unavailable',
            dependency: 'node-admin-transport',
            retryable: false,
        })
        expect(
            resolveNodeAdminSocketFromEnv('node_a', {
                NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
                    node_a: '/run/node-a.sock',
                }),
            })
        ).toEqual({ ok: true, socketPath: '/run/node-a.sock' })

        const port = liveJobNodeAdminTransportPort({})
        await expect(port.executeNodeTask(baseInput())).resolves.toMatchObject({
            ok: false,
            code: 'job_executor_unavailable',
            dependency: 'node-admin-transport',
            retryable: false,
        })
    })

    it('calls runtimeAdminJob.exec with lease fields and validates the response', async () => {
        const fake = makeLink({
            onExec: (input) => {
                const request = input as {
                    readonly jobId: string
                    readonly nodeId: string
                }
                return successResponse(request.nodeId, request.jobId)
            },
        })
        const port = liveJobNodeAdminTransportPort(ENV, {
            link: () => fake.link,
        })
        const response = await port.executeNodeTask(
            baseInput({ idempotencyKey: undefined, attempt: 2 })
        )
        expect(response).toEqual({
            ok: true,
            result: {
                taskId: 'task-1',
                exitCode: 0,
                outputTruncated: false,
                timedOut: false,
                durationMs: 5,
            },
        })
        expect(fake.calls).toHaveLength(1)
        expect(fake.calls[0]?.path).toEqual(['runtimeAdminJob', 'exec'])
        expect(fake.calls[0]?.input).toMatchObject({
            jobId: 'j1',
            nodeId: 'node_a',
            leaseOwner: 'worker-1',
            attempt: 2,
            leaseMs: 5_000,
            idempotencyKey: 'runtime-job:j1:2',
            payload: PAYLOAD,
        })
        expect(fake.closes()).toBe(1)
    })

    it('maps node refusals through and validates malformed or mismatched responses', async () => {
        const refusal = makeLink({
            onExec: () => ({
                ok: false,
                nodeId: 'node_a',
                jobId: 'j1',
                code: 'lease_held',
                dependency: 'job-executor',
                manualPath: 'Operator → Runtime → jobs',
                message: 'lease held by worker-2',
                retryable: true,
            }),
        })
        const portRefusal = liveJobNodeAdminTransportPort(ENV, {
            link: () => refusal.link,
        })
        await expect(
            portRefusal.executeNodeTask(baseInput())
        ).resolves.toMatchObject({
            ok: false,
            code: 'lease_held',
            dependency: 'job-executor',
            manualPath: 'Operator → Runtime → jobs',
            message: 'lease held by worker-2',
            retryable: true,
        })

        for (const bad of [
            { ok: true, nodeId: 'node_a', jobId: 'j1', replayed: false },
            successResponse('node_b', 'j1'),
            successResponse('node_a', 'other-job'),
        ]) {
            const fake = makeLink({ onExec: () => bad })
            const port = liveJobNodeAdminTransportPort(ENV, {
                link: () => fake.link,
            })
            await expect(
                port.executeNodeTask(baseInput())
            ).resolves.toMatchObject({
                ok: false,
                code: 'node_agent_executor_unavailable',
                dependency: 'node-admin-transport',
                retryable: true,
            })
            expect(fake.closes()).toBe(1)
        }

        const throwing = makeLink({
            onExec: () => {
                throw new Error('admin socket refused')
            },
        })
        const portThrow = liveJobNodeAdminTransportPort(ENV, {
            link: () => throwing.link,
        })
        await expect(
            portThrow.executeNodeTask(baseInput())
        ).resolves.toMatchObject({
            ok: false,
            code: 'node_agent_executor_unavailable',
            message: expect.stringContaining('admin socket refused'),
            retryable: true,
        })
    })

    it('refuses a missing socket on disk and times out without throwing', async () => {
        const portMissing = liveJobNodeAdminTransportPort(ENV, {
            exists: () => false,
        })
        await expect(
            portMissing.executeNodeTask(baseInput())
        ).resolves.toMatchObject({
            ok: false,
            code: 'node_agent_executor_unavailable',
            dependency: 'node-admin-transport',
            manualPath: expect.stringContaining('NODE_AGENT_ADMIN_SOCKETS'),
            retryable: true,
        })

        const never = new Promise<never>(() => undefined)
        const fake = makeLink({ onExec: () => never })
        const port = liveJobNodeAdminTransportPort(ENV, {
            link: () => fake.link,
            timeoutMs: 40,
        })
        await expect(port.executeNodeTask(baseInput())).resolves.toMatchObject({
            ok: false,
            code: 'node_agent_executor_unavailable',
            retryable: true,
        })
        expect(fake.closes()).toBe(1)
    })

    it('heartbeats periodically while exec is pending and clears the timer on completion', async () => {
        let release: (() => void) | undefined
        const execGate = new Promise<void>((resolve) => {
            release = resolve
        })
        const fake = makeLink({
            onExec: async (input) => {
                await execGate
                const request = input as {
                    readonly jobId: string
                    readonly nodeId: string
                }
                return successResponse(request.nodeId, request.jobId)
            },
        })
        const port = liveJobNodeAdminTransportPort(ENV, {
            link: () => fake.link,
            heartbeatMs: 100,
            timeoutMs: 2_000,
        })
        const pending = port.executeNodeTask(baseInput())
        await new Promise((resolve) => setTimeout(resolve, 250))
        expect(
            fake.calls.filter(
                (call) =>
                    call.path[0] === 'runtimeAdminJob' &&
                    call.path[1] === 'heartbeat'
            ).length
        ).toBeGreaterThanOrEqual(1)
        release?.()
        await expect(pending).resolves.toMatchObject({ ok: true })
        const heartbeatsAtFinish = fake.calls.filter(
            (call) => call.path[1] === 'heartbeat'
        ).length
        await new Promise((resolve) => setTimeout(resolve, 180))
        expect(
            fake.calls.filter(
                (call) =>
                    call.path[0] === 'runtimeAdminJob' &&
                    call.path[1] === 'heartbeat'
            ).length
        ).toBe(heartbeatsAtFinish)
        expect(
            fake.calls.find((call) => call.path[1] === 'heartbeat')?.input
        ).toMatchObject({
            jobId: 'j1',
            leaseOwner: 'worker-1',
            attempt: 1,
            leaseMs: 5_000,
        })
        expect(fake.closes()).toBe(1)
    })

    it('refuses invalid payloads before calling the link', async () => {
        const fake = makeLink({ onExec: () => successResponse() })
        const port = liveJobNodeAdminTransportPort(ENV, {
            link: () => fake.link,
        })
        await expect(
            port.executeNodeTask(baseInput({ payload: {} }))
        ).resolves.toMatchObject({
            ok: false,
            code: 'invalid_job_payload',
            dependency: 'job-executor',
            retryable: false,
        })
        expect(fake.calls).toEqual([])
    })
})
