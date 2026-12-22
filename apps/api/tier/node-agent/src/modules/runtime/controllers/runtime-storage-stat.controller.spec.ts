import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeDomainGateway } from '../services/runtime-domain-gateway.service'
import { RuntimeStorageStatService } from '../services/runtime-storage-stat.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeStorageStatController } from './runtime-storage-stat.controller'

const NOW = '2026-01-05T00:00:00.000Z'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const freeSpaceResponse = {
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    environment: 'production',
    volumes: [
        {
            volumeName: 'data',
            mountPath: '/workspace/data',
            provider: 'volume' as const,
            status: 'ok' as const,
            totalBytes: 4096,
            freeBytes: 2048,
            usedBytes: 2048,
            inodesTotal: 10,
            inodesFree: 10,
            collectedAt: NOW,
            staleAfterMs: 60000,
            reason: null,
            dependency: null,
            manualPath: null,
            warnings: [],
        },
    ],
    generatedAt: NOW,
}

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: freeSpaceResponse.serviceId,
    deploymentId: freeSpaceResponse.deploymentId,
    projectId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environmentId: '55555555-5555-4555-8555-555555555555',
    node: 'node-a',
    scopes: ['storage.read'],
    expiresAt: 4_102_444_800_000,
}

function fakeRuntime(
    features: readonly string[] = ['storage']
): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

function contextFor(
    options: {
        readonly scopes?: readonly string[]
        readonly features?: readonly string[]
    } = {}
) {
    const gateway = {
        requestDomainJson: vi.fn(() => Effect.succeed(freeSpaceResponse)),
    }
    const context = Context.empty().pipe(
        Context.add(RuntimeService, fakeRuntime(options.features)),
        Context.add(RuntimeDomainGateway, gateway as never),
        Context.add(
            RuntimeStorageStatService,
            new RuntimeStorageStatService.live()
        ),
        Context.add(NodeState, {
            state: () => Effect.succeed({ config: null }),
        } as never)
    )
    return {
        gateway,
        value: {
            'effect/context': context,
            workload: {
                ...PRINCIPAL,
                scopes: options.scopes ?? PRINCIPAL.scopes,
            },
            request: { headers: {} },
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        },
    }
}

const controller = new RuntimeStorageStatController()

describe('RuntimeStorageStatController', () => {
    it('serves storage.freeSpace with storage.read through the domain gateway', async () => {
        const world = contextFor()
        const result = await callProcedure<unknown>(
            controller.freeSpace(),
            { query: { volumeName: 'data', warnFreePercent: 20 } },
            world.value
        )
        expect(result).toEqual(freeSpaceResponse)
        expect(world.gateway.requestDomainJson).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/storage/free-space',
                scopes: ['storage.read'],
                query: {
                    staleAfterMs: 60000,
                    volumeName: 'data',
                    warnFreePercent: 20,
                },
            })
        )
    })

    it('enforces scope and feature gate as defence in depth', async () => {
        await expect(
            callProcedure(
                controller.freeSpace(),
                { query: {} },
                contextFor({ scopes: ['identity'] }).value
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        await expect(
            callProcedure(
                controller.freeSpace(),
                { query: {} },
                contextFor({ features: ['identity'] }).value
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412 },
        })
    })
})
