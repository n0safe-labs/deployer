import { describe, expect, it } from 'vitest'

import { toDto } from './service.repository'

function row(overrides: Record<string, unknown> = {}) {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-1',
        projectId: '22222222-2222-4222-8222-222222222222',
        groupId: null,
        name: 'web',
        description: null,
        type: 'application',
        providerId: 'manual',
        providerConfig: null,
        builderId: 'manual',
        builderConfig: null,
        port: 3000,
        environmentVariables: null,
        secretEnvironmentVariables: null,
        resourceLimits: null,
        healthCheckPath: '/health',
        healthCheckInterval: 30,
        healthCheckTimeout: 10,
        healthCheckRetries: 3,
        healthCheckMethod: 'GET',
        healthCheckScheme: 'http',
        healthCheckHost: '127.0.0.1',
        deploymentRetention: null,
        traefikConfig: null,
        customDomains: null,
        network: null,
        isActive: true,
        state: 'draft',
        revision: 4,
        setup: {
            unmet: ['group.backed'],
            intent: { kind: 'any-service' },
        },
        createdBy: 'user-1',
        metadata: null,
        parentId: null,
        parentPath: null,
        depth: 0,
        deployHookTokenHash: null,
        createdAt: new Date('2026-12-07T00:00:00.000Z'),
        updatedAt: new Date('2026-12-07T00:00:00.000Z'),
        ...overrides,
    } as never
}

describe('service repository draft read model', () => {
    it('maps persisted state/revision/setup/createdBy into the DTO', () => {
        const dto = toDto(row())
        expect(dto.state).toBe('draft')
        expect(dto.revision).toBe(4)
        expect(dto.setup).toEqual({
            unmet: ['group.backed'],
            intent: { kind: 'any-service' },
        })
        expect(dto.createdBy).toBe('user-1')
    })

    it('defaults legacy rows to active/revision 1 and null draft metadata', () => {
        const dto = toDto(
            row({
                state: undefined,
                revision: undefined,
                setup: undefined,
                createdBy: undefined,
            })
        )
        expect(dto.state).toBe('active')
        expect(dto.revision).toBe(1)
        expect(dto.setup).toBeNull()
        expect(dto.createdBy).toBeNull()
    })
})
