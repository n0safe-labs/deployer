import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NodeState } from '../../node/services/node-state/node-state.service'

import { RuntimeDomainGateway } from './runtime-domain-gateway.service'
import {
    RuntimeStorageStatInvalidArgumentError,
    RuntimeStorageStatService,
} from './runtime-storage-stat.service'

const NOW = '2026-01-05T00:00:00.000Z'

const call = {
    workload: {
        workloadId: 'wl_1',
        serviceId: '11111111-1111-4111-8111-111111111111',
        deploymentId: '22222222-2222-4222-8222-222222222222',
        projectId: '33333333-3333-4333-8333-333333333333',
        environment: 'production',
        organizationId: '44444444-4444-4444-8444-444444444444',
        environmentId: '55555555-5555-4555-8555-555555555555',
        node: 'node_a',
        scopes: ['storage.read'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req_1',
    traceparent: null,
}

function world(response: unknown) {
    const requestDomainJson = vi.fn(() => Effect.succeed(response))
    const context = Context.empty().pipe(
        Context.add(RuntimeDomainGateway, { requestDomainJson } as never),
        Context.add(NodeState, {
            state: () => Effect.succeed({ config: null }),
        } as never)
    )
    return { requestDomainJson, context }
}

const service = new RuntimeStorageStatService.live()

describe('RuntimeStorageStatService', () => {
    it('queries the domain free-space route with parsed query and storage.read', async () => {
        const response = {
            serviceId: call.workload.serviceId,
            deploymentId: call.workload.deploymentId,
            environment: 'production',
            volumes: [],
            generatedAt: NOW,
        }
        const { requestDomainJson, context } = world(response)
        const result = await Effect.runPromise(
            service
                .freeSpace(call, {
                    volumeName: 'data',
                    staleAfterMs: '120000',
                    warnFreePercent: '15',
                })
                .pipe(Effect.provide(context))
        )
        expect(result).toEqual(response)
        expect(requestDomainJson).toHaveBeenCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/storage/free-space',
                scopes: ['storage.read'],
                query: {
                    staleAfterMs: 120000,
                    volumeName: 'data',
                    warnFreePercent: 15,
                },
            })
        )
    })

    it('defaults staleAfterMs and rejects out-of-range query values', async () => {
        const { requestDomainJson, context } = world({
            serviceId: call.workload.serviceId,
            deploymentId: call.workload.deploymentId,
            environment: 'production',
            volumes: [],
            generatedAt: NOW,
        })
        await Effect.runPromise(
            service.freeSpace(call, {}).pipe(Effect.provide(context))
        )
        expect(requestDomainJson).toHaveBeenCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                query: { staleAfterMs: 60000 },
            })
        )
        const error = await Effect.runPromise(
            Effect.flip(service.freeSpace(call, { staleAfterMs: 500 })).pipe(
                Effect.provide(context)
            )
        )
        expect(error).toBeInstanceOf(RuntimeStorageStatInvalidArgumentError)
        if (!(error instanceof RuntimeStorageStatInvalidArgumentError)) {
            throw new Error('expected RuntimeStorageStatInvalidArgumentError')
        }
        expect(error.reason).toBe('invalid_query')
    })
})
