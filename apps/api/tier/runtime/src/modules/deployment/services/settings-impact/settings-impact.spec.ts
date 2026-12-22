import { describe, expect, it } from 'vitest'

import { resolveDeploymentRequest } from '../deployment-request-resolution/deployment-request-resolution'

import { planSettingsImpact, resolveDeploymentDryRun } from './settings-impact'

import type { SavedServiceConfig } from '../deployment-request-resolution/deployment-request-resolution'

const service = (
    overrides: Partial<SavedServiceConfig> = {}
): SavedServiceConfig => ({
    providerId: 'github',
    providerConfig: {
        dockerfilePath: 'Dockerfile',
        sourceUrl: 'https://github.com/acme/api',
        branch: 'main',
    },
    builderId: 'dockerfile',
    builderConfig: { startCommand: 'node index.js' },
    port: 3000,
    healthCheckPath: '/healthz',
    healthCheckInterval: 30,
    healthCheckTimeout: 5,
    healthCheckRetries: 3,
    environmentVariables: { NODE_ENV: 'production', TOKEN: 'secret' },
    secretEnvironmentVariables: ['TOKEN'],
    environmentVariableScopes: {},
    resourceLimits: { cpu: '1', memory: '512MiB' },
    replicas: 2,
    restartPolicy: { condition: 'on-failure', maxAttempts: 3 },
    metadata: null,
    processes: [],
    portMappings: [],
    ...overrides,
})

const severities = (patch: {
    set: Record<string, unknown>
    unset?: string[]
}) =>
    planSettingsImpact({
        service: service(),
        set: patch.set,
        unset: patch.unset ?? [],
    }).items.map((item) => item.severity)

describe('planSettingsImpact', () => {
    it('reports a replicas change as a scale', () => {
        expect(severities({ set: { 'runtime.replicas': 3 } })).toEqual([
            'scale',
        ])
    })

    it('reports a CPU change as a rollout from the resolved runner options', () => {
        expect(severities({ set: { 'runtime.cpuCores': 2 } })).toContain(
            'rollout'
        )
    })

    it('reports a health-path change as a rollout', () => {
        expect(
            severities({ set: { 'runtime.health.path': '/ready' } })
        ).toContain('rollout')
    })

    it('reports no workload change for a Dockerfile path (the build is not the workload)', () => {
        expect(
            severities({
                set: { 'build.dockerfilePath': 'docker/Dockerfile.web' },
            })
        ).toEqual(['noop'])
    })

    it('never claims an image change it cannot see', () => {
        const before = planSettingsImpact({
            service: service(),
            set: { 'runtime.startCommand': 'node index.js' },
            unset: [],
        })

        expect(before.after.image).toBeNull()
    })

    it('reports a probe-shape change as a rollout', () => {
        expect(
            severities({ set: { 'runtime.health.method': 'HEAD' } })
        ).toContain('rollout')
        expect(
            severities({ set: { 'runtime.health.expectedStatus': 204 } })
        ).toContain('rollout')
    })

    it('reports an update-shape change as a release, not a rollout', () => {
        const report = planSettingsImpact({
            service: service(),
            set: { 'runtime.update.parallelism': 3 },
            unset: [],
        })

        expect(report.items.map((item) => item.severity)).toEqual(['release'])
    })

    it('reports a placement change as a rollout', () => {
        expect(
            severities({
                set: {
                    'runtime.placement.constraints': [
                        {
                            key: 'node.labels.zone',
                            operator: 'eq',
                            value: 'eu-west',
                        },
                    ],
                },
            })
        ).toContain('rollout')
    })

    it('reports a primary-port change as a rollout', () => {
        expect(severities({ set: { 'runtime.port': 8080 } })).toContain(
            'rollout'
        )
    })

    it('reports an added volume as a rollout', () => {
        expect(
            severities({
                set: {
                    'runtime.volumes': [
                        {
                            kind: 'volume',
                            source: 'uploads',
                            target: '/data',
                        },
                    ],
                },
            })
        ).toContain('rollout')
    })

    it('ignores a wrong-typed value instead of inventing a change', () => {
        expect(severities({ set: { 'runtime.replicas': 'three' } })).toEqual([
            'noop',
        ])
    })
})

