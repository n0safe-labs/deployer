import { describe, expect, it } from 'vitest'

import {
    fleetInternalReadsContract,
    fleetInternalReadsDeploymentRuleSchema,
    fleetInternalReadsDeploymentRulesByIdsInputSchema,
    fleetInternalReadsDeploymentRulesByProjectInputSchema,
    fleetInternalReadsGithubAppSchema,
    fleetInternalReadsPreviewsByDeploymentIdsInputSchema,
    fleetInternalReadsRegistryCredentialsInputSchema,
    fleetInternalReadsResourceOwnershipInputSchema,
} from './index'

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

const PROJECT_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'
const RULE_ID = '4a2d2d3f-7e5b-4c2f-8b3f-2d3e4f5a6b7c'

describe('fleet internal reads contract', () => {
    const rule = {
        id: RULE_ID,
        projectId: PROJECT_ID,
        name: 'production',
        description: null,
        priority: 10,
        isActive: true,
        event: 'push',
        branchPattern: 'main',
        tagPattern: null,
        releasePattern: null,
        pathConditions: null,
        customCondition: null,
        action: 'deploy',
        deploymentStrategy: 'standard',
        customStrategyScript: null,
        bypassCache: false,
        schedule: null,
        triggerState: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
    }

    it('exposes exactly the thirteen peer read procedures', () => {
        expect(Object.keys(fleetInternalReadsContract)).toEqual([
            'deploymentRulesByProject',
            'deploymentRulesByIds',
            'activeLanePublications',
            'nodePublicAddress',
            'activePreviews',
            'previewsByDeploymentIds',
            'resourceOwnership',
            'registryCredentials',
            'githubApps',
            'gitlabApps',
            'giteaApps',
            'bitbucketApps',
            'ingressDynamicConfig',
        ])
    })

    it('pins the ingress dynamic-config route under the reads prefix', () => {
        const meta = (
            fleetInternalReadsContract.ingressDynamicConfig as unknown as {
                '~orpc': {
                    meta: { '~openapi'?: OpenApiMeta }
                }
            }
        )['~orpc'].meta['~openapi']

        expect(meta?.prefix).toBe('/internal/fleet/reads')
        expect(routes(fleetInternalReadsContract, meta?.prefix)).toContain(
            'POST /internal/fleet/reads/ingress/dynamic-config'
        )
    })

    it('pins the previews-by-deployment route under the reads prefix', () => {
        const meta = (
            fleetInternalReadsContract.previewsByDeploymentIds as unknown as {
                '~orpc': {
                    meta: { '~openapi'?: OpenApiMeta }
                }
            }
        )['~orpc'].meta['~openapi']

        expect(meta?.prefix).toBe('/internal/fleet/reads')
        expect(meta?.tags).toEqual(['Fleet internal reads'])
        expect(routes(fleetInternalReadsContract, meta?.prefix)).toContain(
            'POST /internal/fleet/reads/previews/by-deployment-ids'
        )
    })

    it('bounds preview deployment ids to 500', () => {
        expect(() =>
            fleetInternalReadsPreviewsByDeploymentIdsInputSchema.parse({
                deploymentIds: Array.from(
                    { length: 501 },
                    () => PROJECT_ID
                ),
            })
        ).toThrow()
        expect(
            fleetInternalReadsPreviewsByDeploymentIdsInputSchema.parse({
                deploymentIds: [PROJECT_ID],
            }).deploymentIds
        ).toEqual([PROJECT_ID])
    })

    it('parses a deployment rule and coerces timestamps', () => {
        const parsed = fleetInternalReadsDeploymentRuleSchema.parse(rule)
        expect(parsed.createdAt).toBeInstanceOf(Date)
        expect(parsed.updatedAt).toBeInstanceOf(Date)
        expect(parsed.event).toBe('push')
    })

    it('requires a uuid project id', () => {
        expect(() =>
            fleetInternalReadsDeploymentRulesByProjectInputSchema.parse({
                projectId: 'not-a-uuid',
            })
        ).toThrow()
        expect(
            fleetInternalReadsDeploymentRulesByProjectInputSchema.parse({
                projectId: PROJECT_ID,
            }).projectId
        ).toBe(PROJECT_ID)
    })

    it('bounds id and resource-key lists to 500', () => {
        expect(() =>
            fleetInternalReadsDeploymentRulesByIdsInputSchema.parse({
                ids: Array.from({ length: 501 }, () => RULE_ID),
            })
        ).toThrow()
        expect(() =>
            fleetInternalReadsResourceOwnershipInputSchema.parse({
                resourceKind: 'deployment',
                resourceKeys: Array.from({ length: 501 }, () => RULE_ID),
            })
        ).toThrow()
        expect(
            fleetInternalReadsResourceOwnershipInputSchema.parse({
                resourceKind: 'deployment',
                resourceKeys: Array.from(
                    { length: 500 },
                    (_, index) => `${RULE_ID}-${String(index)}`
                ),
            }).resourceKeys
        ).toHaveLength(500)
        expect(
            fleetInternalReadsResourceOwnershipInputSchema.parse({
                resourceKind: 'deployment',
                resourceKeys: [RULE_ID],
            })
        ).toEqual({
            resourceKind: 'deployment',
            resourceKeys: [RULE_ID],
        })
    })

    it('allows registry filters and rejects an empty host', () => {
        expect(
            fleetInternalReadsRegistryCredentialsInputSchema.parse({
                host: 'ghcr.io',
                activeOnly: true,
            })
        ).toEqual({ host: 'ghcr.io', activeOnly: true })
        expect(() =>
            fleetInternalReadsRegistryCredentialsInputSchema.parse({
                host: '',
            })
        ).toThrow()
    })

    it('maps providerAppId on github app credentials', () => {
        const parsed = fleetInternalReadsGithubAppSchema.parse({
            id: RULE_ID,
            providerAppId: RULE_ID,
            appId: '123',
            privateKey: 'key',
            clientId: 'client',
            clientSecret: 'secret',
            webhookSecret: 'webhook',
            installationId: null,
            isActive: true,
        })
        expect(parsed.providerAppId).toBe(RULE_ID)
    })
})
