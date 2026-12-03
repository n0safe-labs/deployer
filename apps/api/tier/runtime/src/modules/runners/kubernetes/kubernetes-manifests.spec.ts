import { describe, expect, it } from 'vitest'

import {
    buildKubernetesManifests,
    kubernetesLabelValue,
    kubernetesName,
    kubernetesResources,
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