describe('resolveDeploymentDryRun', () => {
    const NOW = new Date('2026-12-08T10:00:00.000Z')

    function dryRun() {
        const resolved = resolveDeploymentRequest({
            service: service(),
            environment: 'production',
        })
        return resolveDeploymentDryRun({
            serviceId: '11111111-1111-4111-8111-111111111111',
            service: service(),
            settings: resolved,
            environment: {
                id: '22222222-2222-4222-8222-222222222222',
                name: 'production',
                type: 'production',
                kind: 'stable',
            },
            effectiveEnvironment: {
                NODE_ENV: 'production',
                TOKEN: 'super-secret',
            },
            live: {
                id: '33333333-3333-4333-8333-333333333333',
                containerImage: 'ghcr.io/acme/api:old',
                imageDigest: `sha256:${'a'.repeat(64)}`,
                effectiveConfig: { runtime: { replicas: 2 } },
                environmentVariables: { NODE_ENV: { hash: 'old-hash' } },
            },
            routes: [
                {
                    host: 'api.example.com',
                    basePath: null,
                    primary: true,
                    ssl: true,
                },
            ],
            verdicts: {
                approval: {
                    required: true,
                    approvers: 2,
                    satisfiable: true,
                    problem: null,
                    sources: ['environment'],
                    allowList: ['owner-1'],
                },
                freeze: {
                    decision: 'allow',
                    source: null,
                    window: null,
                    reason: null,
                    until: null,
                },
                scan: {
                    enabled: true,
                    threshold: 'high',
                    failOnScannerError: true,
                    verdict: 'block',
                    reason: null,
                    lastScan: null,
                },
            },
            now: NOW,
        })
    }

    it('resolves every fact a release screen needs, without writing', () => {
        const result = dryRun()

        expect(result.writes).toBe(false)
        expect(result.source).toMatchObject({
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/api',
            ref: 'main',
            refKind: 'branch',
        })
        expect(result.runner).toMatchObject({
            builder: 'dockerfile',
            runner: 'dockerfile',
            replicas: 2,
        })
        expect(result.ports).toContainEqual({
            container: 3000,
            protocol: 'tcp',
        })
        expect(result.routes).toEqual([
            {
                host: 'api.example.com',
                basePath: null,
                primary: true,
                ssl: true,
            },
        ])
        expect(result.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', masked: false },
            { key: 'TOKEN', value: '***', masked: true },
        ])
        expect(result.verdicts.approval.allowList).toEqual(['owner-1'])
        expect(result.verdicts.freeze.decision).toBe('allow')
        expect(result.verdicts.scan.verdict).toBe('block')
        expect(result.generatedAt).toBe(NOW.toISOString())
    })

    it('reports an image digest only when the release names that exact image', () => {
        // A git source builds a NEW image; the live release's image is not it.
        expect(dryRun().image).toMatchObject({
            reference: null,
            digest: null,
            resolved: false,
        })

        const imageService = service({
            providerId: 'container-registry',
            providerConfig: { image: 'ghcr.io/acme/api:old' },
        })
        const imageSettings = resolveDeploymentRequest({
            service: imageService,
            environment: 'production',
        })
        const resolved = resolveDeploymentDryRun({
            serviceId: '11111111-1111-4111-8111-111111111111',
            service: imageService,
            settings: imageSettings,
            environment: null,
            effectiveEnvironment: null,
            live: {
                id: '33333333-3333-4333-8333-333333333333',
                containerImage: 'ghcr.io/acme/api:old',
                imageDigest: `sha256:${'a'.repeat(64)}`,
                effectiveConfig: {},
                environmentVariables: {},
            },
            routes: [],
            verdicts: {
                approval: {
                    required: false,
                    approvers: 0,
                    satisfiable: true,
                    problem: null,
                    sources: [],
                    allowList: [],
                },
                freeze: {
                    decision: 'allow',
                    source: null,
                    window: null,
                    reason: null,
                    until: null,
                },
                scan: {
                    enabled: false,
                    threshold: 'high',
                    failOnScannerError: true,
                    verdict: 'disabled',
                    reason: null,
                    lastScan: null,
                },
            },
            now: NOW,
        })
        expect(resolved.image).toMatchObject({
            reference: 'ghcr.io/acme/api:old',
            digest: `sha256:${'a'.repeat(64)}`,
            resolved: true,
        })
        const withoutLive = resolveDeploymentDryRun({
            serviceId: '11111111-1111-4111-8111-111111111111',
            service: imageService,
            settings: imageSettings,
            environment: null,
            effectiveEnvironment: null,
            live: null,
            routes: [],
            verdicts: {
                approval: {
                    required: false,
                    approvers: 0,
                    satisfiable: true,
                    problem: null,
                    sources: [],
                    allowList: [],
                },
                freeze: {
                    decision: 'allow',
                    source: null,
                    window: null,
                    reason: null,
                    until: null,
                },
                scan: {
                    enabled: false,
                    threshold: 'high',
                    failOnScannerError: true,
                    verdict: 'disabled',
                    reason: null,
                    lastScan: null,
                },
            },
            now: NOW,
        })
        expect(withoutLive.image.reference).toBe('ghcr.io/acme/api:old')
        expect(withoutLive.image.resolved).toBe(false)
        expect(withoutLive.image.digest).toBeNull()
        expect(withoutLive.image.reason).toMatch(/No successful release/)
        expect(withoutLive.diff.previousReleaseId).toBeNull()
    })
})
