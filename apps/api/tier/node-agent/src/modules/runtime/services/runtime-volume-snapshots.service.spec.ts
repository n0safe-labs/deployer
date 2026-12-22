import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NodeState } from '../../node/services/node-state/node-state.service'

import { RuntimeDomainGateway } from './runtime-domain-gateway.service'
import {
    RuntimeVolumeSnapshotsInvalidArgumentError,
    RuntimeVolumeSnapshotsService,
} from './runtime-volume-snapshots.service'

const NOW = '2026-01-05T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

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

const call = {
    workload: {
        workloadId: 'wl_1',
        serviceId: operation.serviceId,
        deploymentId: operation.deploymentId,
        projectId: '33333333-3333-4333-8333-333333333333',
        environment: 'production',
        organizationId: '44444444-4444-4444-8444-444444444444',
        environmentId: '55555555-5555-4555-8555-555555555555',
        node: 'node_a',
        scopes: ['storage.read', 'storage.write'],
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

const service = new RuntimeVolumeSnapshotsService.live()

function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    context: Context.Context<RuntimeDomainGateway | NodeState>
): Promise<A> {
    return Effect.runPromise(effect.pipe(Effect.provide(context)))
}

describe('RuntimeVolumeSnapshotsService', () => {
    it('lists via domain gateway with parsed query and storage.read scope', async () => {
        const response = {
            operations: [operation],
            nextCursor: null,
            generatedAt: NOW,
        }
        const { requestDomainJson, context } = world(response)
        const result = await run(
            service.list(call, { limit: '5', status: 'pending' }),
            context
        )
        expect(result).toEqual(response)
        expect(requestDomainJson).toHaveBeenCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/volume-snapshots',
                scopes: ['storage.read'],
                query: { limit: 5, status: 'pending' },
            })
        )
    })

    it('backs up, restores and deletes via domain gateway with storage.write', async () => {
        const envelope = { operation }
        const { requestDomainJson, context } = world(envelope)
        await run(
            service.backup(call, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            context
        )
        expect(requestDomainJson).toHaveBeenLastCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                path: '/app/v1/runtime/volume-snapshots',
                method: 'POST',
                scopes: ['storage.write'],
                body: { volumeName: 'data', provider: 'kubernetes' },
            })
        )
        await run(
            service.restore(call, UUID, {
                confirm: true,
                targetVolumeName: 'data',
            }),
            context
        )
        expect(requestDomainJson).toHaveBeenLastCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                path: `/app/v1/runtime/volume-snapshots/${UUID}/restore`,
                method: 'POST',
                scopes: ['storage.write'],
                body: { confirm: true, targetVolumeName: 'data' },
            })
        )
        const deleteResponse = { deleted: true as const, operation }
        const deleteWorld = world(deleteResponse)
        const deleted = await run(
            service.delete(call, UUID),
            deleteWorld.context
        )
        expect(deleted).toEqual(deleteResponse)
        expect(deleteWorld.requestDomainJson).toHaveBeenCalledWith(
            call,
            'runtime',
            expect.objectContaining({
                path: `/app/v1/runtime/volume-snapshots/${UUID}`,
                method: 'DELETE',
                scopes: ['storage.write'],
            })
        )
    })

    it('validates inputs before calling the gateway', async () => {
        const { requestDomainJson, context } = world({})
        const failures: unknown[] = []
        const effects: readonly Effect.Effect<
            unknown,
            unknown,
            RuntimeDomainGateway | NodeState
        >[] = [
            service.backup(call, { volumeName: '', provider: 'kubernetes' }),
            service.restore(call, 'not-a-uuid', { confirm: true }),
            service.restore(call, UUID, { confirm: false }),
            service.delete(call, 'bad'),
            service.list(call, { limit: 101 }),
        ]
        for (const effect of effects) {
            failures.push(
                await Effect.runPromise(
                    Effect.flip(effect).pipe(Effect.provide(context))
                )
            )
        }
        expect(
            failures.every(
                (failure) =>
                    failure instanceof
                    RuntimeVolumeSnapshotsInvalidArgumentError
            )
        ).toBe(true)
        expect(requestDomainJson).not.toHaveBeenCalled()
    })
})
