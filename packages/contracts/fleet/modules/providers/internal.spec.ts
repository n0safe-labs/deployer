import { describe, expect, it } from 'vitest'

import {
    fleetDeploymentRuleImportInputSchema,
    fleetDeploymentRuleImportOutputSchema,
    fleetDeploymentRuleImportSchema,
    fleetInternalContract,
    fleetInternalCreateDeploymentRuleInputSchema,
    fleetInternalCreateRegistryCredentialInputSchema,
    fleetInternalIngressCreateServiceConfigurationInputSchema,
    fleetInternalIngressDeleteServiceConfigsInputSchema,
    fleetInternalIngressSyncServiceConfigurationInputSchema,
    fleetInternalPreviewTouchAccessInputSchema,
    fleetInternalUpdateDeploymentRuleInputSchema,
    providersContract,
} from './index'

const PROJECT_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

const rule = {
    name: 'production',
    description: null,
    priority: 1,
    isActive: true,
    event: 'push',
    branchPattern: 'main',
    tagPattern: null,
    pathConditions: { include: ['apps/**'], requireAll: true },
    customCondition: null,
    action: 'deploy',
    deploymentStrategy: 'standard',
    customStrategyScript: null,
    bypassCache: false,
} as const

describe('fleet internal contract', () => {
    it('parses a deployment rule import input', () => {
        const parsed = fleetDeploymentRuleImportInputSchema.parse({
            projectId: PROJECT_ID,
            rules: [rule],
        })

        expect(parsed.rules).toHaveLength(1)
        expect(parsed.rules[0]?.name).toBe('production')
    })

    it('parses the import output', () => {
        expect(
            fleetDeploymentRuleImportOutputSchema.parse({ imported: 1 })
        ).toEqual({ imported: 1 })
    })

    it('rejects an empty rule list', () => {
        expect(() =>
            fleetDeploymentRuleImportInputSchema.parse({
                projectId: PROJECT_ID,
                rules: [],
            })
        ).toThrow()
    })

    it('rejects an unknown deployment strategy', () => {
        expect(() =>
            fleetDeploymentRuleImportSchema.parse({
                ...rule,
                deploymentStrategy: 'rainbow',
            })
        ).toThrow()
    })

    it('rejects an unknown event', () => {
        expect(() =>
            fleetDeploymentRuleImportSchema.parse({ ...rule, event: 'banana' })
        ).toThrow()
    })

    it('accepts transfer event kinds and long description', () => {
        expect(
            fleetDeploymentRuleImportSchema.parse({
                ...rule,
                name: 'n'.repeat(200),
                description: 'd'.repeat(2000),
                event: 'schedule',
            }).event
        ).toBe('schedule')
        expect(
            fleetDeploymentRuleImportSchema.parse({
                ...rule,
                event: 'manual',
            }).event
        ).toBe('manual')
    })

    it('exposes exactly the peer deployment rule import and internal writes', () => {
        expect(Object.keys(fleetInternalContract)).toEqual([
            'importDeploymentRules',
            'createDeploymentRule',
            'updateDeploymentRule',
            'deleteDeploymentRule',
            'previewReattachDeployments',
            'previewTouchAccess',
            'previewDeactivateByFullDomain',
            'createRegistryCredential',
            'updateRegistryCredential',
            'ingressSyncServiceRoutes',
            'ingressProvisionTlsCertificate',
            'ingressCreateServiceConfiguration',
            'ingressSyncServiceConfiguration',
            'ingressHealthStatus',
            'ingressDeleteServiceConfigs',
        ])
    })

    it('parses deployment rule create and update inputs', () => {
        const created = fleetInternalCreateDeploymentRuleInputSchema.parse({
            projectId: PROJECT_ID,
            ...rule,
            releasePattern: 'v*',
            schedule: {
                kind: 'deploy',
                cron: '0 2 * * *',
                timezone: 'UTC',
                catchUp: 'skip',
            },
        })
        expect(created.schedule?.kind).toBe('deploy')

        const updated = fleetInternalUpdateDeploymentRuleInputSchema.parse({
            projectId: PROJECT_ID,
            ruleId: '4a2d2d3f-7e5b-4c2f-8b3f-2d3e4f5a6b7c',
            patch: { priority: 5, description: null },
        })
        expect(updated.patch.priority).toBe(5)
    })

    it('requires exactly one preview touch selector', () => {
        expect(() =>
            fleetInternalPreviewTouchAccessInputSchema.parse({})
        ).toThrow()
        expect(() =>
            fleetInternalPreviewTouchAccessInputSchema.parse({
                previewId: PROJECT_ID,
                host: 'preview.example.com',
            })
        ).toThrow()
        expect(
            fleetInternalPreviewTouchAccessInputSchema.parse({
                host: 'preview.example.com',
            }).host
        ).toBe('preview.example.com')
    })

    it('parses the registry credential create input', () => {
        expect(
            fleetInternalCreateRegistryCredentialInputSchema.parse({
                name: 'ghcr',
                host: 'ghcr.io',
                username: 'u',
                password: 'p',
                isActive: true,
            }).host
        ).toBe('ghcr.io')
    })

    it('parses the ingress service-configuration inputs', () => {
        expect(
            fleetInternalIngressCreateServiceConfigurationInputSchema.parse({
                serviceId: PROJECT_ID,
                domain: 'localhost',
                subdomain: 'svc-1',
                port: 80,
                sslEnabled: false,
                pathPrefix: '/',
                isActive: true,
            }).subdomain
        ).toBe('svc-1')
        expect(
            fleetInternalIngressSyncServiceConfigurationInputSchema.parse({
                serviceId: PROJECT_ID,
            }).serviceId
        ).toBe(PROJECT_ID)
        expect(
            fleetInternalIngressDeleteServiceConfigsInputSchema.parse({
                serviceId: PROJECT_ID,
            }).serviceId
        ).toBe(PROJECT_ID)
    })

    it('pins every internal write route under the fleet internal prefix', () => {
        const operations = [
            'createDeploymentRule',
            'updateDeploymentRule',
            'deleteDeploymentRule',
            'previewReattachDeployments',
            'previewTouchAccess',
            'previewDeactivateByFullDomain',
            'createRegistryCredential',
            'updateRegistryCredential',
            'ingressSyncServiceRoutes',
            'ingressProvisionTlsCertificate',
            'ingressCreateServiceConfiguration',
            'ingressSyncServiceConfiguration',
            'ingressHealthStatus',
            'ingressDeleteServiceConfigs',
        ] as const
        for (const op of operations) {
            const meta = (
                fleetInternalContract[op] as unknown as {
                    '~orpc': {
                        meta: {
                            '~openapi'?: {
                                prefix?: string
                                path?: string
                                method?: string
                            }
                        }
                    }
                }
            )['~orpc'].meta['~openapi']
            expect(meta?.prefix, op).toBe('/internal/fleet')
            expect(meta?.method, op).toBe('POST')
            expect(meta?.path, op).toBeTruthy()
        }
    })

    it('pins the internal write routes under the fleet internal prefix', () => {
        const meta = (
            fleetInternalContract.createDeploymentRule as unknown as {
                '~orpc': {
                    meta: { '~openapi'?: { prefix?: string; path?: string; method?: string } }
                }
            }
        )['~orpc'].meta['~openapi']
        expect(meta?.prefix).toBe('/internal/fleet')
        expect(meta?.method).toBe('POST')
        expect(meta?.path).toBe('/deployment-rules')
    })

    it('keeps the peer import off the public providers router', () => {
        expect(providersContract).not.toHaveProperty('importDeploymentRules')
    })
})
