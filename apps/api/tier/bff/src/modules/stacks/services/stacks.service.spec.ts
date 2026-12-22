import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { StacksClientsPort } from '../stacks.clients.port'

import { StacksService } from './stacks.service'

const STACK_ID = '22222222-2222-4222-8222-222222222222'

function makeService(runtime: Record<string, unknown>) {
    const effectFor = vi.fn(() => runtime)
    const service = provideTo(new StacksService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(StacksClientsPort, { effectFor } as never)
        )
    )
    return { service, effectFor }
}

describe('BFF stacks service forwarding', () => {
    it('forwards list queries and exact inputs to the runtime contract', async () => {
        const page = { items: [], total: 0, limit: 25, offset: 5 }
        const runtime = {
            list: vi.fn(() => Effect.succeed(page)),
        }
        const { service, effectFor } = makeService(runtime)
        const input = {
            query: {
                projectId: '11111111-1111-4111-8111-111111111111',
                environment: 'production',
                status: 'running' as const,
                limit: 25,
                offset: 5,
            },
        }
        await expect(Effect.runPromise(service.list(input))).resolves.toBe(page)
        expect(runtime.list).toHaveBeenCalledWith(input)
        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
    })

    it('passes Idempotency-Key input headers and body through unchanged', async () => {
        const result = {
            stack: { id: STACK_ID },
            operation: { id: 'op-1' },
        }
        const runtime = {
            up: vi.fn(() => Effect.succeed(result)),
            update: vi.fn(() => Effect.succeed(result)),
        }
        const { service } = makeService(runtime)
        const upInput = {
            headers: { 'idempotency-key': 'retry-1' },
            params: { stackId: STACK_ID },
            body: { expectedRowVersion: 3 },
        }
        await expect(Effect.runPromise(service.up(upInput))).resolves.toBe(
            result
        )
        expect(runtime.up).toHaveBeenCalledWith(upInput)

        const updateInput = {
            headers: { 'idempotency-key': 'retry-2' },
            params: { stackId: STACK_ID },
            body: {
                expectedRowVersion: 4,
                composeContent: 'services: {}',
            },
        }
        await expect(
            Effect.runPromise(service.update(updateInput))
        ).resolves.toBe(result)
        expect(runtime.update).toHaveBeenCalledWith(updateInput)
    })

    it('propagates typed runtime errors untouched without re-implementing rules', async () => {
        const refusal = Object.assign(
            new Error('compose runtime unavailable'),
            {
                code: 'COMPOSE_RUNTIME_UNAVAILABLE',
                status: 424,
                data: {
                    code: 'compose_runtime_unavailable',
                    dependency: 'docker engine',
                    manualPath: 'run compose manually',
                    message: 'compose runtime unavailable',
                },
            }
        )
        const runtime = {
            create: vi.fn(() => Effect.fail(refusal)),
            down: vi.fn(() => Effect.fail(refusal)),
        }
        const { service } = makeService(runtime)
        await expect(
            Effect.runPromise(
                service.create({
                    body: {
                        projectId: '11111111-1111-4111-8111-111111111111',
                        environment: 'production',
                        name: 'shop',
                        composePath: 'compose.yaml',
                        composeContent: 'services: {}',
                        profiles: [],
                        envRefs: [],
                    },
                })
            )
        ).rejects.toBe(refusal)
        await expect(
            Effect.runPromise(
                service.down({
                    params: { stackId: STACK_ID },
                    body: {},
                })
            )
        ).rejects.toBe(refusal)
    })

    it('forwards status, logs and operations reads without reshaping', async () => {
        const status = { stack: {}, services: [], generatedAt: 'now' }
        const logs = {
            stackId: STACK_ID,
            operationId: null,
            lines: [],
            truncated: false,
            generatedAt: 'now',
        }
        const operations = { items: [], limit: 20 }
        const runtime = {
            status: vi.fn(() => Effect.succeed(status)),
            logs: vi.fn(() => Effect.succeed(logs)),
            operations: vi.fn(() => Effect.succeed(operations)),
        }
        const { service } = makeService(runtime)
        const logsInput = {
            params: { stackId: STACK_ID },
            query: { tail: 50 },
        }
        await expect(
            Effect.runPromise(service.status({ params: { stackId: STACK_ID } }))
        ).resolves.toBe(status)
        await expect(Effect.runPromise(service.logs(logsInput))).resolves.toBe(
            logs
        )
        await expect(
            Effect.runPromise(
                service.operations({
                    params: { stackId: STACK_ID },
                    query: { limit: 20 },
                })
            )
        ).resolves.toBe(operations)
        expect(runtime.logs).toHaveBeenCalledWith(logsInput)
    })
})
