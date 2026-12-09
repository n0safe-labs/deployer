import { describe, expect, it } from 'vitest'

import {
    buildKubernetesManifests,
    kubernetesLabelValue,
    kubernetesName,
    kubernetesResources,
    kubernetesRouteUrl,
    kubernetesSafeLabels,
    kubernetesServiceUrl,
} from './kubernetes-manifests'

const baseInput = {
    name: 'deployer-service-production',
    namespace: 'deployer',
    image: 'ghcr.io/acme/web:1.2.3',
    replicas: 2,
    port: 3000,
    labels: {
        'deployer.managed': 'true',
        'deployer.service_id': 'service-1',
        'deployer.runtime_runner': 'kubernetes',
    },
}

function deploymentSpec(
    manifests: ReturnType<typeof buildKubernetesManifests>
) {
    const spec = manifests.deployment.spec
    return spec as Record<string, unknown>
}

describe('buildKubernetesManifests', () => {
    it('builds a Deployment + Service with image, command, args, env, port and replicas', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            env: { Z_VAR: 'last', A_VAR: 'first' },
            command: ['/bin/sh', '-c'],
            args: ['node server.js'],
        })
        const spec = deploymentSpec(manifests)
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        const containers = podSpec.containers as Record<string, unknown>[]

        expect(manifests.deployment).toMatchObject({
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            metadata: {
                name: 'deployer-service-production',
                namespace: 'deployer',
            },
        })
        expect(spec.replicas).toBe(2)
        expect(containers).toHaveLength(1)
        expect(containers[0]).toMatchObject({
            name: 'app',
            image: 'ghcr.io/acme/web:1.2.3',
            imagePullPolicy: 'Always',
            command: ['/bin/sh', '-c'],
            args: ['node server.js'],
            env: [
                { name: 'A_VAR', value: 'first' },
                { name: 'Z_VAR', value: 'last' },
            ],
            ports: [{ name: 'http', containerPort: 3000, protocol: 'TCP' }],
        })
        expect(manifests.service).toMatchObject({
            apiVersion: 'v1',
            kind: 'Service',
            spec: {
                type: 'ClusterIP',
                ports: [
                    {
                        name: 'http',
                        protocol: 'TCP',
                        port: 3000,
                        targetPort: 3000,
                    },
                ],
            },
        })
        expect(
            (manifests.service.spec as Record<string, unknown>).selector
        ).toEqual(manifests.selector)
        expect(podSpec.serviceAccountName).toBeUndefined()
    })

    it('maps requests from reservations and limits from the caps', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            resources: {
                cpuShares: 0.5,
                cpuReservationShares: 0.25,
                memoryLimitBytes: 268_435_456,
                memoryReservationBytes: 134_217_728,
            },
        })
        const spec = deploymentSpec(manifests)
        const template = spec.template as Record<string, unknown>
        const container = (
            (template.spec as Record<string, unknown>).containers as Record<
                string,
                unknown
            >[]
        )[0]

        expect(container?.resources).toEqual({
            requests: { cpu: '250m', memory: '128Mi' },
            limits: { cpu: '500m', memory: '256Mi' },
        })
    })

    it('omits resources when none are configured', () => {
        const manifests = buildKubernetesManifests(baseInput)
        expect(
            kubernetesResources({
                cpuShares: undefined,
                memoryLimitBytes: undefined,
            })
        ).toBeNull()
        const template = deploymentSpec(manifests).template as Record<
            string,
            unknown
        >
        const container = (
            (template.spec as Record<string, unknown>).containers as Record<
                string,
                unknown
            >[]
        )[0]
        expect(container).not.toHaveProperty('resources')
    })

    it('renders readiness and liveness probes from the saved health check shape', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            readinessProbe: {
                path: '/health',
                port: 3000,
                scheme: 'http',
                initialDelaySeconds: 5,
                periodSeconds: 30,
                timeoutSeconds: 10,
                failureThreshold: 3,
            },
            livenessProbe: {
                port: 3000,
                command: 'wget -q --spider http://127.0.0.1:3000/health',
                initialDelaySeconds: 15,
                periodSeconds: 30,
                timeoutSeconds: 10,
                failureThreshold: 3,
            },
        })
        const template = deploymentSpec(manifests).template as Record<
            string,
            unknown
        >
        const container = (
            (template.spec as Record<string, unknown>).containers as Record<
                string,
                unknown
            >[]
        )[0]!

        expect(container.readinessProbe).toEqual({
            httpGet: { path: '/health', port: 3000, scheme: 'http' },
            initialDelaySeconds: 5,
            periodSeconds: 30,
            timeoutSeconds: 10,
            successThreshold: 1,
            failureThreshold: 3,
        })
        expect(container.livenessProbe).toMatchObject({
            exec: {
                command: [
                    '/bin/sh',
                    '-c',
                    'wget -q --spider http://127.0.0.1:3000/health',
                ],
            },
            initialDelaySeconds: 15,
        })
        expect(container).not.toHaveProperty('readinessProbe.httpGet.method')
    })

    it('sets the service account and progress deadline', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            serviceAccountName: 'deployer-workloads',
            progressDeadlineSeconds: 120,
        })
        const spec = deploymentSpec(manifests)
        expect(spec.progressDeadlineSeconds).toBe(120)
        expect((spec.template as Record<string, unknown>).spec).toMatchObject({
            serviceAccountName: 'deployer-workloads',
        })
    })
})

