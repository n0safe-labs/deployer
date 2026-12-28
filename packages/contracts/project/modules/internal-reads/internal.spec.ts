import { describe, expect, it } from 'vitest'

import { projectInternalReadsContract } from './index'
import {
    projectInternalReadsFleetRoutingPoliciesInputSchema,
    projectInternalReadsRuntimeDeploymentSeedOutputSchema,
    projectInternalReadsSecretReferenceFactsInputSchema,
    projectInternalReadsServiceCatalogInputSchema,
    projectInternalReadsServiceHealthRefsInputSchema,
    projectInternalReadsServiceRefsInputSchema,
} from './internal'

type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
    readonly tags?: readonly string[]
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`.replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

const SERVICE_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

describe('project internal reads contract', () => {
    it('pins peer-only operations to the project reads prefix', () => {
        const contractMeta = (
            projectInternalReadsContract.serviceRefs as unknown as {
                '~orpc': { meta: { '~openapi'?: OpenApiMeta } }
            }
        )['~orpc'].meta['~openapi']

        expect(contractMeta?.prefix).toBe('/internal/project/reads')
        expect(contractMeta?.tags).toEqual(['Project internal reads'])
    })

    it('exposes exactly the internal read operations', () => {
        expect(Object.keys(projectInternalReadsContract)).toEqual([
            'serviceRefs',
            'projectRefs',
            'runtimeDeploymentSeed',
            'runtimeEnvironmentContext',
            'runtimeEnvironmentTriggers',
            'runtimeEnvironmentVariables',
            'runtimeServiceDependencies',
            'projectServices',
            'serviceComposeReview',
            'serviceEnvironmentApproval',
            'projectAccess',
            'environmentProjectId',
            'userOwnedResources',
            'userExportMemberships',
            'serviceHealthRefs',
            'fleetRoutingPolicies',
            'previewGraph',
            'verifiedDomains',
            'verifiedDomainMappings',
            'serviceDomainUrls',
            'environmentRefs',
            'serviceCatalog',
            'secretReferenceFacts',
            'serviceDeployHook',
            'projectMembers',
            'encryptedColumnKeyCounts',
        ])
    })

    it('maps every operation to a route under the reads prefix', () => {
        const meta = (
            projectInternalReadsContract.serviceRefs as unknown as {
                '~orpc': { meta: { '~openapi'?: OpenApiMeta } }
            }
        )['~orpc'].meta['~openapi']

        expect(routes(projectInternalReadsContract, meta?.prefix).sort()).toEqual(
            [
                'POST /internal/project/reads/environment-project-id',
                'POST /internal/project/reads/environment-refs',
                'POST /internal/project/reads/fleet-routing-policies',
                'POST /internal/project/reads/preview-graph',
                'POST /internal/project/reads/project-access',
                'POST /internal/project/reads/project-members',
                'POST /internal/project/reads/project-refs',
                'POST /internal/project/reads/project-services',
                'POST /internal/project/reads/runtime-deployment-seed',
                'POST /internal/project/reads/runtime-environment-context',
                'POST /internal/project/reads/runtime-environment-triggers',
                'POST /internal/project/reads/runtime-environment-variables',
                'POST /internal/project/reads/runtime-service-dependencies',
                'POST /internal/project/reads/service-compose-review',
                'POST /internal/project/reads/service-domain-urls',
                'POST /internal/project/reads/service-environment-approval',
                'POST /internal/project/reads/service-catalog',
                'POST /internal/project/reads/service-deploy-hook',
                'POST /internal/project/reads/service-health-refs',
                'POST /internal/project/reads/service-refs',
                'POST /internal/project/reads/secret-reference-facts',
                'POST /internal/project/reads/user-export-memberships',
                'POST /internal/project/reads/user-owned-resources',
                'POST /internal/project/reads/verified-domain-mappings',
                'POST /internal/project/reads/verified-domains',
                'POST /internal/project/reads/encrypted-column-key-counts',
            ].sort()
        )
    })

    it('bounds every list and limit input', () => {
        expect(
            projectInternalReadsServiceRefsInputSchema.safeParse({
                limit: 501,
            }).success
        ).toBe(false)
        expect(
            projectInternalReadsServiceRefsInputSchema.safeParse({
                ids: Array.from({ length: 501 }, () => SERVICE_ID),
            }).success
        ).toBe(false)
        expect(
            projectInternalReadsServiceHealthRefsInputSchema.safeParse({
                limit: 0,
            }).success
        ).toBe(false)
        expect(
            projectInternalReadsFleetRoutingPoliciesInputSchema.safeParse({
                serviceIds: [SERVICE_ID],
                keys: Array.from({ length: 51 }, (_, index) => `key.${index}`),
            }).success
        ).toBe(false)
        expect(
            projectInternalReadsServiceCatalogInputSchema.safeParse({
                limit: 2001,
            }).success
        ).toBe(false)
        expect(
            projectInternalReadsSecretReferenceFactsInputSchema.safeParse({
                limit: 10001,
            }).success
        ).toBe(false)
    })

    it('parses the raw runtime deployment seed shape', () => {
        const parsed = projectInternalReadsRuntimeDeploymentSeedOutputSchema.parse(
            {
                seed: {
                    service: {
                        projectId: SERVICE_ID,
                        projectName: 'app',
                        groupName: null,
                        groupId: null,
                        projectSettings: null,
                        name: 'api',
                        providerId: 'github',
                        providerConfig: null,
                        builderId: 'compose',
                        builderConfig: null,
                        port: 3000,
                        healthCheckPath: '/health',
                        healthCheckInterval: 30,
                        healthCheckTimeout: 10,
                        healthCheckRetries: 3,
                        healthCheckMethod: 'GET',
                        healthCheckScheme: 'http',
                        healthCheckHost: '127.0.0.1',
                        healthCheckPort: null,
                        healthCheckStartPeriod: 0,
                        healthCheckExpectedStatus: null,
                        healthCheckExpectedText: null,
                        healthCheckCommand: null,
                        customDomains: null,
                        environmentVariables: null,
                        secretEnvironmentVariables: null,
                        environmentVariableScopes: null,
                        resourceLimits: null,
                        replicas: 1,
                        restartPolicy: null,
                        processes: null,
                        portMappings: null,
                        sidecars: null,
                        configFiles: null,
                        metadata: null,
                    },
                    project: {
                        id: SERVICE_ID,
                        name: 'app',
                        settings: null,
                        planId: 'free',
                    },
                    groupLineage: [],
                    groupSettings: [],
                    serviceSettings: [],
                    patches: [],
                },
            }
        )

        expect(parsed.seed?.service.name).toBe('api')
        expect(parsed.seed?.project?.planId).toBe('free')
    })
})
