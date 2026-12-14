import { describe, expect, it } from 'vitest'

import {
    CLONE_INCLUDE_DEFAULTS,
    cloneErrorMessage,
    copiedLines,
    skippedLines,
    type EnvironmentCloneManifestOutput,
} from './models'

describe('CLONE_INCLUDE_DEFAULTS', () => {
    it('copies every category by default', () => {
        expect(CLONE_INCLUDE_DEFAULTS).toEqual({
            variables: true,
            secretReferences: true,
            services: true,
            config: true,
        })
    })
})

describe('cloneErrorMessage', () => {
    it('surfaces the server sentence verbatim, typed code included', () => {
        const error = new Error(
            'environment_clone_name_taken: An environment named "qa" already exists in this project'
        )
        expect(cloneErrorMessage(error)).toContain(
            'environment_clone_name_taken'
        )
        expect(cloneErrorMessage(error)).toContain('already exists')
    })

    it('falls back to an honest refusal when no sentence arrived', () => {
        expect(cloneErrorMessage(null)).toContain('nothing was copied')
        expect(cloneErrorMessage({ data: { message: 'nope' } })).toBe('nope')
    })
})

describe('copiedLines / skippedLines', () => {
    const manifest: EnvironmentCloneManifestOutput = {
        environment: {
            id: '22222222-2222-4222-8222-222222222222',
            projectId: '11111111-1111-4111-8111-111111111111',
            name: 'staging-copy',
            slug: 'staging-copy',
            description: null,
            kind: 'stable',
            type: null,
            status: 'pending',
            rules: {
                profiles: [],
                autoDeployEnabled: true,
                deploymentStrategy: 'rolling',
                healthGate: 'strict',
                startupMode: 'parallel',
                replicas: { min: 1, max: 1 },
                trafficPolicy: {
                    maxErrorRatePercent: 5,
                    maxLatencyMs: 1000,
                    allowCrossRegionFailover: false,
                },
            },
            trigger: null,
            isActive: true,
            requireApproval: false,
            domainConfig: null,
            deploymentConfig: null,
            metadata: null,
            createdBy: 'user-1',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
        copied: {
            config: false,
            variables: 2,
            secretReferences: 0,
            services: 1,
        },
        skipped: [
            {
                kind: 'variable',
                name: 'api:SVC_ONLY',
                reason: 'service-scoped variable was not copied because include.services=false',
            },
            {
                kind: 'secretReference',
                name: 'api-key',
                reason: 'include.secretReferences=false',
            },
            {
                kind: 'service',
                name: 'worker',
                reason: 'the service no longer exists in this project',
            },
        ],
        warnings: ['Services were not copied (include.services=false)'],
    }

    it('renders copied counts in manifest order', () => {
        expect(copiedLines(manifest)).toEqual([
            { label: 'Configuration', value: 'not copied' },
            { label: 'Variables', value: '2' },
            { label: 'Secret references', value: '0' },
            { label: 'Services', value: '1' },
        ])
    })

    it('renders every skipped row verbatim with its reason', () => {
        expect(skippedLines(manifest.skipped)).toEqual([
            'Variable "api:SVC_ONLY" was not copied: service-scoped variable was not copied because include.services=false',
            'Secret reference "api-key" was not copied: include.secretReferences=false',
            'Service "worker" was not copied: the service no longer exists in this project',
        ])
    })
})
