import '@orpc/effect/extensions/effect'

import { getEventMeta } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type { RuntimeLogLine } from '@deployer/runtime-app-contracts'

import { DockerEngineError } from '../../../network/doors/docker-engine/docker-engine'
import { RuntimeLogCursorInvalid } from '../services/runtime-log-cursor'
import {
    RuntimeUsageQuotaPolicyUnavailableError,
    RuntimeUsageService,
} from '../services/runtime-usage.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeController } from './runtime.controller'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['identity', 'discovery', 'logs.read'],
    expiresAt: 4_102_444_800_000,
}

const LINE: RuntimeLogLine = {
    id: '2026-01-01T00:00:00.000Z|c1|0',
    containerId: 'c1',
    containerName: 'api-1',
    at: '2026-01-01T00:00:00.000Z',
    stream: 'stdout',
    level: 'info',
    text: 'hello',
}

async function* linesOf(
    ...lines: readonly RuntimeLogLine[]
): AsyncGenerator<RuntimeLogLine> {
    await Promise.resolve()
    for (const line of lines) yield line
}

function fakeRuntime(
    overrides: Partial<RuntimeServiceShape> = {}
): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity', 'discovery', 'config', 'flags', 'logs'],
            }),
        whoami: (workload) =>
            Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: 1,
            }),
        resolve: () => Effect.succeed({} as never),
        list: () => Effect.succeed({ services: [] }),
        wait: (name) =>
            Effect.succeed({
                name,
                endpoint: 'http://api-1',
                healthy: true,
                replicas: 1,
                deploymentId: null,
            }),
        logs: () => Effect.succeed({ lines: [], truncated: false }),
        stream: () => Effect.succeed(linesOf(LINE)),
        ...overrides,
    }
}

