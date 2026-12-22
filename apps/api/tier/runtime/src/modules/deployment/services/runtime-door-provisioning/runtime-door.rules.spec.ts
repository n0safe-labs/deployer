import { describe, expect, it } from 'vitest'

import {
    RuntimeDoorDependencyMissing,
    RuntimeDoorProvisioningRefused,
} from './runtime-door-provisioning.errors'
import {
    assertOwnershipLabels,
    boundKubernetesNamespace,
    boundNomadNamespace,
    buildKubernetesDeploymentManifest,
    buildKubernetesPlacementJobManifest,
    buildKubernetesServiceManifest,
    buildNomadRuntimeJob,
    buildRuntimeNetworkPolicy,
    buildRuntimePodDisruptionBudget,
    decorateRuntimeDoorManifests,
    deriveRuntimeResourceName,
    nomadHostVolumeRefusal,
    parseIpv4Cidr,
    parseKubernetesResourceStatus,
    parseNomadRuntimeStatus,
    planKubernetesRuntimeDeployment,
    planNomadRuntimeDeployment,
    runtimeOwnershipLabels,
    runtimeSelectorLabels,
    sanitizeLabelValue,
    validateEgressPolicy,
    validateRuntimeDoorHostPath,
    type RuntimeDoorScope,
} from './runtime-door.rules'

function catchError(fn: () => unknown): unknown {
    try {
        fn()
    } catch (error) {
        return error
    }
    throw new Error('expected function to throw')
}

const scope: RuntimeDoorScope = {
    organizationId: 'org-1',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: '22222222-2222-4222-8222-222222222222',
    deploymentId: '11111111-1111-4111-8111-111111111111',
    environment: 'production',
    workloadId: 'service-prod',
}

const selector = runtimeSelectorLabels(scope)

describe('runtime labels, names, namespace and ownership', () => {
    it('sanitizes labels to <=63 chars and emits server ownership labels', () => {
        const long = 'x'.repeat(120)
        expect(sanitizeLabelValue(long).length).toBeLessThanOrEqual(63)
        expect(sanitizeLabelValue('  !! weird value / ')).toBe('weird-value')
        const labels = runtimeOwnershipLabels({
            scope,
            resourceKind: 'deployment',
            resourceName: 'app-name',
        })
        expect(labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_door',
            'deployer.organization_id': 'org-1',
            'deployer.project_id': scope.projectId,
            'deployer.service_id': scope.serviceId,
            'deployer.deployment_id': scope.deploymentId,
            'deployer.environment': 'production',
            'deployer.workload_id': 'service-prod',
            'deployer.resource_kind': 'deployment',
            'deployer.resource_name': 'app-name',
        })
        for (const value of Object.values(labels)) {
            expect(value.length).toBeLessThanOrEqual(63)
        }
    })

    it('derives deterministic DNS-1123 / Nomad names within limits', () => {
        for (const kind of [
            'deployment',
            'service',
            'job',
            'network_policy',
            'pod_disruption_budget',
        ] as const) {
            const name = deriveRuntimeResourceName({
                scope,
                provider: 'kubernetes',
                resourceKind: kind,
            })
            expect(name).toBe(
                deriveRuntimeResourceName({
                    scope,
                    provider: 'kubernetes',
                    resourceKind: kind,
                })
            )
            expect(name.length).toBeLessThanOrEqual(63)
            expect(name).toMatch(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/)
        }
        const nomad = deriveRuntimeResourceName({
            scope,
            provider: 'nomad',
            resourceKind: 'nomad_job',
        })
        expect(nomad).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
        expect(
            deriveRuntimeResourceName({
                scope,
                provider: 'kubernetes',
                resourceKind: 'daemonset',
            })
        ).toBe('deployer-runtime-door')
    })

    it('binds requested namespaces and refuses foreign namespace with typed fields', () => {
        expect(boundKubernetesNamespace({ boundNamespace: 'team-a' })).toBe(
            'team-a'
        )
        expect(
            boundKubernetesNamespace({
                boundNamespace: 'team-a',
                requestedNamespace: 'team-a',
            })
        ).toBe('team-a')
        const refused = catchError(() =>
            boundKubernetesNamespace({
                boundNamespace: 'team-a',
                requestedNamespace: 'team-b',
            })
        )
        expect(refused).toBeInstanceOf(RuntimeDoorProvisioningRefused)
        expect(refused).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'kubernetes-namespace',
            details: { requested: 'team-b', allowed: 'team-a' },
        })
        const missing = catchError(() =>
            boundKubernetesNamespace({ boundNamespace: '' })
        )
        expect(missing).toBeInstanceOf(RuntimeDoorDependencyMissing)
        expect(missing).toMatchObject({ dependency: 'kubernetes-namespace' })
        const nomadRefused = catchError(() =>
            boundNomadNamespace({
                configuredNamespace: 'batch',
                requestedNamespace: 'other',
            })
        )
        expect(nomadRefused).toMatchObject({
            code: 'namespace_not_allowed',
            dependency: 'NOMAD_NAMESPACE',
        })
        expect(
            boundNomadNamespace({
                configuredNamespace: null,
                requestedNamespace: '',
            })
        ).toBe('default')
    })

    it('detects foreign or unmanaged ownership labels and never allows overwrite', () => {
        const own = runtimeOwnershipLabels({
            scope,
            resourceKind: 'deployment',
            resourceName: 'app',
        })
        expect(() => {
            assertOwnershipLabels({
                existingLabels: own,
                scope,
                provider: 'kubernetes',
                resourceKind: 'deployment',
                resourceName: 'app',
            })
        }).not.toThrow()
        for (const labels of [
            null,
            {},
            { ...own, 'deployer.organization_id': 'org-other' },
            { ...own, 'deployer.service_id': 'other-service' },
            { ...own, 'deployer.deployment_id': 'other-deployment' },
            { ...own, 'deployer.managed_by': 'someone-else' },
        ]) {
            const error = catchError(() => {
                assertOwnershipLabels({
                    existingLabels: labels,
                    scope,
                    provider: 'kubernetes',
                    resourceKind: 'deployment',
                    resourceName: 'app',
                })
            })
            expect(error).toBeInstanceOf(RuntimeDoorProvisioningRefused)
            expect(error).toMatchObject({
                code: 'ownership_conflict',
            })
        }
    })
})

