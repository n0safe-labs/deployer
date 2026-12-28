import { describe, expect, it } from 'vitest'

import {
    projectEnvironmentSchema,
    projectEnvironmentSettingsSchema,
    projectSettingsSchema,
    variableTemplateSchema,
} from '@/entities/project/index'

describe('project schema validation', () => {
    const baseEnvironment = {
        variables: {},
        autoDeployEnabled: true,
        deploymentStrategy: 'rolling' as const,
        healthGate: 'strict' as const,
        startupMode: 'before' as const,
        replicas: { min: 1, max: 2 },
        trafficPolicy: {
            maxErrorRatePercent: 2,
            maxLatencyMs: 200,
            allowCrossRegionFailover: false,
        },
    }

    it('accepts the flat project settings storage shape', () => {
        const result = projectSettingsSchema.safeParse({
            defaultBranch: 'main',
            autoDeployEnabled: true,
            enablePreviewEnvironments: true,
            defaultEnvironmentVariables: { NODE_ENV: 'production' },
            productionEnvironmentVariables: { NODE_ENV: 'production' },
            autoCleanupDays: 30,
            maxPreviewEnvironments: 10,
            deploymentStrategy: 'rolling',
            healthCheckTimeout: 30,
            deploymentTimeout: 600,
            enableRollback: true,
            requireApprovalForProduction: true,
            enableHttpsRedirect: true,
            allowedDomains: [],
            ipWhitelist: [],
            enableBasicAuth: false,
            defaultCpuLimit: '500m',
            defaultMemoryLimit: '512Mi',
            defaultStorageLimit: '1Gi',
            maxServicesPerProject: 20,
            enableEmailNotifications: true,
            enableSlackNotifications: false,
            emailRecipients: ['team@example.com'],
            notifyOnDeploymentSuccess: true,
            notifyOnDeploymentFailure: true,
            notifyOnServiceDown: true,
        })

        expect(result.success).toBe(true)
    })

    it('accepts a partial settings blob (subset of keys)', () => {
        const result = projectSettingsSchema.safeParse({
            enableRollback: true,
            emailRecipients: [],
            healthCheckTimeout: 60,
            enableSlackNotifications: false,
        })

        expect(result.success).toBe(true)
    })

    it('rejects a preview policy outside the schema bounds (PROJ-071)', () => {
        const outOfBounds = [
            { autoCleanupDays: 0 },
            { autoCleanupDays: 366 },
            { maxPreviewEnvironments: 0 },
            { maxPreviewEnvironments: 51 },
            { autoCleanupDays: 1.5 },
        ]

        for (const settings of outOfBounds) {
            expect(projectSettingsSchema.safeParse(settings).success).toBe(
                false
            )
        }

        expect(
            projectSettingsSchema.safeParse({
                autoCleanupDays: 1,
                maxPreviewEnvironments: 50,
            }).success
        ).toBe(true)
    })

    it('accepts a deployment concurrency of 1–50 and rejects anything else', () => {
        for (const maxConcurrentDeployments of [1, 50]) {
            expect(
                projectSettingsSchema.safeParse({ maxConcurrentDeployments })
                    .success
            ).toBe(true)
        }

        for (const maxConcurrentDeployments of [0, 51, 1.5]) {
            expect(
                projectSettingsSchema.safeParse({ maxConcurrentDeployments })
                    .success
            ).toBe(false)
        }

        // Optional, so a settings write that omits it never resets a stored value.
        expect(projectSettingsSchema.safeParse({}).success).toBe(true)
    })

    it('accepts settings without a production environment configuration', () => {
        const result = projectEnvironmentSettingsSchema.safeParse({
            previewEnabled: false,
            developmentEnabled: false,
            defaultEnvironmentVariables: {},
            environments: {},
        })

        expect(result.success).toBe(true)
    })

    it('rejects previewEnabled mismatch with missing preview environment', () => {
        const result = projectEnvironmentSettingsSchema.safeParse({
            previewEnabled: true,
            developmentEnabled: false,
            defaultEnvironmentVariables: {},
            environments: {
                production: baseEnvironment,
            },
        })

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(
                result.error.issues.some(
                    (issue) => issue.path.join('.') === 'previewEnabled'
                )
            ).toBe(true)
        }
    })

    it('rejects developmentEnabled mismatch with missing development environment', () => {
        const result = projectEnvironmentSettingsSchema.safeParse({
            previewEnabled: false,
            developmentEnabled: true,
            defaultEnvironmentVariables: {},
            environments: {
                production: baseEnvironment,
            },
        })

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(
                result.error.issues.some(
                    (issue) => issue.path.join('.') === 'developmentEnabled'
                )
            ).toBe(true)
        }
    })
})

describe('project entity createdBy nullability', () => {
    const environment = {
        id: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        name: 'production',
        slug: 'production',
        description: null,
        status: 'pending',
        domainConfig: null,
        deploymentConfig: null,
        metadata: null,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
    }

    const variableTemplate = {
        id: '33333333-3333-4333-8333-333333333333',
        projectId: null,
        name: 'Platform template',
        description: null,
        variables: [],
        isSystem: true,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
    }

    it('accepts null or string createdBy on environments', () => {
        expect(
            projectEnvironmentSchema.safeParse({
                ...environment,
                createdBy: null,
            }).success
        ).toBe(true)
        expect(
            projectEnvironmentSchema.safeParse({
                ...environment,
                createdBy: 'user-1',
            }).success
        ).toBe(true)
        expect(
            projectEnvironmentSchema.safeParse({
                ...environment,
                createdBy: 1,
            }).success
        ).toBe(false)
    })

    it('accepts null or string createdBy on variable templates', () => {
        expect(
            variableTemplateSchema.safeParse({
                ...variableTemplate,
                createdBy: null,
            }).success
        ).toBe(true)
        expect(
            variableTemplateSchema.safeParse({
                ...variableTemplate,
                createdBy: 'user-1',
            }).success
        ).toBe(true)
        expect(
            variableTemplateSchema.safeParse({
                ...variableTemplate,
                createdBy: 1,
            }).success
        ).toBe(false)
    })
})