describe('Kubernetes naming helpers', () => {
    it('normalizes a name to a DNS-1123 label', () => {
        expect(kubernetesName('Deployer_Web Production')).toBe(
            'deployer-web-production'
        )
        expect(kubernetesName('---')).toBe('app')
    })

    it('keeps label values valid and bounded', () => {
        expect(kubernetesLabelValue(' production ')).toBe('production')
        expect(kubernetesLabelValue('a'.repeat(100))?.length).toBe(63)
        expect(kubernetesLabelValue('***')).toBeNull()
    })

    it('drops labels Kubernetes would reject', () => {
        expect(
            kubernetesSafeLabels({
                'deployer.managed': 'true',
                'Bad Key': 'x',
                'deployer.long': 'y'.repeat(100),
                'deployer.empty': '  ',
            })
        ).toEqual({
            'deployer.managed': 'true',
            'deployer.long': 'y'.repeat(63),
        })
    })
})

describe('kubernetesServiceUrl', () => {
    it('defaults to the in-cluster Service DNS name and port', () => {
        expect(
            kubernetesServiceUrl({
                serviceName: 'web',
                namespace: 'deployer',
                port: 3000,
            })
        ).toBe('http://web.deployer.svc.cluster.local:3000')
    })

    it('uses the configured reachable base URL verbatim', () => {
        expect(
            kubernetesServiceUrl({
                serviceName: 'web',
                namespace: 'deployer',
                port: 3000,
                routeBaseUrl: 'https://apps.example.com',
            })
        ).toBe('https://apps.example.com')
    })
})

function containerOf(manifests: ReturnType<typeof buildKubernetesManifests>) {
    const spec = manifests.deployment.spec as Record<string, unknown>
    const template = spec.template as Record<string, unknown>
    const podSpec = template.spec as Record<string, unknown>
    return {
        podSpec,
        container: (podSpec.containers as Record<string, unknown>[])[0]!,
    }
}