describe('NetworkPolicy egress policy derivation', () => {
    it('mode none is strict default-deny Ingress+Egress with no allow rules', () => {
        const policy = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            egress: {
                mode: 'none',
                staticDestinations: undefined,
            },
        })
        expect(policy.spec).toMatchObject({
            policyTypes: ['Ingress', 'Egress'],
            ingress: [],
            egress: [],
        })
    })

    it('denies ingress when no explicit peers/ports and emits peers/ports only when given', () => {
        const denied = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            egress: { mode: 'none' },
        })
        expect((denied.spec as Record<string, unknown>).ingress).toEqual([])
        const allowed = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            ingressPorts: [{ protocol: 'TCP', port: 8080 }],
            peers: [
                {
                    podSelector: {
                        matchLabels: { role: 'gateway' },
                    },
                },
            ],
            egress: { mode: 'none' },
        })
        expect((allowed.spec as Record<string, unknown>).ingress).toEqual([
            {
                from: [{ podSelector: { matchLabels: { role: 'gateway' } } }],
                ports: [{ protocol: 'TCP', port: 8080 }],
            },
        ])
    })

    it('mode static requires valid IPv4 CIDRs and adds DNS plus per-CIDR ipBlock rules', () => {
        const policy = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            egress: {
                mode: 'static',
                staticDestinations: ['10.0.0.0/24', '192.168.1.10/32'],
            },
        })
        const egress = (policy.spec as { egress: Record<string, unknown>[] })
            .egress
        expect(egress).toHaveLength(3)
        expect(egress[0]).toMatchObject({
            to: [
                {
                    namespaceSelector: {
                        matchLabels: {
                            'kubernetes.io/metadata.name': 'kube-system',
                        },
                    },
                },
            ],
            ports: [
                { protocol: 'UDP', port: 53 },
                { protocol: 'TCP', port: 53 },
            ],
        })
        expect(egress[1]).toEqual({
            to: [{ ipBlock: { cidr: '10.0.0.0/24' } }],
            ports: [
                { protocol: 'TCP', port: 443 },
                { protocol: 'TCP', port: 80 },
            ],
        })
        expect(egress[2]).toMatchObject({
            to: [{ ipBlock: { cidr: '192.168.1.10/32' } }],
        })

        const withResolvers = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            egress: {
                mode: 'static',
                staticDestinations: ['10.0.0.0/24'],
                dnsResolvers: ['1.1.1.1'],
            },
        })
        expect(
            (withResolvers.spec as { egress: Record<string, unknown>[] })
                .egress[0]
        ).toEqual({
            to: [{ ipBlock: { cidr: '1.1.1.1/32' } }],
            ports: [
                { protocol: 'UDP', port: 53 },
                { protocol: 'TCP', port: 53 },
            ],
        })
    })

    it('mode platform allows DNS, same-project sibling pods and optional static CIDRs', () => {
        const policy = buildRuntimeNetworkPolicy({
            name: 'app-net',
            namespace: 'team-a',
            selector,
            egress: {
                mode: 'platform',
                staticDestinations: ['203.0.113.0/24'],
            },
            projectId: scope.projectId,
        })
        const egress = (policy.spec as { egress: Record<string, unknown>[] })
            .egress
        expect(egress).toHaveLength(3)
        expect(egress[0]).toMatchObject({
            to: [
                {
                    namespaceSelector: {
                        matchLabels: {
                            'kubernetes.io/metadata.name': 'kube-system',
                        },
                    },
                },
            ],
        })
        const projectLabels = {
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_door',
            'deployer.project_id': scope.projectId,
        }
        expect(egress[1]).toEqual({
            to: [
                { podSelector: { matchLabels: projectLabels } },
                {
                    namespaceSelector: { matchLabels: projectLabels },
                    podSelector: { matchLabels: projectLabels },
                },
            ],
        })
        expect(egress[2]).toMatchObject({
            to: [{ ipBlock: { cidr: '203.0.113.0/24' } }],
        })
    })

    it('refuses invalid egress configs with dependency egress-policy and manual path', () => {
        const cases: {
            egress: Parameters<typeof validateEgressPolicy>[0]
            projectId?: string | null
        }[] = [
            {
                egress: { mode: 'static', staticDestinations: [] },
            },
            {
                egress: { mode: 'static', staticDestinations: ['not-a-cidr'] },
            },
            {
                egress: { mode: 'static', staticDestinations: ['0.0.0.0/0'] },
            },
            {
                egress: {
                    mode: 'platform',
                },
                projectId: null,
            },
            {
                egress: {
                    mode: 'static',
                    staticDestinations: ['10.0.0.0/24'],
                    interfaceName: 'eth0',
                },
            },
            {
                egress: {
                    mode: 'static',
                    staticDestinations: ['10.0.0.0/24'],
                    custom: { allowAll: true },
                },
            },
            {
                egress: {
                    mode: 'none',
                    staticDestinations: ['10.0.0.0/24'],
                },
            },
            {
                egress: {
                    mode: 'none',
                    dnsResolvers: ['1.1.1.1'],
                },
            },
            {
                egress: { mode: 'allow-all' as never },
            },
            {
                egress: {
                    mode: 'static',
                    staticDestinations: ['10.0.0.0/24'],
                    unknownField: true,
                } as never,
            },
        ]
        for (const item of cases) {
            const error = catchError(() =>
                buildRuntimeNetworkPolicy({
                    name: 'app-net',
                    namespace: 'team-a',
                    selector,
                    egress: item.egress,
                    projectId:
                        'projectId' in item ? item.projectId : scope.projectId,
                })
            )
            expect(error).toBeInstanceOf(RuntimeDoorProvisioningRefused)
            expect(error).toMatchObject({
                code: 'egress_policy_invalid',
                dependency: 'egress-policy',
            })
            expect(
                (error as RuntimeDoorProvisioningRefused).manualPath
            ).toContain('NetworkPolicy')
        }
        expect(parseIpv4Cidr('10.0.0.1/32')).toBe('10.0.0.1/32')
        expect(parseIpv4Cidr('10.0.0.1')).toBeNull()
        expect(parseIpv4Cidr('10.0.0.1', { allowBareIp: true })).toBe(
            '10.0.0.1/32'
        )
        expect(parseIpv4Cidr('0.0.0.0/0')).toBeNull()
        expect(parseIpv4Cidr('256.0.0.1/24')).toBeNull()
    })
})

