import { describe, expect, it } from 'vitest'

import { planSettingsImpact } from './settings-impact'

import type { SavedServiceConfig } from './deployment-request-resolution'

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
