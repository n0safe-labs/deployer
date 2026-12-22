import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    bindingDoorFields,
    DeploymentRuntimeBindingError,
    DeploymentRuntimeBindingService,
    InMemoryDeploymentRuntimeBindingRepository,
} from './deployment-runtime-binding.service'

describe('DeploymentRuntimeBindingService', () => {
    const base = {
        organizationId: 'org-1',
        projectId: 'project-1',
        deploymentId: 'dep-1',
        serviceId: 'svc-1',
        workloadId: 'svc-1:production',
        nodeId: 'node-1',
        runnerType: 'docker',
    }

    it('persists a bound binding with revision 1 and increments on update', async () => {
        const repository = new InMemoryDeploymentRuntimeBindingRepository()
        const service = new DeploymentRuntimeBindingService(
            repository,
            () => new Date('2026-12-16T00:00:00.000Z')
        )
        const provisioning = {
            enabled: true as const,
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
            socketUid: 1000,
            socketGid: 2000,
            socketMode: 0o660,
            tokenPath: '/run/deployer-runtime-token/token',
            tokenMode: 0o400,
        }
        const first = await Effect.runPromise(
            service.record({ ...base, provisioning, status: 'bound' })
        )
        expect(first).toMatchObject({
            deploymentId: 'dep-1',
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
            uid: 1000,
            gid: 2000,
            socketMode: 432,
            tokenPath: '/run/deployer-runtime-token/token',
            tokenMode: 256,
            status: 'bound',
            revision: 1,
            refusalCode: null,
        })
        expect(first.boundAt).toBeInstanceOf(Date)

        const second = await Effect.runPromise(
            service.record({
                ...base,
                provisioning,
                status: 'refused',
                refusalCode: 'kubernetes_runtime_socket_door_missing',
                refusalReason: 'kubernetes runtime socket door not configured',
            })
        )
        expect(second.revision).toBe(2)
        expect(second.status).toBe('refused')
        expect(second.refusalCode).toBe(
            'kubernetes_runtime_socket_door_missing'
        )
        expect(second.boundAt).toEqual(first.boundAt)
    })

    it('refuses invalid ownership and missing refusal code with a typed validation error', async () => {
        const service = new DeploymentRuntimeBindingService(
            new InMemoryDeploymentRuntimeBindingRepository()
        )
        await expect(
            Effect.runPromise(
                service.record({
                    ...base,
                    uid: 0,
                    gid: 0,
                    status: 'bound',
                })
            )
        ).rejects.toMatchObject({
            code: 'validation',
        })
        await expect(
            Effect.runPromise(service.record({ ...base, status: 'refused' }))
        ).rejects.toBeInstanceOf(DeploymentRuntimeBindingError)
        await expect(
            Effect.runPromise(
                service.record({
                    ...base,
                    socketMode: 0o644,
                    status: 'bound',
                })
            )
        ).rejects.toMatchObject({ code: 'validation' })
    })

    it('derives door fields from provisioning or disabled defaults', () => {
        expect(bindingDoorFields({ enabled: false })).toEqual({
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
            uid: 1001,
            gid: 1001,
            socketMode: 0o660,
            tokenPath: '/run/deployer-runtime-token/token',
            tokenMode: 0o400,
        })
        expect(
            bindingDoorFields({
                enabled: true,
                socketPath: '/run/deployer-runtime/custom.sock',
                volumeName: 'custom-runtime',
                socketUid: 1000,
                socketGid: 2000,
                socketMode: 0o660,
                tokenPath: '/run/deployer-runtime-token/token-custom',
                tokenMode: 0o400,
            })
        ).toMatchObject({
            socketPath: '/run/deployer-runtime/custom.sock',
            volumeName: 'custom-runtime',
            uid: 1000,
            gid: 2000,
            tokenPath: '/run/deployer-runtime-token/token-custom',
        })
    })
})
