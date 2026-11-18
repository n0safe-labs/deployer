import { describe, expect, it } from 'vitest'

import type { Deployment, projectEnvironmentSchema } from '@deployer/contracts-entities'

import {
    buildLedgerRows,
    healthCounts,
    lastDeployFor,
    rulesDiff,
    validateRules,
} from './environments-model'

import type { EnvironmentRules } from './environments-model'
import type { z } from 'zod/v4'

type ProjectEnvironment = z.infer<typeof projectEnvironmentSchema>

const rules = (patch: Partial<EnvironmentRules> = {}): EnvironmentRules => ({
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
    ...patch,
})

const environment = (
    patch: Partial<ProjectEnvironment> = {}
): ProjectEnvironment => ({
    id: 'env-1',
    projectId: 'project-1',
    name: 'production',
    slug: 'production',
    description: null,
    kind: 'stable',
    type: 'production',
    status: 'healthy',
    rules: rules(),
    trigger: null,
    isActive: true,
    requireApproval: false,
    domainConfig: null,
    deploymentConfig: null,
    metadata: null,
    createdBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch,
})

const deployment = (
    patch: Partial<Deployment> = {}
): Deployment => ({
    id: 'deploy-1',
    serviceId: 'service-1',
    triggeredBy: null,
    status: 'success',
    environment: 'production',
    sourceType: 'git',
    sourceConfig: null,
    containerName: null,
    containerImage: null,
    domainUrl: null,
    healthCheckUrl: null,
    errorMessage: null,
    observability: null,
    progress: null,
    connectivityStatus: null,
    buildStartedAt: null,
    buildCompletedAt: null,
    deployStartedAt: null,
    deployCompletedAt: null,
    metadata: null,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...patch,
    imageDigest: patch.imageDigest ?? null,
})

describe('environments model', () => {
    it('counts coverage from enabled links only', () => {
        const rows = buildLedgerRows(
            [environment(), environment({ id: 'env-2', name: 'qa' })],
            [],
            [
                {
                    serviceId: 'a',
                    environmentId: 'env-1',
                    isEnabled: true,
                },
                {
                    serviceId: 'b',
                    environmentId: 'env-1',
                    isEnabled: false,
                },
                { serviceId: 'a', environmentId: 'env-2', isEnabled: true },
            ],
            3,
            []
        )
        expect(rows[0]?.coverage).toEqual({ enabled: 1, services: 3 })
        expect(rows[1]?.coverage).toEqual({ enabled: 1, services: 3 })
    })

    it('attributes a deploy by name, never by the legacy type', () => {
        const run = deployment()
        expect(lastDeployFor(environment(), [run])).toBe(run)
        // A custom env has no legacy name in the deployment enum, so a run
        // recorded as `staging` is not its own.
        expect(
            lastDeployFor(environment({ name: 'qa', type: 'development' }), [
                deployment({ environment: 'staging' }),
            ])
        ).toBeNull()
    })

    it('flags the two cross-field rules and 0..100', () => {
        expect(
            validateRules(rules({ deploymentStrategy: 'canary' })).max
        ).toBe('Canary and blue-green need at least 2 replicas')
        expect(
            validateRules(
                rules({ replicas: { min: 3, max: 1 } })
            ).min
        ).toBe('Minimum cannot exceed the maximum')
        expect(
            validateRules(
                rules({
                    trafficPolicy: {
                        maxErrorRatePercent: 150,
                        maxLatencyMs: 1000,
                        allowCrossRegionFailover: false,
                    },
                })
            ).errorRate
        ).toBe('Between 0 and 100')
        expect(
            validateRules(
                rules({
                    deploymentStrategy: 'blue-green',
                    replicas: { min: 2, max: 4 },
                })
            )
        ).toEqual({})
    })

    it('marks only the changed rule rows of a pair', () => {
        const rows = rulesDiff(
            rules(),
            rules({ healthGate: 'warn', replicas: { min: 1, max: 2 } })
        )
        expect(rows.filter((row) => row.changed).map((row) => row.key)).toEqual([
            'healthGate',
            'replicas.max',
        ])
    })

    it('reports unknown health while paused instead of zero', () => {
        expect(
            healthCounts(
                {
                    environmentId: 'env-1',
                    status: 'inactive',
                    servicesCount: 7,
                    healthyServicesCount: 0,
                },
                false
            )
        ).toEqual({ word: 'paused', counts: '—' })
        expect(
            healthCounts(
                {
                    environmentId: 'env-1',
                    status: 'healthy',
                    servicesCount: 7,
                    healthyServicesCount: 6,
                },
                true
            )
        ).toEqual({ word: 'healthy', counts: '6/7' })
    })
})
