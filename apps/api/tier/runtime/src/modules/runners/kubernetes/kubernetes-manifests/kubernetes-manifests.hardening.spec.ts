import { describe, expect, it } from 'vitest'

import { buildWorkloadHardening } from '../../base/workload-hardening'

import { buildKubernetesManifests } from './kubernetes-manifests'

describe('Kubernetes manifests hardening + runtime door', () => {
    const input = {
        name: 'deployer-web-prod',
        namespace: 'workloads',
        image: 'ghcr.io/acme/web:1',
        replicas: 2,
        port: 3000,
        labels: { 'deployer.service_id': 'svc-1' },
        hardening: buildWorkloadHardening(),
        runtimeDoor: {
            hostPath: '/var/lib/deployer/node-agent/runtime',
            socketPath: '/run/deployer-runtime/runtime.sock',
            uid: 1001,
            gid: 1001,
        },
    }

    it('emits securityContext, bounded ephemeral storage, tmpfs and hostPath runtime mount', () => {
        const manifests = buildKubernetesManifests(input)
        const spec = manifests.deployment.spec as Record<string, unknown>
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        const container = (podSpec.containers as Record<string, unknown>[])[0]!
        expect(podSpec.securityContext).toMatchObject({
            runAsNonRoot: true,
            runAsUser: 1001,
            runAsGroup: 1001,
            fsGroup: 1001,
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(container.securityContext).toMatchObject({
            runAsNonRoot: true,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(container.resources).toMatchObject({
            requests: { 'ephemeral-storage': '10Gi' },
            limits: { 'ephemeral-storage': '10Gi' },
        })
        expect(container.volumeMounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'deployer-runtime',
                    mountPath: '/run/deployer-runtime',
                }),
                expect.objectContaining({ mountPath: '/tmp' }),
            ])
        )
        expect(podSpec.volumes).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'deployer-runtime',
                    hostPath: {
                        path: '/var/lib/deployer/node-agent/runtime',
                        type: 'Directory',
                    },
                }),
            ])
        )
        expect(manifests.networkPolicy).toMatchObject({
            kind: 'NetworkPolicy',
            metadata: { namespace: 'workloads' },
        })
        expect(manifests.podDisruptionBudget).toMatchObject({
            kind: 'PodDisruptionBudget',
            spec: { minAvailable: 1 },
        })
        expect(manifests.runtimeDoor?.daemonSet).toMatchObject({
            kind: 'DaemonSet',
        })
        expect(manifests.runtimeDoor?.configMap).toMatchObject({
            kind: 'ConfigMap',
        })
    })
})