describe('optional Kubernetes objects', () => {
    it('renders an Ingress with the Service backend and TLS host', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            ingress: {
                host: 'web.example.com',
                className: 'nginx',
                tlsSecretName: 'web-tls',
                scheme: 'https',
            },
        })

        expect(manifests.ingress).toMatchObject({
            apiVersion: 'networking.k8s.io/v1',
            kind: 'Ingress',
            metadata: {
                name: 'deployer-service-production',
                namespace: 'deployer',
            },
            spec: {
                ingressClassName: 'nginx',
                rules: [
                    {
                        host: 'web.example.com',
                        http: {
                            paths: [
                                {
                                    path: '/',
                                    pathType: 'Prefix',
                                    backend: {
                                        service: {
                                            name: 'deployer-service-production',
                                            port: { number: 3000 },
                                        },
                                    },
                                },
                            ],
                        },
                    },
                ],
                tls: [
                    {
                        hosts: ['web.example.com'],
                        secretName: 'web-tls',
                    },
                ],
            },
        })
        expect(manifests.httpRoute).toBeUndefined()
    })

    it('renders an HTTPRoute instead of an Ingress when a gateway is configured', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            ingress: { host: 'ignored.example.com', className: 'nginx' },
            gateway: {
                name: 'public-gateway',
                namespace: 'gateway-system',
                host: 'web.example.com',
            },
        })

        expect(manifests.ingress).toBeUndefined()
        expect(manifests.httpRoute).toMatchObject({
            apiVersion: 'gateway.networking.k8s.io/v1',
            kind: 'HTTPRoute',
            metadata: {
                name: 'deployer-service-production',
                namespace: 'deployer',
            },
            spec: {
                parentRefs: [
                    { name: 'public-gateway', namespace: 'gateway-system' },
                ],
                hostnames: ['web.example.com'],
                rules: [
                    {
                        matches: [{ path: { type: 'PathPrefix', value: '/' } }],
                        backendRefs: [
                            {
                                name: 'deployer-service-production',
                                port: 3000,
                            },
                        ],
                    },
                ],
            },
        })
    })

    it('renders one ReadWriteOnce PVC per storage entry and mounts it', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            storage: [
                {
                    name: 'data',
                    size: '10Gi',
                    storageClassName: 'fast',
                    mountPath: '/var/lib/data',
                },
            ],
        })

        expect(manifests.persistentVolumeClaims).toHaveLength(1)
        expect(manifests.persistentVolumeClaims?.[0]).toMatchObject({
            apiVersion: 'v1',
            kind: 'PersistentVolumeClaim',
            metadata: { name: 'data', namespace: 'deployer' },
            spec: {
                accessModes: ['ReadWriteOnce'],
                resources: { requests: { storage: '10Gi' } },
                storageClassName: 'fast',
                volumeMode: 'Filesystem',
            },
        })
        const { podSpec, container } = containerOf(manifests)
        expect(container.volumeMounts).toEqual([
            { name: 'data', mountPath: '/var/lib/data' },
        ])
        expect(podSpec.volumes).toEqual([
            { name: 'data', persistentVolumeClaim: { claimName: 'data' } },
        ])
    })

    it('renders a memory-backed emptyDir for a tmpfs mount', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            emptyDirs: [{ name: 'cache', mountPath: '/tmp/cache' }],
        })

        const { podSpec, container } = containerOf(manifests)
        expect(container.volumeMounts).toEqual([
            { name: 'cache', mountPath: '/tmp/cache' },
        ])
        expect(podSpec.volumes).toEqual([
            { name: 'cache', emptyDir: { medium: 'Memory' } },
        ])
        expect(manifests.persistentVolumeClaims).toBeUndefined()
    })

    it('renders an HPA only when maxReplicas exceeds minReplicas', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            autoscaling: {
                minReplicas: 2,
                maxReplicas: 6,
                targetCpuUtilization: 65,
            },
        })

        expect(manifests.horizontalPodAutoscaler).toMatchObject({
            apiVersion: 'autoscaling/v2',
            kind: 'HorizontalPodAutoscaler',
            metadata: {
                name: 'deployer-service-production',
                namespace: 'deployer',
            },
            spec: {
                scaleTargetRef: {
                    apiVersion: 'apps/v1',
                    kind: 'Deployment',
                    name: 'deployer-service-production',
                },
                minReplicas: 2,
                maxReplicas: 6,
                metrics: [
                    {
                        type: 'Resource',
                        resource: {
                            name: 'cpu',
                            target: {
                                type: 'Utilization',
                                averageUtilization: 65,
                            },
                        },
                    },
                ],
            },
        })
    })

    it('defaults the HPA CPU target to 70 and omits an HPA at a fixed replica count', () => {
        const autoscaled = buildKubernetesManifests({
            ...baseInput,
            autoscaling: { minReplicas: 1, maxReplicas: 4 },
        })
        expect(
            (
                (
                    (
                        autoscaled.horizontalPodAutoscaler?.spec as Record<
                            string,
                            unknown
                        >
                    ).metrics as Record<string, unknown>[]
                )[0] as Record<string, unknown>
            ).resource
        ).toEqual({
            name: 'cpu',
            target: { type: 'Utilization', averageUtilization: 70 },
        })

        const fixed = buildKubernetesManifests({
            ...baseInput,
            autoscaling: { minReplicas: 1, maxReplicas: 1 },
        })
        expect(fixed.horizontalPodAutoscaler).toBeUndefined()
    })

    it('injects secret refs with envFrom and never inline values', () => {
        const manifests = buildKubernetesManifests({
            ...baseInput,
            secretRefs: ['app-env', 'db-env'],
        })
        const { container } = containerOf(manifests)
        expect(container.envFrom).toEqual([
            { secretRef: { name: 'app-env' } },
            { secretRef: { name: 'db-env' } },
        ])
        expect(container.env).toBeUndefined()
    })
})

describe('kubernetesRouteUrl', () => {
    it('publishes the ingress host with its scheme', () => {
        expect(
            kubernetesRouteUrl({
                serviceName: 'web',
                namespace: 'deployer',
                port: 3000,
                ingress: { host: 'web.example.com', scheme: 'https' },
            })
        ).toEqual({
            url: 'https://web.example.com',
            reachability: 'public',
        })
    })

    it('publishes the route base URL as public', () => {
        expect(
            kubernetesRouteUrl({
                serviceName: 'web',
                namespace: 'deployer',
                port: 3000,
                routeBaseUrl: 'https://apps.example.com/',
            })
        ).toEqual({
            url: 'https://apps.example.com',
            reachability: 'public',
        })
    })

    it('reports the in-cluster Service URL as cluster-local', () => {
        expect(
            kubernetesRouteUrl({
                serviceName: 'web',
                namespace: 'deployer',
                port: 3000,
            })
        ).toEqual({
            url: 'http://web.deployer.svc.cluster.local:3000',
            reachability: 'cluster-local',
        })
    })
})