describe('PodDisruptionBudget validation', () => {
    const base = {
        name: 'app-pdb',
        namespace: 'team-a',
        labels: { a: 'b' },
        selector,
    }

    it('builds minAvailable/maxUnavailable and derives safe default', () => {
        expect(
            buildRuntimePodDisruptionBudget({ ...base, replicas: 3 })
        ).toMatchObject({
            apiVersion: 'policy/v1',
            kind: 'PodDisruptionBudget',
            metadata: { name: 'app-pdb', namespace: 'team-a' },
            spec: { minAvailable: 2, selector: { matchLabels: selector } },
        })
        expect(
            buildRuntimePodDisruptionBudget({ ...base, replicas: 1 })
        ).toMatchObject({ spec: { minAvailable: 0 } })
        expect(
            buildRuntimePodDisruptionBudget({
                ...base,
                replicas: 4,
                maxUnavailable: '25%',
            })
        ).toMatchObject({ spec: { maxUnavailable: '25%' } })
        expect(
            buildRuntimePodDisruptionBudget({
                ...base,
                replicas: 4,
                maxUnavailable: '100%',
            })
        ).toMatchObject({ spec: { maxUnavailable: '100%' } })
        expect(
            buildRuntimePodDisruptionBudget({
                ...base,
                replicas: 4,
                minAvailable: '100%',
            })
        ).toMatchObject({ spec: { minAvailable: '100%' } })
        expect(
            buildRuntimePodDisruptionBudget({
                ...base,
                replicas: 4,
                minAvailable: 2,
            })
        ).toMatchObject({ spec: { minAvailable: 2 } })
        expect(
            buildRuntimePodDisruptionBudget({ ...base, replicas: 0 })
        ).toMatchObject({ spec: { minAvailable: 0 } })
    })

    it('refuses both set, negative, non-integer, NaN, over-replicas and bad percentages', () => {
        for (const input of [
            { replicas: 3, minAvailable: 1, maxUnavailable: 1 },
            { replicas: 3, minAvailable: -1 },
            { replicas: 3, minAvailable: 1.5 },
            { replicas: 3, minAvailable: Number.NaN },
            { replicas: 3, minAvailable: 4 },
            { replicas: 3, maxUnavailable: '101%' as const },
            { replicas: 3, maxUnavailable: '-1%' as const },
            { replicas: 3, maxUnavailable: '50.5%' as const },
            { replicas: 3, maxUnavailable: 'abc' as const },
            { replicas: 0, minAvailable: 1 },
            { replicas: 0, maxUnavailable: '1%' as const },
        ]) {
            const error = catchError(() =>
                buildRuntimePodDisruptionBudget({ ...base, ...input } as never)
            )
            expect(error).toBeInstanceOf(RuntimeDoorProvisioningRefused)
            expect(error).toMatchObject({ code: 'pdb_invalid' })
            expect(
                (error as RuntimeDoorProvisioningRefused).manualPath
            ).toBeTruthy()
        }
        for (const replicas of [undefined, null, Number.NaN, -1, 1.5]) {
            const error = catchError(() =>
                buildRuntimePodDisruptionBudget({ ...base, replicas })
            )
            expect(error).toMatchObject({ code: 'pdb_replicas_unknown' })
        }
    })
})

