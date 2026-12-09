import { describe, expect, it } from 'vitest'

import {
    kubernetesRuntimeRunnerOptionsSchema,
    runtimeRunnerOptionsSchema,
} from '../entities/deployment/runtime-runner-options.schema'

/**
 * B05: the runner options are sealed and strict at the queue boundary, so the
 * region plan and the Kubernetes cluster fields must survive the parse — a
 * stripped key is a deployment that silently runs somewhere else.
 */
describe('runtime runner options — B05 placement and Kubernetes fields', () => {
    it('keeps the regions and the failover flag on a runner member', () => {
        const parsed = runtimeRunnerOptionsSchema.safeParse({
            runner: 'swarm',
            placement: {
                constraints: ['node.labels.deployer.region == eu-west'],
                regions: ['eu-west', 'us-east'],
                allowCrossRegionFailover: true,
            },
        })

        expect(parsed.success).toBe(true)
        expect(parsed.success ? parsed.data.placement : null).toEqual({
            constraints: ['node.labels.deployer.region == eu-west'],
            regions: ['eu-west', 'us-east'],
            allowCrossRegionFailover: true,
        })
    })

    it('keeps the region placement on every runner kind', () => {
        for (const runner of [
            'docker',
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'swarm',
            'kubernetes',
            'nomad',
        ] as const) {
            const parsed = runtimeRunnerOptionsSchema.safeParse({
                runner,
                placement: {
                    constraints: [],
                    regions: ['eu-west'],
                },
            })
            expect(parsed.success, runner).toBe(true)
        }
    })

    it('keeps the Kubernetes advanced fields instead of stripping them', () => {
        const parsed = kubernetesRuntimeRunnerOptionsSchema.safeParse({
            runner: 'kubernetes',
            kubernetes: {
                namespace: 'workloads',
                deploymentName: 'web',
                serviceAccountName: 'deployer',
                clusterId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
                ingress: {
                    host: 'app.example.com',
                    className: 'nginx',
                    tlsSecretName: 'app-tls',
                    scheme: 'https',
                },
                gateway: {
                    name: 'public',
                    namespace: 'gateway',
                    host: 'app.example.com',
                },
                storage: [
                    {
                        name: 'data',
                        size: '1Gi',
                        storageClassName: 'fast',
                        mountPath: '/data',
                    },
                ],
                storageClass: 'fast',
                secretRefs: ['registry'],
                autoscaling: {
                    minReplicas: 1,
                    maxReplicas: 4,
                    targetCpuUtilization: 70,
                },
            },
        })

        expect(parsed.success).toBe(true)
        expect(parsed.success ? parsed.data.kubernetes?.clusterId : null).toBe(
            '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
        )
    })

    it('still refuses an out-of-range autoscaling CPU target', () => {
        const parsed = kubernetesRuntimeRunnerOptionsSchema.safeParse({
            runner: 'kubernetes',
            kubernetes: {
                autoscaling: { maxReplicas: 2, targetCpuUtilization: 101 },
            },
        })

        expect(parsed.success).toBe(false)
    })
})
