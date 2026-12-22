import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeDomainGateway } from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeVolumeSnapshotsService } from '../services/runtime-volume-snapshots.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeVolumeSnapshotsController } from './runtime-volume-snapshots.controller'

const NOW = '2026-01-05T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const operation = {
    id: UUID,
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    environment: 'production',
    provider: 'kubernetes' as const,
    volumeName: 'data',
    kind: 'backup' as const,
    status: 'pending' as const,
    externalNamespace: 'deployer',
    externalName: 'snap-1',
    externalUid: null,
    snapshotClass: null,
    artifactRef: null,
    restoreTargetVolume: null,
    sizeBytes: 0,
    checksum: null,
    refusal: null,
    error: null,
    createdAt: NOW,
    startedAt: NOW,
    finishedAt: null,
    updatedAt: NOW,
}

const listResponse = {
    operations: [operation],
    nextCursor: null,
    generatedAt: NOW,
}
const envelope = { operation }
const deleteResponse = { deleted: true as const, operation }

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: operation.serviceId,
    deploymentId: operation.deploymentId,
    projectId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environmentId: '55555555-5555-4555-8555-555555555555',
    node: 'node-a',
    scopes: ['storage.read', 'storage.write'],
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
        readonly headers?: Record<string, string>
        readonly responseFor?: (options: Record<string, unknown>) => unknown
        readonly idempotency?: unknown
    } = {}
) {
    const gateway = {
        requestDomainJson: vi.fn(
            (
                _call: unknown,
                _target: unknown,
                request: Record<string, unknown>
            ) =>
                Effect.succeed(
                    options.responseFor === undefined
                        ? request.method === 'DELETE'
                            ? deleteResponse
                            : request.method === 'POST' &&
                                String(request.path).endsWith('/restore')
                              ? envelope
                              : request.method === 'POST'
                                ? envelope
                                : listResponse
                        : options.responseFor(request)
                )
        ),
    }
    const idempotency =
        options.idempotency ??
        ({
            run: vi.fn(
                (
                    input: { readonly requestId: string },
                    execute: () => Effect.Effect<unknown, unknown, unknown>
                ) =>
                    execute().pipe(
                        Effect.map((value) => ({
                            value,
                            status: 200,
                            replayed: false,
                            originalRequestId: input.requestId,
                        }))
                    )
            ),
            prune: vi.fn(() => Effect.succeed(0)),
        } satisfies Record<string, unknown>)
    const context = Context.empty().pipe(
        Context.add(RuntimeService, fakeRuntime(options.features)),
        Context.add(RuntimeDomainGateway, gateway as never),
        Context.add(RuntimeIdempotencyService, idempotency as never),
        Context.add(
            RuntimeVolumeSnapshotsService,
            new RuntimeVolumeSnapshotsService.live()
        ),
        Context.add(NodeState, {
            state: () => Effect.succeed({ config: null }),
        } as never)
    )
    return {
        gateway,
        idempotency: idempotency as { run: ReturnType<typeof vi.fn> },
        value: {
            'effect/context': context,
            workload: {
                ...PRINCIPAL,
                scopes: options.scopes ?? PRINCIPAL.scopes,
            },
            request: { headers: options.headers ?? {} },
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        },
    }
}

const controller = new RuntimeVolumeSnapshotsController()

describe('RuntimeVolumeSnapshotsController', () => {
    it('lists with storage.read through the domain gateway', async () => {
        const world = contextFor()
        const result = await callProcedure<unknown>(
            controller.list(),
            { query: { limit: 5, status: 'pending' } },
            world.value
        )
        expect(result).toEqual(listResponse)
        expect(world.gateway.requestDomainJson).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                idempotencyKey: null,
            }),
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/volume-snapshots',
                scopes: ['storage.read'],
                query: expect.objectContaining({ limit: 5, status: 'pending' }),
            })
        )
    })

    it('wraps mutations in idempotency with the idempotency-key header', async () => {
        const world = contextFor({
            headers: { 'idempotency-key': 'idem-header-1' },
        })
        const backup = await callProcedure<unknown>(
            controller.backup(),
            { volumeName: 'data', provider: 'kubernetes' },
            world.value
        )
        expect(backup).toEqual(envelope)
        expect(world.idempotency.run).toHaveBeenCalledWith(
            expect.objectContaining({
                procedure: 'volumeSnapshots.backup',
                key: 'idem-header-1',
            }),
            expect.any(Function)
        )
        expect(world.gateway.requestDomainJson).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                idempotencyKey: 'idem-header-1',
            }),
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/volume-snapshots',
                method: 'POST',
                scopes: ['storage.write'],
                body: { volumeName: 'data', provider: 'kubernetes' },
            })
        )

        const restore = await callProcedure<unknown>(
            controller.restore(),
            {
                params: { operationId: UUID },
                body: { confirm: true, targetVolumeName: 'data' },
            },
            world.value
        )
        expect(restore).toEqual(envelope)
        expect(world.gateway.requestDomainJson).toHaveBeenCalledWith(
            expect.anything(),
            'runtime',
            expect.objectContaining({
                path: `/app/v1/runtime/volume-snapshots/${UUID}/restore`,
                method: 'POST',
                body: { confirm: true, targetVolumeName: 'data' },
            })
        )

        const deleted = await callProcedure<unknown>(
            controller.delete(),
            { params: { operationId: UUID } },
            world.value
        )
        expect(deleted).toEqual(deleteResponse)
        expect(world.gateway.requestDomainJson).toHaveBeenCalledWith(
            expect.anything(),
            'runtime',
            expect.objectContaining({
                path: `/app/v1/runtime/volume-snapshots/${UUID}`,
                method: 'DELETE',
                scopes: ['storage.write'],
            })
        )
        expect(world.idempotency.run).toHaveBeenCalledWith(
            expect.objectContaining({ procedure: 'volumeSnapshots.restore' }),
            expect.any(Function)
        )
        expect(world.idempotency.run).toHaveBeenCalledWith(
            expect.objectContaining({ procedure: 'volumeSnapshots.delete' }),
            expect.any(Function)
        )
    })

    it('enforces scopes and feature gate', async () => {
        await expect(
            callProcedure(
                controller.backup(),
                { volumeName: 'data', provider: 'kubernetes' },
                contextFor({ scopes: ['storage.read'] }).value
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        await expect(
            callProcedure(
                controller.list(),
                { query: {} },
                contextFor({ features: ['identity'] }).value
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412 },
        })
    })
})
