import { describe, expect, it } from 'vitest'

import {
    providersCatalog,
    buildersCatalog,
} from '@deployer/provider-schema/catalog/index'

import {
    templateVersionSchema,
    templateCreateInputSchema,
    templateCompatibilityValidationInputSchema,
    templateUpdateInputSchema,
    templateMigrationDirectionSchema,
    templateVersionMigrationApplyInputSchema,
    templateVersionMigrationPreviewInputSchema,
    templateVersionMigrationPreviewResultSchema,
    templateCompatibilityValidationResultSchema,
    templateRequirementsSchema,
} from '@/entities/template/index'

const providerId = providersCatalog[0]?.id
const builderId = buildersCatalog[0]?.id

if (!providerId || !builderId) {
    throw new Error(
        'Provider and builder catalogs must be non-empty for template schema tests.'
    )
}

describe('template schema exhaustive validation', () => {
    describe('templateVersionSchema', () => {
        it.each([
            ['1.0.0', true],
            ['2.3.4-alpha', true],
            ['3.2.1+build.4', true],
            ['v1', false],
            ['1.0', false],
            ['latest', false],
        ])('validates semver %s', (value, expected) => {
            expect(templateVersionSchema.safeParse(value).success).toBe(
                expected
            )
        })
    })

    describe('templateCreateInputSchema discriminated branches', () => {
        const base = {
            key: 'tpl-key',
            name: 'Template Name',
            scope: 'project' as const,
            version: '1.0.0',
            status: 'draft' as const,
            isSystem: false,
        }

        it('accepts provider kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'provider',
                config: {
                    provider: providerId,
                    defaultBranch: 'main',
                    webhookEvents: ['push'],
                    supportsPreview: true,
                    secretRefs: [],
                },
            })
            expect(result.success).toBe(true)
        })

        it('accepts build kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'build',
                config: {
                    strategy: 'dockerfile',
                    contextDir: '.',
                    cacheEnabled: true,
                    envAllowlist: [],
                },
            })
            expect(result.success).toBe(true)
        })

        it('accepts deploy kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'deploy',
                config: {
                    strategy: 'rolling',
                    maxUnavailable: 1,
                    maxSurge: 1,
                    healthCheckPath: '/health',
                    healthCheckTimeoutSec: 60,
                    deploymentTimeoutSec: 600,
                    rollbackOnFailure: true,
                },
            })
            expect(result.success).toBe(true)
        })

        it('accepts route kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'route',
                config: {
                    hostPattern: '*.example.com',
                    entrypoints: ['websecure'],
                    tlsEnabled: true,
                    tlsResolver: 'letsencrypt',
                    middlewares: [],
                    healthProbeEnabled: true,
                },
            })
            expect(result.success).toBe(true)
        })

        it('accepts preview kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'preview',
                config: {
                    urlPattern: '{branch}.preview.example.com',
                    namingStrategy: 'branch_hash',
                    ttlHours: 24,
                    autoDeleteOnMerge: true,
                    autoDeleteOnClose: true,
                    envOverlayStrategy: 'merge',
                },
            })
            expect(result.success).toBe(true)
        })

        it('accepts dependency kind branch', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'dependency',
                config: {
                    orderingStrategy: 'topological',
                    rolloutMode: 'ordered',
                    gateOnDependencyHealth: true,
                    retryPolicy: {
                        maxAttempts: 3,
                        backoffMs: 2000,
                    },
                    failureIsolation: 'service',
                },
            })
            expect(result.success).toBe(true)
        })

        it('rejects mismatched kind/config pair', () => {
            const result = templateCreateInputSchema.safeParse({
                ...base,
                kind: 'provider',
                config: {
                    strategy: 'dockerfile',
                    contextDir: '.',
                    cacheEnabled: true,
                    envAllowlist: [],
                },
            })
            expect(result.success).toBe(false)
        })
    })

    describe('compatibility + migration inputs', () => {
        it('accepts valid compatibility validation input', () => {
            const result = templateCompatibilityValidationInputSchema.safeParse(
                {
                    provider: providerId,
                    buildStrategy: builderId,
                    deployStrategy: 'rolling',
                    environment: 'preview',
                }
            )
            expect(result.success).toBe(true)
        })

        it('accepts a template + node facts without the provider pairing', () => {
            const result = templateCompatibilityValidationInputSchema.safeParse(
                {
                    templateId: '11111111-1111-4111-8111-111111111111',
                    target: {
                        architecture: 'amd64',
                        engineVersion: '25.0.2',
                        availableImages: ['postgres:16-alpine'],
                    },
                }
            )
            expect(result.success).toBe(true)
        })

        it('reports compatibility only as compatible, incompatible or unknown', () => {
            const result =
                templateCompatibilityValidationResultSchema.safeParse({
                    compatible: false,
                    status: 'unknown',
                    reasons: [],
                    warnings: ['Architecture was not reported'],
                    checks: [],
                    evaluated: {},
                })
            expect(result.success).toBe(true)
            expect(
                templateCompatibilityValidationResultSchema.safeParse({
                    compatible: true,
                    status: 'probably',
                    reasons: [],
                    evaluated: {},
                }).success
            ).toBe(false)
        })

        it('defaults the migration apply confirmation to false', () => {
            const parsed = templateVersionMigrationApplyInputSchema.parse({
                templateId: '11111111-1111-4111-8111-111111111111',
                kind: 'app',
                direction: 'up',
                sourceVersion: '1.0.0',
                targetVersion: '1.1.0',
                sourceConfig: {
                    image: 'example/app:1',
                    command: [],
                    args: [],
                    env: {},
                    generatedSecrets: {},
                    mounts: [],
                },
            })
            expect(parsed.confirm).toBe(false)
            expect(parsed.dryRun).toBe(false)
        })

        it('carries exact field changes in a preview result', () => {
            const result =
                templateVersionMigrationPreviewResultSchema.safeParse({
                    canMigrate: true,
                    transforms: [],
                    safetyChecks: [],
                    issues: [],
                    changes: [
                        {
                            path: ['env', 'PORT'],
                            change: 'removed',
                            before: '3000',
                        },
                        { path: ['port'], change: 'added', after: 3000 },
                    ],
                })
            expect(result.success).toBe(true)
        })

        it('parses declared requirements without inventing arrays', () => {
            const parsed = templateRequirementsSchema.parse({
                images: ['postgres:16-alpine'],
            })
            expect(parsed.architectures).toEqual([])
            expect(parsed.engineVersions).toEqual([])
            expect(parsed.images).toEqual(['postgres:16-alpine'])
        })

        it('rejects invalid update id', () => {
            const result = templateUpdateInputSchema.safeParse({
                id: 'not-a-uuid',
                name: 'updated',
            })
            expect(result.success).toBe(false)
        })

        it.each([
            ['up', true],
            ['down', true],
            ['sideways', false],
        ])('validates migration direction %s', (value, expected) => {
            expect(
                templateMigrationDirectionSchema.safeParse(value).success
            ).toBe(expected)
        })

        it('rejects migration preview input with invalid source version', () => {
            const result = templateVersionMigrationPreviewInputSchema.safeParse(
                {
                    templateId: '11111111-1111-4111-8111-111111111111',
                    kind: 'deploy',
                    direction: 'up',
                    sourceVersion: 'bad',
                    targetVersion: '1.1.0',
                    sourceConfig: {
                        strategy: 'rolling',
                        maxUnavailable: 1,
                        maxSurge: 1,
                        healthCheckPath: '/health',
                        healthCheckTimeoutSec: 60,
                        deploymentTimeoutSec: 600,
                        rollbackOnFailure: true,
                    },
                }
            )
            expect(result.success).toBe(false)
        })
    })
})