describe('Kubernetes manifest builders and planning', () => {
    const deploymentSpec = {
        image: 'ghcr.io/acme/web:1',
        replicas: 2,
        command: ['bun', 'run', 'start'],
        env: { ZED: 'last', ALPHA: 'first' },
        ports: [{ name: 'http', containerPort: 3000 }],
        probes: {
            readiness: { path: '/ready', port: 3000 },
            liveness: { port: 3000 },
        },
        labels: { team: 'payments', 'deployer.managed': 'false' },
    }

    it('builds a hardened Deployment with ownership labels, probes and env', () => {
        const manifest = buildKubernetesDeploymentManifest({
            scope,
            namespace: 'team-a',
            name: 'app-name',
            spec: deploymentSpec,
        })
        const metadata = manifest.metadata as Record<string, unknown>
        expect(metadata.name).toBe('app-name')
        expect(metadata.labels).toMatchObject({
            team: 'payments',
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_door',
            'deployer.organization_id': 'org-1',
        })
        const spec = manifest.spec as Record<string, unknown>
        expect(spec.replicas).toBe(2)
        expect(spec.selector).toEqual({ matchLabels: selector })
        const template = spec.template as Record<string, unknown>
        const podSpec = template.spec as Record<string, unknown>
        expect(podSpec.securityContext).toMatchObject({
            runAsNonRoot: true,
            runAsUser: 1001,
            seccompProfile: { type: 'RuntimeDefault' },
        })
        const container = (podSpec.containers as Record<string, unknown>[])[0]
        expect(container).toMatchObject({
            image: 'ghcr.io/acme/web:1',
            command: ['bun', 'run', 'start'],
            env: [
                { name: 'ALPHA', value: 'first' },
                { name: 'ZED', value: 'last' },
            ],
            ports: [{ name: 'http', containerPort: 3000, protocol: 'TCP' }],
            securityContext: {
                runAsNonRoot: true,
                runAsUser: 1001,
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ['ALL'] },
                seccompProfile: { type: 'RuntimeDefault' },
            },
            livenessProbe: { tcpSocket: { port: 3000 } },
            readinessProbe: {
                httpGet: { path: '/ready', port: 3000, scheme: 'HTTP' },
            },
        })
    })

    it('builds ClusterIP/NodePort Services and batch/v1 placement Jobs', () => {
        const service = buildKubernetesServiceManifest({
            scope,
            namespace: 'team-a',
            name: 'app-svc',
            service: {
                type: 'NodePort',
                port: 80,
                targetPort: 3000,
                nodePort: 30080,
            },
        })
        expect(service).toMatchObject({
            apiVersion: 'v1',
            kind: 'Service',
            spec: {
                type: 'NodePort',
                selector,
                ports: [
                    {
                        name: 'http',
                        protocol: 'TCP',
                        port: 80,
                        targetPort: 3000,
                        nodePort: 30080,
                    },
                ],
            },
        })
        const job = buildKubernetesPlacementJobManifest({
            scope,
            namespace: 'team-a',
            name: 'app-job',
            spec: deploymentSpec,
            job: {
                backoffLimit: 2,
                activeDeadlineSeconds: 120,
                ttlSecondsAfterFinished: 600,
            },
        })
        expect(job).toMatchObject({
            apiVersion: 'batch/v1',
            kind: 'Job',
            metadata: {
                name: 'app-job',
                labels: {
                    'deployer.resource_kind': 'job',
                    'deployer.resource_name': 'app-job',
                },
            },
            spec: {
                backoffLimit: 2,
                activeDeadlineSeconds: 120,
                ttlSecondsAfterFinished: 600,
                template: {
                    spec: { restartPolicy: 'Never' },
                },
            },
        })
    })

    it('plans bounded resources in deterministic order and supports optional PDB/Job/NetworkPolicy', () => {
        const plan = planKubernetesRuntimeDeployment({
            scope,
            namespace: 'team-a',
            spec: deploymentSpec,
        })
        expect(plan.map((item) => item.resourceKind)).toEqual([
            'deployment',
            'service',
            'pod_disruption_budget',
            'network_policy',
        ])
        for (const item of plan) {
            expect(item.specHash).toMatch(/^[0-9a-f]{64}$/)
            expect(item.manifest.metadata).toMatchObject({
                namespace: 'team-a',
                labels: { 'deployer.managed': 'true' },
            })
        }
        const optional = planKubernetesRuntimeDeployment({
            scope,
            namespace: 'team-a',
            spec: {
                ...deploymentSpec,
                replicas: 1,
                podDisruptionBudget: false,
                networkPolicy: {
                    egress: {
                        mode: 'static',
                        staticDestinations: ['10.0.0.0/24'],
                    },
                },
                placementJob: {},
            },
        })
        expect(optional.map((item) => item.resourceKind)).toEqual([
            'deployment',
            'service',
            'network_policy',
            'job',
        ])
        const noNet = planKubernetesRuntimeDeployment({
            scope,
            namespace: 'team-a',
            spec: {
                ...deploymentSpec,
                replicas: 1,
                networkPolicy: false,
                podDisruptionBudget: true,
            },
        })
        expect(noNet.map((item) => item.resourceKind)).toEqual([
            'deployment',
            'service',
            'pod_disruption_budget',
        ])
        const bad = catchError(() =>
            planKubernetesRuntimeDeployment({
                scope,
                namespace: 'team-a',
                spec: {
                    ...deploymentSpec,
                    networkPolicy: {
                        egress: { mode: 'static', staticDestinations: [] },
                    },
                },
            })
        )
        expect(bad).toMatchObject({ code: 'egress_policy_invalid' })
    })
})

