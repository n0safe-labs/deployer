import { describe, expect, it } from 'vitest'

import {
    buildProjectSnapshot,
    diffProjectSnapshots,
    isProjectSnapshotDocument,
    previewProjectSnapshotRestore,
    projectSnapshotHash,
    projectSnapshotRedactedPaths,
    type ProjectSnapshotSourceData,
} from './project-snapshot'
import { isRedacted, restoreWithRedaction } from './config-snapshot'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'

function source(): ProjectSnapshotSourceData {
    return {
        project: {
            id: PROJECT_ID,
            organizationId: 'org-a',
            name: 'Acme',
            description: 'Old project',
            baseDomain: 'acme.example.com',
            network: { dnsProviderId: 'cloudflare' },
            settings: {
                defaultEnvironmentVariables: { API_KEY: 'live-secret' },
                webhookSecret: 'whsec_live',
            },
            ownerId: 'owner-1',
            planId: 'free',
            metadata: null,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-01T00:00:00Z'),
        },
        groups: [
            {
                id: 'g-root',
                organizationId: 'org-a',
                parentId: null,
                ownerId: 'owner-1',
                name: 'Acme',
                slug: 'acme',
                description: null,
                projectId: PROJECT_ID,
                reserved: false,
                version: 1,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        groupSettings: [
            {
                id: 'gs-1',
                groupId: 'g-root',
                key: 'runtimeImage',
                value: { image: 'node:20' },
                enforced: false,
                envKind: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
            {
                id: 'gs-secret',
                groupId: 'g-root',
                key: 'webhookSecret',
                value: 'super-secret',
                enforced: true,
                envKind: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        groupDependencies: [],
        environments: [
            {
                id: 'env-1',
                organizationId: 'org-a',
                name: 'production',
                slug: 'production',
                description: 'Prod',
                type: 'production',
                kind: 'stable',
                rules: null,
                trigger: null,
                status: 'done',
                templateId: null,
                projectId: PROJECT_ID,
                domainConfig: null,
                networkConfig: null,
                deploymentConfig: null,
                resourceLimits: null,
                previewSettings: { autoCleanupEnabled: true },
                metadata: null,
                isActive: true,
                pausedAt: null,
                pausedBy: null,
                pausedStatus: null,
                createdBy: 'owner-1',
                createdAt: new Date(),
                updatedAt: new Date(),
            } as never,
        ],
        serviceEnvironments: [],
        environmentVariables: [
            {
                id: 'var-1',
                organizationId: 'org-a',
                environmentId: 'env-1',
                serviceId: null,
                key: 'PUBLIC_FLAG',
                value: 'on',
                isSecret: false,
                previewValue: null,
                isPreview: false,
                description: null,
                category: null,
                isDynamic: false,
                template: null,
                resolutionStatus: 'resolved',
                resolvedValue: null,
                resolutionError: null,
                lastResolved: null,
                secretVersion: 1,
                previousValue: null,
                previousVersion: null,
                rotatedAt: null,
                references: [],
                createdBy: 'owner-1',
                createdAt: new Date(),
                updatedAt: new Date(),
            },
            {
                id: 'var-secret',
                organizationId: 'org-a',
                environmentId: 'env-1',
                serviceId: null,
                key: 'DB_PASSWORD',
                value: 'db-live-secret',
                isSecret: true,
                previewValue: 'preview-live-secret',
                isPreview: true,
                description: null,
                category: null,
                isDynamic: false,
                template: null,
                resolutionStatus: 'resolved',
                resolvedValue: null,
                resolutionError: null,
                lastResolved: null,
                secretVersion: 1,
                previousValue: null,
                previousVersion: null,
                rotatedAt: null,
                references: [],
                createdBy: 'owner-1',
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        services: [
            {
                id: 'svc-1',
                organizationId: 'org-a',
                projectId: PROJECT_ID,
                groupId: 'g-root',
                name: 'api',
                description: 'API',
                type: 'application',
                providerId: 'github',
                providerConfig: { repository: 'acme/api' },
                builderId: 'dockerfile',
                builderConfig: { dockerfile: 'Dockerfile' },
                port: 3000,
                processes: null,
                portMappings: null,
                sidecars: null,
                configFiles: null,
                environmentVariables: {
                    API_KEY: 'svc-live-secret',
                    PUBLIC: 'old',
                },
                secretEnvironmentVariables: ['API_KEY'],
                environmentVariableScopes: null,
                environmentVariablesAudit: null,
                resourceLimits: null,
                replicas: 1,
                restartPolicy: null,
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
                deploymentRetention: null,
                traefikConfig: null,
                customDomains: null,
                network: null,
                implementsContract: null,
                preview: { backendResolution: { mode: 'shared' } },
                isActive: true,
                state: 'active',
                revision: 1,
                setup: null,
                createdBy: 'owner-1',
                metadata: null,
                parentId: null,
                parentPath: null,
                depth: 0,
                deployHookTokenHash: null,
                deployHookTokenPrefix: null,
                deployHookRotatedAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            } as never,
        ],
        serviceDependencies: [],
        serviceReleasePolicies: [
            {
                id: 'rp-1',
                serviceId: 'svc-1',
                policy: {
                    trigger: { mode: 'push' },
                    webhooks: [{ id: 'hook', secret: 'release-secret' }],
                },
                version: 1,
                updatedBy: 'owner-1',
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        serviceSettings: [],
        projectDomains: [
            {
                id: 'dom-1',
                projectId: PROJECT_ID,
                domain: 'api.acme.example.com',
                verificationStatus: 'verified',
                verificationMethod: 'txt_record',
                verificationToken: 'verify-secret-token',
                dnsRecordChecked: true,
                lastVerificationAttempt: null,
                verifiedAt: null,
                allowedSubdomains: ['api'],
                isPrimary: true,
                createdAt: new Date(),
                updatedAt: new Date(),
                metadata: {},
            },
        ],
        serviceDomainMappings: [],
    }
}

describe('project-wide snapshot (I05-5)', () => {
    it('captures every section in canonical keyed form with deterministic hash', () => {
        const snapshot = buildProjectSnapshot(source())
        const same = buildProjectSnapshot(source())
        expect(snapshot.version).toBe(1)
        expect(Object.keys(snapshot.services)).toEqual(['svc-1'])
        expect(Object.keys(snapshot.environments)).toEqual(['env-1'])
        expect(Object.keys(snapshot.groups)).toEqual(['g-root'])
        expect(snapshot.previews.serviceTemplates).toHaveProperty('svc-1')
        expect(snapshot.previews.environmentSettings).toHaveProperty('env-1')
        expect(snapshot.previews.variables).toHaveProperty('var-secret')
        expect(projectSnapshotHash(snapshot)).toBe(projectSnapshotHash(same))
        expect(isProjectSnapshotDocument(snapshot)).toBe(true)
        expect(isProjectSnapshotDocument({ version: 2 })).toBe(false)
    })

    it('never stores raw secrets in the snapshot JSON', () => {
        const snapshot = buildProjectSnapshot(source())
        const json = JSON.stringify(snapshot)
        for (const secret of [
            'live-secret',
            'whsec_live',
            'super-secret',
            'db-live-secret',
            'preview-live-secret',
            'svc-live-secret',
            'release-secret',
            'verify-secret-token',
        ]) {
            expect(json).not.toContain(secret)
        }
        const redacted = projectSnapshotRedactedPaths(snapshot)
        expect(redacted).toContain(
            'services.svc-1.environmentVariables.API_KEY'
        )
        expect(redacted).toContain('environmentVariables.var-secret.value')
        expect(redacted).toContain('previews.variables.var-secret.previewValue')
        expect(redacted).toContain('groupSettings.gs-secret.value')
        // Non-secret env value stays readable.
        expect(
            (
                snapshot.services['svc-1'] as {
                    environmentVariables: Record<string, string>
                }
            ).environmentVariables.PUBLIC
        ).toBe('old')
    })

    it('diffs by section and keeps secret changes redacted', () => {
        const before = buildProjectSnapshot(source())
        const live = source()
        ;(live.project as { name: string }).name = 'Acme 2'
        ;(
            live.services[0] as {
                environmentVariables: Record<string, string>
            }
        ).environmentVariables.PUBLIC = 'new'
        ;(
            live.services[0] as {
                environmentVariables: Record<string, string>
            }
        ).environmentVariables.API_KEY = 'rotated-secret'
        const after = buildProjectSnapshot(live)

        const diff = diffProjectSnapshots(before, after)
        const paths = diff.changes.map((change) => change.path)
        expect(paths).toContain('project.name')
        expect(paths).toContain('services.svc-1.environmentVariables.PUBLIC')
        expect(paths).toContain('services.svc-1.environmentVariables.API_KEY')
        expect(diff.sectionCounts.project).toBe(1)
        expect(diff.sectionCounts.services).toBe(2)
        const secretChange = diff.changes.find(
            (change) =>
                change.path === 'services.svc-1.environmentVariables.API_KEY'
        )
        expect(secretChange?.redacted).toBe(true)
        expect(secretChange?.before).toBeNull()
        expect(JSON.stringify(diff.changes)).not.toContain('rotated-secret')

        const preview = previewProjectSnapshotRestore(before, after)
        expect(preview.skippedSecrets).toContain(
            'services.svc-1.environmentVariables.API_KEY'
        )
        expect(preview.unchanged).toBe(false)
        expect(preview.keys.map((key) => key.key)).toEqual(paths)
        expect(previewProjectSnapshotRestore(before, before).unchanged).toBe(
            true
        )
    })

    it('restores readable values while leaving redacted leaves at the live value', () => {
        const snapshot = buildProjectSnapshot(source())
        const target = snapshot.services['svc-1'] as {
            description: string
            environmentVariables: Record<string, string>
        }
        const liveCurrent = {
            description: 'changed-live',
            environmentVariables: {
                API_KEY: 'rotated-live-secret',
                PUBLIC: 'changed-public',
            },
        }
        const restored = restoreWithRedaction(target, liveCurrent) as {
            description: string
            environmentVariables: Record<string, string>
        }
        expect(restored.description).toBe('API')
        expect(restored.environmentVariables.PUBLIC).toBe('old')
        expect(restored.environmentVariables.API_KEY).toBe(
            'rotated-live-secret'
        )
        expect(isRedacted(target.environmentVariables.API_KEY)).toBe(true)
    })
})