function contextFor(
    runtime: RuntimeServiceShape,
    options: {
        readonly scopes?: readonly string[]
        readonly headers?: Record<string, string | string[]>
    } = {}
) {
    return {
        'effect/context': Context.make(RuntimeService, runtime),
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

async function collect(
    iterable: AsyncIterable<RuntimeLogLine>
): Promise<RuntimeLogLine[]> {
    const lines: RuntimeLogLine[] = []
    for await (const line of iterable) lines.push(line)
    return lines
}

describe('RuntimeController', () => {
    it('resumes logs.stream from Last-Event-ID, with query after winning, and attaches event meta ids', async () => {
        const received: unknown[] = []
        const runtime = fakeRuntime({
            stream: (_deploymentId, input) => {
                received.push(input)
                return Effect.succeed(linesOf(LINE))
            },
        })
        const controller = new RuntimeController()

        const output = await callProcedure<AsyncIterable<RuntimeLogLine>>(
            controller.stream(),
            { query: { tail: 5, follow: false } },
            contextFor(runtime, {
                headers: { 'last-event-id': 'from-header' },
            })
        )
        const lines = await collect(output)
        expect(received[0]).toMatchObject({
            tail: 5,
            follow: false,
            after: 'from-header',
        })
        expect(lines).toHaveLength(1)
        expect(getEventMeta(lines[0])?.id).toBe(LINE.id)

        await callProcedure<AsyncIterable<RuntimeLogLine>>(
            controller.stream(),
            { query: { after: 'from-query', tail: 5, follow: false } },
            contextFor(runtime, {
                headers: { 'last-event-id': 'from-header' },
            })
        )
        expect(received[1]).toMatchObject({ after: 'from-query' })
    })

    it('maps a malformed cursor to INVALID_ARGUMENT before streaming', async () => {
        const runtime = fakeRuntime({
            stream: () => Effect.fail(new RuntimeLogCursorInvalid()),
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.stream(),
                { query: { after: 'bogus', tail: 5, follow: false } },
                contextFor(runtime)
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400 },
        })
    })

    it('maps Docker stream failures to UNAVAILABLE 503', async () => {
        const runtime = fakeRuntime({
            stream: () =>
                Effect.fail(
                    new DockerEngineError({
                        status: 0,
                        message: 'docker socket missing',
                    })
                ),
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.stream(),
                { query: { tail: 5, follow: false } },
                contextFor(runtime)
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, details: { engineStatus: 0 } },
        })
    })

    it('keeps meta.info callable when no features are advertised', async () => {
        const runtime = fakeRuntime({
            info: () =>
                Effect.succeed({
                    protocolVersion: 1,
                    minProtocolVersion: 1,
                    maxProtocolVersion: 1,
                    features: [],
                }),
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(controller.info(), {}, contextFor(runtime))
        ).resolves.toMatchObject({ features: [] })
    })

    it('fails with FAILED_PRECONDITION 412 when the required feature is not advertised', async () => {
        const runtime = fakeRuntime({
            info: () =>
                Effect.succeed({
                    protocolVersion: 1,
                    minProtocolVersion: 1,
                    maxProtocolVersion: 1,
                    features: ['identity'],
                }),
            stream: vi.fn(() => Effect.succeed(linesOf(LINE))),
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.stream(),
                { query: { tail: 5, follow: false } },
                contextFor(runtime)
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                details: {
                    feature: 'logs',
                    supportedFeatures: ['identity'],
                },
            },
        })
        expect(runtime.stream).not.toHaveBeenCalled()
    })

    it('gates storage routes on the storage feature and keeps scope checks first', async () => {
        const runtime = fakeRuntime({
            info: () =>
                Effect.succeed({
                    protocolVersion: 1,
                    minProtocolVersion: 1,
                    maxProtocolVersion: 1,
                    features: ['identity'],
                }),
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.storageVolumes(),
                {},
                contextFor(runtime, { scopes: ['identity', 'storage.read'] })
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'storage' } },
        })

        await expect(
            callProcedure(
                controller.storageVolumes(),
                {},
                contextFor(runtime, { scopes: ['identity'] })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'preview' },
                contextFor(runtime, { scopes: ['identity'] })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('keeps scope checks as defence in depth before the feature gate', async () => {
        const runtime = fakeRuntime()
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.stream(),
                { query: { tail: 5, follow: false } },
                contextFor(runtime, { scopes: ['identity'] })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('passes workload and request context to whoami', async () => {
        let received: unknown
        const runtime = fakeRuntime({
            whoami: (workload, input) => {
                received = { workload, input }
                return Effect.succeed({
                    workloadId: workload.workloadId,
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    projectId: workload.projectId,
                    environment: workload.environment,
                    node: workload.node,
                    scopes: [...workload.scopes],
                    protocolVersion: 1,
                })
            },
        })
        const controller = new RuntimeController()

        await expect(
            callProcedure(controller.whoami(), {}, contextFor(runtime))
        ).resolves.toMatchObject({
            workloadId: PRINCIPAL.workloadId,
            protocolVersion: 1,
        })
        expect(received).toMatchObject({
            workload: { workloadId: PRINCIPAL.workloadId },
            input: {
                call: {
                    workload: { workloadId: PRINCIPAL.workloadId },
                    requestId: 'req-1',
                },
                policy: {
                    workload: { workloadId: PRINCIPAL.workloadId },
                    method: 'GET',
                    pathname: '/api/v1/meta/whoami',
                    procedure: '/v1/meta/whoami',
                    mutation: false,
                    requestId: 'req-1',
                },
            },
        })
    })

    it('maps quota policy failures to 503 UNAVAILABLE quota_policy_unavailable', async () => {
        const runtime = fakeRuntime({
            info: () =>
                Effect.succeed({
                    protocolVersion: 1,
                    minProtocolVersion: 1,
                    maxProtocolVersion: 1,
                    features: ['identity', 'usage'],
                }),
        })
        const baseContext = contextFor(runtime, {
            scopes: [...PRINCIPAL.scopes, 'usage.read'],
        })
        const context = {
            ...baseContext,
            'effect/context': Context.make(RuntimeService, runtime).pipe(
                Context.add(RuntimeUsageService, {
                    get: () =>
                        Effect.fail(
                            new RuntimeUsageQuotaPolicyUnavailableError()
                        ),
                } as never)
            ),
        }
        const controller = new RuntimeController()

        await expect(
            callProcedure(
                controller.usageGet(),
                { query: { range: '24h' } },
                context
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'quota_policy_unavailable',
            },
        })
    })
})