describe('Nomad runtime job builder', () => {
    it('builds explicit groups/tasks/services/constraints with ownership meta and deterministic hash', () => {
        const built = buildNomadRuntimeJob({
            jobName: 'runtime-job',
            namespace: 'batch',
            datacenter: 'dc1',
            scope,
            labels: { 'deployer.managed': 'false', team: 'payments' },
            constraints: [
                { LTarget: '${node.class}', RTarget: 'gpu', Operand: '=' },
            ],
            groups: [
                {
                    name: 'app',
                    count: 2,
                    constraints: [
                        {
                            LTarget: '${attr.kernel.name}',
                            RTarget: 'linux',
                            Operand: '=',
                        },
                    ],
                    services: [
                        {
                            name: 'web',
                            portLabel: 'http',
                            port: 3000,
                            checks: [
                                { name: 'ready', path: '/ready', port: 3000 },
                            ],
                        },
                    ],
                    tasks: [
                        {
                            name: 'app',
                            image: 'ghcr.io/acme/web:1',
                            command: ['bun', 'run', 'start'],
                            env: { B: '2', A: '1' },
                            constraints: [
                                {
                                    LTarget: '${attr.cpu.arch}',
                                    RTarget: 'amd64',
                                    Operand: '=',
                                },
                            ],
                        },
                    ],
                },
            ],
        })
        expect(built.jobId).toBe('runtime-job')
        expect(built.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(built.job).toMatchObject({
            ID: 'runtime-job',
            Name: 'runtime-job',
            Namespace: 'batch',
            Datacenters: ['dc1'],
            Type: 'service',
            Meta: {
                'deployer.managed': 'true',
                'deployer.organization_id': 'org-1',
                'deployer.project_id': scope.projectId,
                'deployer.service_id': scope.serviceId,
                'deployer.deployment_id': scope.deploymentId,
                team: 'payments',
            },
            Constraints: [
                { LTarget: '${node.class}', RTarget: 'gpu', Operand: '=' },
            ],
        })
        const group = (built.job.TaskGroups as Record<string, unknown>[])[0]!
        expect(group).toMatchObject({
            Name: 'app',
            Count: 2,
            Constraints: [
                {
                    LTarget: '${attr.kernel.name}',
                    RTarget: 'linux',
                    Operand: '=',
                },
            ],
            Networks: [
                {
                    Mode: 'bridge',
                    DynamicPorts: [{ Label: 'http' }],
                },
            ],
        })
        expect((group.Services as Record<string, unknown>[])[0]).toMatchObject({
            Name: 'web',
            Provider: 'nomad',
            PortLabel: 'http',
            Checks: [
                {
                    Name: 'ready',
                    Type: 'http',
                    Path: '/ready',
                    Protocol: 'http',
                    PortLabel: 'http',
                },
            ],
        })
        const task = (group.Tasks as Record<string, unknown>[])[0]
        expect(task).toMatchObject({
            Name: 'app',
            Driver: 'docker',
            Config: {
                image: 'ghcr.io/acme/web:1',
                command: 'bun',
                args: ['run', 'start'],
            },
            Env: { A: '1', B: '2' },
            Constraints: [
                { LTarget: '${attr.cpu.arch}', RTarget: 'amd64', Operand: '=' },
            ],
        })
        expect(
            buildNomadRuntimeJob({
                jobName: 'runtime-job',
                namespace: 'batch',
                datacenter: 'dc1',
                scope,
                labels: { team: 'payments', 'deployer.managed': 'false' },
                constraints: [
                    { LTarget: '${node.class}', RTarget: 'gpu', Operand: '=' },
                ],
                groups: [
                    {
                        name: 'app',
                        count: 2,
                        constraints: [
                            {
                                LTarget: '${attr.kernel.name}',
                                RTarget: 'linux',
                                Operand: '=',
                            },
                        ],
                        services: [
                            {
                                name: 'web',
                                portLabel: 'http',
                                port: 3000,
                                checks: [
                                    {
                                        name: 'ready',
                                        path: '/ready',
                                        port: 3000,
                                    },
                                ],
                            },
                        ],
                        tasks: [
                            {
                                name: 'app',
                                image: 'ghcr.io/acme/web:1',
                                command: ['bun', 'run', 'start'],
                                env: { B: '2', A: '1' },
                                constraints: [
                                    {
                                        LTarget: '${attr.cpu.arch}',
                                        RTarget: 'amd64',
                                        Operand: '=',
                                    },
                                ],
                            },
                        ],
                    },
                ],
            }).specHash
        ).toBe(built.specHash)
    })

    it('derives a hardened mobile group from deployment options and refuses empty groups/tasks', () => {
        const built = buildNomadRuntimeJob({
            jobName: 'derived-job',
            namespace: 'batch',
            datacenter: 'dc1',
            scope,
            deployment: {
                image: 'ghcr.io/acme/web:1',
                replicas: 3,
                ports: [{ containerPort: 8080 }],
                probes: { readiness: { path: '/health', port: 8080 } },
                env: { FOO: 'bar' },
                security: { uid: 1001, gid: 1001 },
            },
        })
        const group = (built.job.TaskGroups as Record<string, unknown>[])[0]!
        expect(group.Count).toBe(3)
        expect((group.Networks as Record<string, unknown>[])[0]).toMatchObject({
            Mode: 'bridge',
            DynamicPorts: [{ Label: 'http', To: 8080 }],
        })
        expect((group.Services as Record<string, unknown>[])[0]).toMatchObject({
            Name: 'app',
            Provider: 'nomad',
            PortLabel: 'http',
            Tags: expect.arrayContaining(['deployer.managed=true']),
            Checks: [
                {
                    Name: 'readiness',
                    Type: 'http',
                    Path: '/health',
                },
            ],
        })
        expect((group.Tasks as Record<string, unknown>[])[0]).toMatchObject({
            Name: 'app',
            Driver: 'docker',
            Config: {
                image: 'ghcr.io/acme/web:1',
                readonly_rootfs: true,
                cap_drop: ['ALL'],
                user: '1001:1001',
            },
            Env: { FOO: 'bar' },
        })
        expect(
            (group.Tasks as Record<string, unknown>[])[0]!.Resources
        ).toMatchObject({ CPU: 1000, MemoryMB: 512 })

        expect(
            catchError(() =>
                buildNomadRuntimeJob({
                    jobName: 'empty',
                    datacenter: 'dc1',
                    groups: [],
                })
            )
        ).toMatchObject({ code: 'invalid_config' })
        expect(
            catchError(() =>
                buildNomadRuntimeJob({
                    jobName: 'empty-task',
                    datacenter: 'dc1',
                    groups: [{ name: 'app', count: 1, tasks: [] }],
                })
            )
        ).toMatchObject({ code: 'invalid_config' })
        expect(
            catchError(() =>
                buildNomadRuntimeJob({
                    jobName: 'no-dc',
                    groups: [
                        {
                            name: 'app',
                            count: 1,
                            tasks: [{ name: 'app', image: 'img' }],
                        },
                    ],
                })
            )
        ).toMatchObject({ code: 'invalid_config' })
        expect(
            catchError(() =>
                buildNomadRuntimeJob({
                    jobName: 'bad name!',
                    datacenter: 'dc1',
                    groups: [
                        {
                            name: 'app',
                            count: 1,
                            tasks: [{ name: 'app', image: 'img' }],
                        },
                    ],
                })
            )
        ).toMatchObject({ code: 'name_invalid' })

        const plan = planNomadRuntimeDeployment({
            scope,
            namespace: 'batch',
            datacenter: 'dc1',
            spec: {
                image: 'ghcr.io/acme/web:1',
                replicas: 1,
                ports: [{ containerPort: 3000 }],
            },
        })
        expect(plan).toMatchObject({
            resourceKind: 'nomad_job',
            resourceName: deriveRuntimeResourceName({
                scope,
                provider: 'nomad',
                resourceKind: 'nomad_job',
            }),
        })
        expect(plan.specHash).toMatch(/^[0-9a-f]{64}$/)
    })
})

describe('status parsing and runtime door helpers', () => {
    it('parses Kubernetes deployment/job/daemonset/pdb/service statuses honestly', () => {
        const metadata = {
            name: 'app',
            namespace: 'team-a',
            uid: 'uid-1',
            generation: 2,
            resourceVersion: '77',
        }
        const active = parseKubernetesResourceStatus('deployment', {
            metadata,
            spec: { replicas: 2 },
            status: {
                observedGeneration: 2,
                readyReplicas: 2,
                availableReplicas: 2,
                updatedReplicas: 2,
            },
        })
        expect(active).toMatchObject({
            status: 'active',
            externalUid: 'uid-1',
            externalGeneration: 2,
            externalVersion: '77',
        })
        expect(
            parseKubernetesResourceStatus('deployment', {
                metadata,
                spec: { replicas: 2 },
                status: { observedGeneration: 2, readyReplicas: 1 },
            }).status
        ).toBe('provisioned')
        expect(
            parseKubernetesResourceStatus('deployment', {
                metadata,
                spec: { replicas: 2 },
                status: {
                    conditions: [
                        {
                            type: 'Progressing',
                            status: 'False',
                            reason: 'ProgressDeadlineExceeded',
                            message: 'deadline exceeded',
                        },
                    ],
                },
            })
        ).toMatchObject({ status: 'failed', lastError: 'deadline exceeded' })
        expect(
            parseKubernetesResourceStatus('job', {
                metadata,
                status: { succeeded: 1 },
            }).status
        ).toBe('active')
        expect(
            parseKubernetesResourceStatus('job', {
                metadata,
                status: {
                    conditions: [
                        { type: 'Failed', status: 'True', message: 'boom' },
                    ],
                },
            })
        ).toMatchObject({ status: 'failed', lastError: 'boom' })
        expect(
            parseKubernetesResourceStatus('daemonset', {
                metadata,
                status: {
                    observedGeneration: 2,
                    desiredNumberScheduled: 3,
                    numberReady: 3,
                },
            }).status
        ).toBe('active')
        expect(
            parseKubernetesResourceStatus('pod_disruption_budget', {
                metadata,
                status: { observedGeneration: 2, disruptionsAllowed: 1 },
            }).status
        ).toBe('active')
        expect(
            parseKubernetesResourceStatus('pod_disruption_budget', {
                metadata,
                status: {},
            }).status
        ).toBe('provisioned')
        expect(
            parseKubernetesResourceStatus('service', { metadata }).status
        ).toBe('active')
        expect(parseKubernetesResourceStatus('service', null).status).toBe(
            'deleted'
        )
        expect(
            parseKubernetesResourceStatus('service', { metadata: {} }).status
        ).toBe('unknown')
    })

    it('parses Nomad job/deployment/allocation statuses honestly', () => {
        const job = {
            ID: 'runtime-job',
            Name: 'runtime-job',
            Status: 'running',
            JobModifyIndex: 42,
            Version: 3,
            Meta: { 'deployer.managed': 'true' },
        }
        expect(
            parseNomadRuntimeStatus({
                job,
                allocations: [{ ID: 'a1', ClientStatus: 'running' }],
                deployment: { Status: 'successful' },
            })
        ).toMatchObject({
            status: 'active',
            externalUid: 'runtime-job',
            externalGeneration: 42,
            externalVersion: '42',
        })
        expect(
            parseNomadRuntimeStatus({
                job: { ...job, Status: 'pending' },
                allocations: [],
                deployment: null,
            }).status
        ).toBe('provisioned')
        expect(
            parseNomadRuntimeStatus({
                job: { ...job, Status: 'dead' },
                allocations: [],
                deployment: null,
            })
        ).toMatchObject({
            status: 'failed',
            lastError: 'Nomad job status is dead',
        })
        expect(
            parseNomadRuntimeStatus({
                job: { ...job, Stop: true },
                allocations: [],
                deployment: null,
            }).status
        ).toBe('deleted')
        expect(
            parseNomadRuntimeStatus({
                job,
                allocations: [{ ID: 'a1', ClientStatus: 'failed' }],
                deployment: {
                    Status: 'failed',
                    StatusDescription: 'crash loop',
                },
            })
        ).toMatchObject({ status: 'failed', lastError: 'crash loop' })
        expect(
            parseNomadRuntimeStatus({
                job: null,
                allocations: [],
                deployment: null,
            }).status
        ).toBe('deleted')
    })

    it('decorates runtime door manifests with ownership labels and validates host paths/refusals', () => {
        const decorated = decorateRuntimeDoorManifests({
            daemonSet: {
                apiVersion: 'apps/v1',
                kind: 'DaemonSet',
                metadata: { name: 'deployer-runtime-door', labels: { a: 'b' } },
                spec: {
                    selector: { matchLabels: { a: 'b' } },
                    template: {
                        metadata: { labels: { a: 'b' } },
                        spec: { containers: [] },
                    },
                },
            },
            configMap: {
                apiVersion: 'v1',
                kind: 'ConfigMap',
                metadata: { name: 'deployer-runtime-door', labels: { a: 'b' } },
                data: {},
            },
        })
        const ds = decorated.daemonSet as {
            metadata: { labels: Record<string, unknown> }
            spec: {
                selector: { matchLabels: Record<string, unknown> }
                template: { metadata: { labels: Record<string, unknown> } }
            }
        }
        expect(ds.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_door',
            'deployer.resource_kind': 'daemonset',
        })
        expect(ds.spec.selector.matchLabels).toMatchObject({
            'deployer.managed': 'true',
        })
        expect(ds.spec.template.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
        })
        const cm = decorated.configMap as {
            metadata: { labels: Record<string, unknown> }
        }
        expect(cm.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.resource_kind': 'configmap',
        })
        expect(validateRuntimeDoorHostPath('/var/lib/deployer/runtime')).toBe(
            '/var/lib/deployer/runtime'
        )
        expect(
            catchError(() => validateRuntimeDoorHostPath('relative/path'))
        ).toMatchObject({
            code: 'runtime_door_invalid',
            dependency: 'kubernetes-runtime-door-host-path',
        })
        expect(nomadHostVolumeRefusal({ namespace: 'batch' })).toMatchObject({
            resourceKind: 'host_volume',
            refusalCode: 'nomad_host_volume_unavailable',
            dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
            manualPath: expect.stringContaining('host_volume'),
        })
    })
})
