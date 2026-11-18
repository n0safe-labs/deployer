import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeConfigurationAccessorService } from './runtime-configuration-accessor.service'

type ResolveInput = Parameters<
    InstanceType<
        typeof RuntimeConfigurationAccessorService.live
    >['resolveForDeployment']
>[0]

type CapturedInput = {
    project: { limits?: { cpuMillicores?: number; memoryMb?: number } }
    service: { replicas?: { min?: number; desired?: number; max?: number } }
}

function resolveInput(input: ResolveInput): CapturedInput {
    const captured: unknown[] = []
    const resolveStrict = vi.fn((received: unknown) => {
        captured.push(received)
        return Effect.succeed({ effective: {} } as never)
    })
    const accessor = new RuntimeConfigurationAccessorService.live({
        resolveStrict,
    } as never)

    Effect.runSync(accessor.resolveForDeployment(input))

    return captured[0] as CapturedInput
}

describe('RuntimeConfigurationAccessorService.resolveForDeployment (DEPLOY-060/061)', () => {
    it('applies the project resource defaults as limits', () => {
        const resolved = resolveInput({
            serviceId: 'service-1',
            projectId: 'project-1',
            environment: 'production',
            sourceType: 'github',
            projectSettings: {
                defaultCpuLimit: '0.5',
                defaultMemoryLimit: '512Mi',
            },
        })

        expect(resolved.project.limits).toEqual({
            cpuMillicores: 500,
            memoryMb: 512,
        })
    })

    it('bounds the saved replica count by the environment rules', () => {
        const resolved = resolveInput({
            serviceId: 'service-1',
            projectId: 'project-1',
            environment: 'production',
            sourceType: 'github',
            projectSettings: {
                environments: {
                    production: { replicas: { min: 1, max: 4 } },
                },
            },
            serviceRecord: { builderConfig: { replicas: 2 } },
        })

        expect(resolved.service.replicas).toEqual({
            min: 1,
            desired: 2,
            max: 4,
        })
    })

    it('prefers the persisted replica field over the runner-config copy', () => {
        const resolved = resolveInput({
            serviceId: 'service-1',
            projectId: 'project-1',
            environment: 'production',
            sourceType: 'github',
            projectSettings: {
                environments: {
                    production: { replicas: { min: 1, max: 4 } },
                },
            },
            serviceRecord: { replicas: 3, builderConfig: { replicas: 2 } },
        })

        expect(resolved.service.replicas).toEqual({
            min: 1,
            desired: 3,
            max: 4,
        })
    })

    it('clamps a persisted replica field into the environment bounds', () => {
        const resolved = resolveInput({
            serviceId: 'service-1',
            projectId: 'project-1',
            environment: 'production',
            sourceType: 'github',
            projectSettings: {
                environments: {
                    production: { replicas: { min: 1, max: 2 } },
                },
            },
            serviceRecord: { replicas: 5 },
        })

        expect(resolved.service.replicas).toEqual({
            min: 1,
            desired: 2,
            max: 2,
        })
    })

    it('invents no limits and no replica override when the project says nothing', () => {
        const resolved = resolveInput({
            serviceId: 'service-1',
            projectId: 'project-1',
            environment: 'development',
            sourceType: 'github',
            projectSettings: {},
        })

        expect(resolved.project.limits).toBeUndefined()
        expect(resolved.service.replicas).toBeUndefined()
    })
})
