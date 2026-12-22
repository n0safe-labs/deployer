import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    dependencyMissing,
    KUBERNETES_MANUAL_PATH,
    KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    NOMAD_RUNTIME_DOOR_MANUAL_PATH,
    RuntimeDoorProvisioningRefused,
    upstreamFailed,
} from './runtime-door-provisioning.errors'
import {
    KubernetesRuntimeDoorAdapter,
    type KubernetesProvisioningResourceKind,
} from './kubernetes-runtime-door.adapter'
import {
    NomadRuntimeDoorAdapter,
    type NomadRuntimeConfig,
} from './nomad-runtime-door.adapter'
import {
    InMemoryRuntimeDoorRepository,
    RuntimeDoorProvisioningRepository,
} from './runtime-door-provisioning.repository'
import {
    RuntimeDoorProvisioningService,
    type RuntimeDoorProvisioningServiceShape,
} from './runtime-door-provisioning.service'
import {
    boundNomadDatacenter,
    boundNomadNamespace,
    deriveRuntimeResourceName,
    nomadHostVolumeRefusal,
    specHashOf,
    type RuntimeDoorScope,
} from './runtime-door.rules'

const scope: RuntimeDoorScope = {
    organizationId: 'org-1',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: '22222222-2222-4222-8222-222222222222',
    deploymentId: '11111111-1111-4111-8111-111111111111',
    environment: 'production',
    workloadId: 'service-prod',
}

const baseDeployment = {
    image: 'ghcr.io/acme/web:1',
    replicas: 1,
    ports: [{ containerPort: 3000 }],
    service: { port: 80, targetPort: 3000 },
    networkPolicy: {
        egress: {
            mode: 'static' as const,
            staticDestinations: ['10.0.0.0/24'],
        },
    },
}

type K8sCall = {
    op: 'resolveConfig' | 'hostPath' | 'apply' | 'get' | 'delete'
    kind?: KubernetesProvisioningResourceKind
    namespace?: string
    name?: string
    manifest?: Record<string, unknown>
}

function makeFakeKubernetes(
    options: {
        hostPath?: string | null
        configError?: RuntimeDoorProvisioningRefused | null
        dependencyError?: ReturnType<typeof dependencyMissing> | null
        unreadyDeployment?: boolean
    } = {}
) {
    const calls: K8sCall[] = []
    const objects = new Map<string, Record<string, unknown>>()
    const failApply = new Set<string>()
    const failGet = new Set<string>()
    const failDelete = new Set<string>()
    const key = (kind: string, namespace: string, name: string) =>
        `${kind}/${namespace}/${name}`
    let hostPath =
        options.hostPath === undefined ? '/var/lib/runtime' : options.hostPath
    let configError = options.configError ?? null
    let dependencyError = options.dependencyError ?? null
    let unreadyDeployment = options.unreadyDeployment === true
    let uidCounter = 0
    const shape = {
        resolveConfig: (clusterId?: string) =>
            Effect.gen(function* () {
                calls.push({ op: 'resolveConfig' })
                if (configError !== null) return yield* Effect.fail(configError)
                if (dependencyError !== null) {
                    return yield* Effect.fail(dependencyError)
                }
                if (clusterId !== 'cluster-a') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'kubernetes-cluster-registry',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: `Kubernetes cluster '${String(clusterId)}' does not exist`,
                        })
                    )
                }
                return {
                    apiUrl: 'https://k8s.example.test',
                    token: 'k8s-token',
                    caCert: null,
                    namespace: 'team-a',
                    routeBaseUrl: null,
                }
            }),
        resolveRuntimeDoorHostPath: () =>
            Effect.gen(function* () {
                calls.push({ op: 'hostPath' })
                if (hostPath === null || hostPath.trim() === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'kubernetes-runtime-door-host-path',
                            manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                            reason: 'Kubernetes runtime socket door is not configured: set KUBERNETES_RUNTIME_DOOR_HOST_PATH',
                        })
                    )
                }
                return hostPath
            }),
        applyResource: (input) =>
            Effect.gen(function* () {
                const manifestName =
                    (input.manifest.metadata as { name?: string }).name ?? ''
                calls.push({
                    op: 'apply',
                    kind: input.kind,
                    namespace: input.namespace,
                    name: manifestName,
                    manifest: input.manifest,
                })
                const identity = key(input.kind, input.namespace, manifestName)
                if (failApply.has(identity)) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'kubernetes',
                            operation: 'PATCH',
                            status: 500,
                            reason: `injected apply failure for ${identity}`,
                        })
                    )
                }
                const existing = objects.get(identity)
                const existingMeta = (existing?.metadata ?? {}) as Record<
                    string,
                    unknown
                >
                const generation =
                    typeof existingMeta.generation === 'number'
                        ? existingMeta.generation + 1
                        : 1
                const uid =
                    typeof existingMeta.uid === 'string'
                        ? existingMeta.uid
                        : `uid-${identity}-${++uidCounter}`
                const metadata = {
                    ...((input.manifest.metadata ?? {}) as Record<
                        string,
                        unknown
                    >),
                    uid,
                    generation,
                    resourceVersion: String(generation),
                }
                let status: Record<string, unknown> | undefined
                if (input.kind === 'deployments') {
                    const replicas =
                        ((input.manifest.spec ?? {}) as { replicas?: number })
                            .replicas ?? 0
                    status = unreadyDeployment
                        ? {
                              observedGeneration: generation,
                              readyReplicas: 0,
                              availableReplicas: 0,
                              updatedReplicas: 0,
                          }
                        : {
                              observedGeneration: generation,
                              readyReplicas: replicas,
                              availableReplicas: replicas,
                              updatedReplicas: replicas,
                          }
                } else if (input.kind === 'daemonsets') {
                    status = {
                        observedGeneration: generation,
                        desiredNumberScheduled: 1,
                        numberReady: 1,
                    }
                } else if (input.kind === 'poddisruptionbudgets') {
                    status = {
                        observedGeneration: generation,
                        disruptionsAllowed: 1,
                    }
                }
                const stored = {
                    ...structuredClone(input.manifest),
                    metadata,
                    ...(status === undefined ? {} : { status }),
                }
                objects.set(identity, stored)
                return {
                    uid,
                    name: manifestName,
                    generation,
                    resourceVersion: String(generation),
                    body: stored,
                }
            }),
        getResource: (input) =>
            Effect.gen(function* () {
                const identity = key(input.kind, input.namespace, input.name)
                calls.push({
                    op: 'get',
                    kind: input.kind,
                    namespace: input.namespace,
                    name: input.name,
                })
                if (failGet.has(identity)) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'kubernetes',
                            operation: 'GET',
                            status: 500,
                            reason: `injected get failure for ${identity}`,
                        })
                    )
                }
                const stored = objects.get(identity)
                return stored === undefined ? null : structuredClone(stored)
            }),
        deleteResource: (input) =>
            Effect.gen(function* () {
                const identity = key(input.kind, input.namespace, input.name)
                calls.push({
                    op: 'delete',
                    kind: input.kind,
                    namespace: input.namespace,
                    name: input.name,
                })
                if (failDelete.has(identity)) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'kubernetes',
                            operation: 'DELETE',
                            status: 500,
                            reason: `injected delete failure for ${identity}`,
                        })
                    )
                }
                objects.delete(identity)
            }),
    }
    return {
        shape,
        calls,
        objects,
        failApply,
        failGet,
        failDelete,
        setHostPath(value: string | null) {
            hostPath = value
        },
        setConfigError(value: RuntimeDoorProvisioningRefused | null) {
            configError = value
        },
        setDependencyError(value: ReturnType<typeof dependencyMissing> | null) {
            dependencyError = value
        },
        setUnreadyDeployment(value: boolean) {
            unreadyDeployment = value
        },
        markDeploymentReady(name: string) {
            const identity = key('deployments', 'team-a', name)
            const existing = objects.get(identity)
            if (existing !== undefined) {
                const generation =
                    ((existing.metadata ?? {}) as { generation?: number })
                        .generation ?? 1
                const replicas =
                    ((existing.spec ?? {}) as { replicas?: number }).replicas ??
                    1
                objects.set(identity, {
                    ...existing,
                    status: {
                        observedGeneration: generation,
                        readyReplicas: replicas,
                        availableReplicas: replicas,
                        updatedReplicas: replicas,
                    },
                })
            }
        },
    }
}

type NomadCall = {
    op:
        | 'resolveConfig'
        | 'hostVolumeNamespace'
        | 'hostVolume'
        | 'submit'
        | 'getJob'
        | 'deployment'
        | 'allocations'
        | 'delete'
    jobId?: string
}

function makeFakeNomad(
    options: {
        config?: NomadRuntimeConfig | null
        configDependency?: ReturnType<typeof dependencyMissing> | null
        envNamespace?: string
    } = {}
) {
    const calls: NomadCall[] = []
    const jobs = new Map<string, Record<string, unknown>>()
    const deployments = new Map<string, Record<string, unknown>>()
    const allocations = new Map<string, Record<string, unknown>[]>()
    let config: NomadRuntimeConfig = options.config ?? {
        address: 'http://nomad.example.test:4646',
        token: 'nomad-token',
        namespace: options.envNamespace ?? 'batch',
        datacenter: 'dc1',
    }
    let configDependency = options.configDependency ?? null
    let failSubmit = false
    let failDelete = false
    let failGetAfterSubmit = false
    let getJobCount = 0
    let failDeployment = false
    let jobUid = 1
    const shape = {
        resolveConfig: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'resolveConfig' })
                if (configDependency !== null) {
                    return yield* Effect.fail(configDependency)
                }
                const namespace = yield* Effect.try({
                    try: () =>
                        boundNomadNamespace({
                            configuredNamespace: config.namespace,
                            requestedNamespace: input?.requestedNamespace,
                        }),
                    catch: (error) => error as RuntimeDoorProvisioningRefused,
                })
                const datacenter = yield* Effect.try({
                    try: () =>
                        boundNomadDatacenter({
                            configuredDatacenter: config.datacenter,
                            requestedDatacenter: input?.requestedDatacenter,
                        }),
                    catch: (error) => error as RuntimeDoorProvisioningRefused,
                })
                return { ...config, namespace, datacenter }
            }),
        resolveHostVolumeNamespace: (requestedNamespace?: string) =>
            Effect.gen(function* () {
                calls.push({ op: 'hostVolumeNamespace' })
                const namespace = yield* Effect.try({
                    try: () =>
                        boundNomadNamespace({
                            configuredNamespace: config.namespace,
                            requestedNamespace,
                        }),
                    catch: (error) => error as RuntimeDoorProvisioningRefused,
                })
                return namespace
            }),
        runtimeDoorHostVolume: (requestedNamespace?: string) =>
            Effect.gen(function* () {
                calls.push({ op: 'hostVolume' })
                const namespace = yield* Effect.try({
                    try: () =>
                        boundNomadNamespace({
                            configuredNamespace: config.namespace,
                            requestedNamespace,
                        }),
                    catch: (error) => error as RuntimeDoorProvisioningRefused,
                })
                const refusal = nomadHostVolumeRefusal({ namespace })
                return {
                    resourceKind: refusal.resourceKind,
                    resourceName: refusal.resourceName,
                    namespace: refusal.namespace,
                    specHash: refusal.specHash,
                    status: 'refused' as const,
                    refusalCode: refusal.refusalCode,
                    dependency: refusal.dependency,
                    manualPath: refusal.manualPath,
                    lastError: refusal.reason,
                }
            }),
        submitJob: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'submit' })
                if (failSubmit) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'nomad',
                            operation: 'POST /v1/jobs',
                            status: 500,
                            reason: 'injected nomad submit failure',
                        })
                    )
                }
                const jobId = String(input.job.ID ?? '')
                const existing = jobs.get(jobId)
                const modifyIndex =
                    ((existing?.JobModifyIndex as number | undefined) ?? 0) +
                    jobUid
                jobUid += 1
                jobs.set(jobId, {
                    ...structuredClone(input.job),
                    ID: jobId,
                    Name: input.job.Name ?? jobId,
                    Status: 'running',
                    JobModifyIndex: modifyIndex,
                    Version: 1,
                })
                deployments.set(jobId, { Status: 'successful' })
                allocations.set(jobId, [
                    { ID: `alloc-${jobId}`, ClientStatus: 'running' },
                ])
                return {
                    evalId: `eval-${jobId}`,
                    jobModifyIndex: modifyIndex,
                    body: {
                        EvalID: `eval-${jobId}`,
                        JobModifyIndex: modifyIndex,
                    },
                }
            }),
        getJob: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'getJob', jobId: input.jobId })
                getJobCount += 1
                if (failGetAfterSubmit && getJobCount > 1) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'nomad',
                            operation: 'GET /v1/job',
                            status: 500,
                            reason: 'injected nomad get failure',
                        })
                    )
                }
                const job = jobs.get(input.jobId)
                return job === undefined ? null : structuredClone(job)
            }),
        getJobDeployment: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'deployment', jobId: input.jobId })
                if (failDeployment) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'nomad',
                            operation: 'GET /v1/job/deployment',
                            status: 500,
                            reason: 'injected nomad deployment failure',
                        })
                    )
                }
                const deployment = deployments.get(input.jobId)
                return deployment === undefined
                    ? null
                    : structuredClone(deployment)
            }),
        listAllocations: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'allocations', jobId: input.jobId })
                return structuredClone(allocations.get(input.jobId) ?? [])
            }),
        deleteJob: (input) =>
            Effect.gen(function* () {
                calls.push({ op: 'delete', jobId: input.jobId })
                if (failDelete) {
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'nomad',
                            operation: 'DELETE /v1/job',
                            status: 500,
                            reason: 'injected nomad delete failure',
                        })
                    )
                }
                jobs.delete(input.jobId)
                deployments.delete(input.jobId)
                allocations.delete(input.jobId)
            }),
    }
    return {
        shape,
        calls,
        jobs,
        deployments,
        allocations,
        setConfig(value: NomadRuntimeConfig | null) {
            if (value !== null) config = value
        },
        setConfigDependency(
            value: ReturnType<typeof dependencyMissing> | null
        ) {
            configDependency = value
        },
        setFailSubmit(value: boolean) {
            failSubmit = value
        },
        setFailDelete(value: boolean) {
            failDelete = value
        },
        setFailGetAfterSubmit(value: boolean) {
            failGetAfterSubmit = value
            getJobCount = 0
        },
        setFailDeployment(value: boolean) {
            failDeployment = value
        },
    }
}

function makeHarness(options?: {
    k8s?: ReturnType<typeof makeFakeKubernetes>
    nomad?: ReturnType<typeof makeFakeNomad>
}) {
    const repository = new InMemoryRuntimeDoorRepository()
    const k8s = options?.k8s ?? makeFakeKubernetes()
    const nomad = options?.nomad ?? makeFakeNomad()
    const service = new RuntimeDoorProvisioningService.live()
    const execute = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeDoorProvisioningRepository,
                    repository as never
                ),
                Effect.provideService(
                    KubernetesRuntimeDoorAdapter,
                    k8s.shape as never
                ),
                Effect.provideService(
                    NomadRuntimeDoorAdapter,
                    nomad.shape as never
                )
            ) as Effect.Effect<A, E>
        )
    return { repository, k8s, nomad, service, execute }
}

function applyInput(overrides: Record<string, unknown> = {}) {
    return {
        scope,
        provider: 'kubernetes' as const,
        clusterId: 'cluster-a',
        namespace: 'team-a',
        idempotencyKey: 'key-1',
        deployment: baseDeployment,
        ...overrides,
    } as Parameters<RuntimeDoorProvisioningServiceShape['applyDeployment']>[0]
}

describe('RuntimeDoorProvisioningService Kubernetes apply', () => {
    it('applies Deployment, Service and NetworkPolicy, persists mappings and replays idempotently', async () => {
        const h = makeHarness()
        const first = await h.execute(h.service.applyDeployment(applyInput()))
        expect(first.ok).toBe(true)
        expect(first.status).toBe('succeeded')
        expect(first.operation).toMatchObject({
            operation: 'apply',
            status: 'succeeded',
            idempotencyKey: 'key-1',
            refusalCode: null,
            dependency: null,
            manualPath: null,
        })
        expect(first.operation?.requestHash).toMatch(/^[0-9a-f]{64}$/)
        expect(first.operation?.actorId).toBe('system:internal')
        expect(first.resources.map((row) => row.resourceKind)).toEqual([
            'deployment',
            'service',
            'network_policy',
        ])
        for (const row of first.resources) {
            expect(row.status).toBe('active')
            expect(row.specHash).toMatch(/^[0-9a-f]{64}$/)
            expect(row.externalUid).toBeTruthy()
            expect(row.externalGeneration).toBeGreaterThanOrEqual(1)
            expect(row.externalVersion).toBeTruthy()
            expect(row.organizationId).toBe(scope.organizationId)
            expect(row.projectId).toBe(scope.projectId)
            expect(row.clusterId).toBe('cluster-a')
            expect(row.namespace).toBe('team-a')
            expect(row.lastSyncedAt).toBeTruthy()
        }
        const applyCalls = h.k8s.calls.filter((call) => call.op === 'apply')
        expect(applyCalls.map((call) => call.kind)).toEqual([
            'deployments',
            'services',
            'networkpolicies',
        ])
        const networkPolicy = applyCalls.find(
            (call) => call.kind === 'networkpolicies'
        )?.manifest
        expect(networkPolicy).toBeDefined()
        expect(
            (networkPolicy as { spec: { policyTypes: string[] } }).spec
                .policyTypes
        ).toEqual(['Ingress', 'Egress'])

        const callsBeforeReplay = h.k8s.calls.length
        const replay = await h.execute(h.service.applyDeployment(applyInput()))
        expect(replay.idempotentReplay).toBe(true)
        expect(replay.status).toBe('succeeded')
        expect(replay.ok).toBe(true)
        expect(h.k8s.calls.length).toBe(callsBeforeReplay)
        expect(h.repository.operations.size).toBe(1)

        const conflict = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    deployment: {
                        ...baseDeployment,
                        image: 'ghcr.io/acme/web:2',
                    },
                })
            )
        )
        expect(conflict.ok).toBe(false)
        expect(conflict.status).toBe('refused')
        expect(conflict.refusalCode).toBe('idempotency_conflict')
        expect(conflict.persisted).toBe(false)
        expect(h.k8s.calls.length).toBe(callsBeforeReplay)
        expect(h.repository.operations.size).toBe(1)

        const upstreamCallsBefore = h.k8s.calls.filter(
            (call) => call.op !== 'resolveConfig' && call.op !== 'hostPath'
        ).length
        const sameHashNewKey = await h.execute(
            h.service.applyDeployment(applyInput({ idempotencyKey: 'key-2' }))
        )
        expect(sameHashNewKey.ok).toBe(true)
        expect(sameHashNewKey.idempotentReplay).toBe(false)
        expect(
            h.k8s.calls.filter(
                (call) => call.op !== 'resolveConfig' && call.op !== 'hostPath'
            ).length
        ).toBe(upstreamCallsBefore)
        expect(h.repository.operations.size).toBe(2)
    })

    it('marks provisioned Deployment active only after reconcile confirms readiness', async () => {
        const k8s = makeFakeKubernetes({ unreadyDeployment: true })
        const h = makeHarness({ k8s })
        const applied = await h.execute(h.service.applyDeployment(applyInput()))
        expect(applied.ok).toBe(true)
        const deploymentRow = applied.resources.find(
            (row) => row.resourceKind === 'deployment'
        )
        expect(deploymentRow?.status).toBe('provisioned')
        const name = deploymentRow?.resourceName ?? ''
        const applyCallsBefore = k8s.calls.filter(
            (call) => call.op === 'apply'
        ).length

        const stillProvisioned = await h.execute(
            h.service.reconcileDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'reconcile-1',
            })
        )
        expect(stillProvisioned.ok).toBe(true)
        expect(
            stillProvisioned.resources.find(
                (row) => row.resourceKind === 'deployment'
            )?.status
        ).toBe('provisioned')

        k8s.markDeploymentReady(name)
        const reconciled = await h.execute(
            h.service.reconcileDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'reconcile-2',
            })
        )
        expect(reconciled.ok).toBe(true)
        expect(
            reconciled.resources.find(
                (row) => row.resourceKind === 'deployment'
            )?.status
        ).toBe('active')
        expect(k8s.calls.filter((call) => call.op === 'apply').length).toBe(
            applyCallsBefore
        )
        expect(reconciled.operation).toMatchObject({
            operation: 'reconcile',
            status: 'succeeded',
        })
    })

    it('persists partial apply success and failed row honestly on upstream failure', async () => {
        const h = makeHarness()
        const netName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'network_policy',
        })
        h.k8s.failApply.add(`networkpolicies/team-a/${netName}`)
        const result = await h.execute(h.service.applyDeployment(applyInput()))
        expect(result.ok).toBe(false)
        expect(result.status).toBe('failed')
        expect(result.refusalCode).toBe('upstream_failed')
        expect(result.manualPath).toBe(KUBERNETES_MANUAL_PATH)
        expect(result.operation).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        const byKind = new Map(
            result.resources.map((row) => [row.resourceKind, row])
        )
        expect(byKind.get('deployment')?.status).toBe('active')
        expect(byKind.get('service')?.status).toBe('active')
        expect(byKind.get('network_policy')).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(byKind.get('network_policy')?.lastError).toContain(
            'injected apply failure'
        )
        expect(h.repository.resources.size).toBe(3)
        expect(h.repository.operations.size).toBe(1)
    })

    it('refuses namespace mismatch, missing Kubernetes config and tenant scope mismatch typed', async () => {
        const h = makeHarness()
        const namespaceMismatch = await h.execute(
            h.service.applyDeployment(applyInput({ namespace: 'other' }))
        )
        expect(namespaceMismatch).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'namespace_not_allowed',
            dependency: 'kubernetes-namespace',
        })
        expect(namespaceMismatch.operation?.status).toBe('refused')
        expect(h.k8s.calls.filter((call) => call.op === 'apply')).toHaveLength(
            0
        )

        const missing = makeHarness()
        missing.k8s.setDependencyError(
            dependencyMissing({
                dependency: 'KUBERNETES_API_URL',
                manualPath: KUBERNETES_MANUAL_PATH,
                reason: 'No Kubernetes cluster configuration is present: set KUBERNETES_API_URL + KUBERNETES_TOKEN',
            })
        )
        const missingResult = await missing.execute(
            missing.service.applyDeployment(
                applyInput({ idempotencyKey: 'missing-key' })
            )
        )
        expect(missingResult).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: 'KUBERNETES_API_URL',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
        expect(missingResult.reason).toContain('KUBERNETES_API_URL')
        expect(missingResult.operation?.status).toBe('refused')

        const tenant = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'tenant-key',
                    principal: {
                        actorId: 'actor-1',
                        organizationId: 'org-other',
                    },
                })
            )
        )
        expect(tenant).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'tenant_scope_mismatch',
            operation: null,
            persisted: false,
        })
        expect(tenant.resources).toEqual([])
    })

    it('refuses foreign ownership labels and foreign mapping without overwriting', async () => {
        const h = makeHarness()
        const depName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'deployment',
        })
        const foreignObject = {
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            metadata: {
                name: depName,
                namespace: 'team-a',
                uid: 'foreign-uid',
                labels: {
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'runtime_app_door',
                    'deployer.organization_id': 'org-other',
                    'deployer.project_id': 'foreign-project',
                    'deployer.service_id': 'foreign-service',
                    'deployer.deployment_id': 'foreign-deployment',
                },
            },
            spec: { replicas: 1 },
            status: { readyReplicas: 1, availableReplicas: 1 },
        }
        h.k8s.objects.set(`deployments/team-a/${depName}`, foreignObject)
        const result = await h.execute(h.service.applyDeployment(applyInput()))
        expect(result).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
        expect(h.k8s.calls.filter((call) => call.op === 'apply')).toHaveLength(
            0
        )
        expect(h.k8s.objects.get(`deployments/team-a/${depName}`)).toEqual(
            foreignObject
        )
        expect(result.resources[0]).toMatchObject({
            resourceKind: 'deployment',
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })

        const h2 = makeHarness()
        const foreignMapping = await h2.execute(
            h2.repository.insertResource({
                id: 'foreign-row',
                organizationId: 'org-other',
                projectId: 'project-other',
                deploymentId: 'deployment-other',
                serviceId: 'service-other',
                workloadId: 'other',
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                resourceKind: 'deployment',
                resourceName: depName,
                externalUid: null,
                externalGeneration: null,
                externalVersion: null,
                specHash: specHashOf({ foreign: true }),
                status: 'pending',
                lastError: null,
                refusalCode: null,
                dependency: null,
                manualPath: null,
                lastSyncedAt: null,
                idempotencyKey: null,
            })
        )
        expect(foreignMapping.organizationId).toBe('org-other')
        const conflict = await h2.execute(
            h2.service.applyDeployment(applyInput())
        )
        expect(conflict).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
        expect(h2.k8s.calls.filter((call) => call.op === 'apply')).toHaveLength(
            0
        )
        expect(h2.repository.resources.get('foreign-row')?.organizationId).toBe(
            'org-other'
        )
    })

    it('refuses invalid egress policy before any upstream mutation', async () => {
        const h = makeHarness()
        const result = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    deployment: {
                        ...baseDeployment,
                        networkPolicy: {
                            egress: {
                                mode: 'static',
                                staticDestinations: [],
                            },
                        },
                    },
                })
            )
        )
        expect(result).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'egress_policy_invalid',
            dependency: 'egress-policy',
        })
        expect(result.manualPath).toContain('NetworkPolicy')
        expect(h.k8s.calls.filter((call) => call.op === 'apply')).toHaveLength(
            0
        )
        expect(result.resources).toEqual([])
    })

    it('marks rows unknown when reconcile cannot reach the upstream', async () => {
        const h = makeHarness()
        await h.execute(h.service.applyDeployment(applyInput()))
        const depName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'deployment',
        })
        h.k8s.failGet.add(`deployments/team-a/${depName}`)
        const result = await h.execute(
            h.service.reconcileDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'reconcile-fail',
            })
        )
        expect(result).toMatchObject({
            ok: false,
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(
            result.resources.find(
                (row) =>
                    row.deploymentId === scope.deploymentId &&
                    row.resourceKind === 'deployment'
            )?.status
        ).toBe('unknown')
    })

    it('deletes resources, tolerates missing external objects and refuses foreign delete', async () => {
        const h = makeHarness()
        await h.execute(h.service.applyDeployment(applyInput()))
        const deleted = await h.execute(
            h.service.deleteDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'delete-1',
            })
        )
        expect(deleted.ok).toBe(true)
        expect(deleted.status).toBe('succeeded')
        expect(deleted.resources.every((row) => row.status === 'deleted')).toBe(
            true
        )
        expect(h.k8s.objects.size).toBe(0)

        const missing = makeHarness()
        await missing.execute(
            missing.service.applyDeployment(
                applyInput({ idempotencyKey: 'seed' })
            )
        )
        missing.k8s.objects.clear()
        const deleteCallsBefore = missing.k8s.calls.filter(
            (call) => call.op === 'delete'
        ).length
        const idempotentDelete = await missing.execute(
            missing.service.deleteDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'delete-404',
            })
        )
        expect(idempotentDelete.ok).toBe(true)
        expect(
            missing.k8s.calls.filter((call) => call.op === 'delete').length
        ).toBe(deleteCallsBefore)
        expect(
            idempotentDelete.resources.every((row) => row.status === 'deleted')
        ).toBe(true)

        const foreign = makeHarness()
        await foreign.execute(
            foreign.service.applyDeployment(
                applyInput({ idempotencyKey: 'seed' })
            )
        )
        const depName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'deployment',
        })
        const stored = foreign.k8s.objects.get(`deployments/team-a/${depName}`)
        expect(stored).toBeDefined()
        const metadata = stored?.metadata as Record<string, unknown>
        foreign.k8s.objects.set(`deployments/team-a/${depName}`, {
            ...stored,
            metadata: {
                ...metadata,
                labels: {
                    ...(metadata.labels as Record<string, unknown>),
                    'deployer.organization_id': 'org-other',
                },
            },
        })
        const refused = await foreign.execute(
            foreign.service.deleteDeployment({
                scope,
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'delete-foreign',
            })
        )
        expect(refused).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
        expect(foreign.k8s.objects.has(`deployments/team-a/${depName}`)).toBe(
            true
        )
        expect(
            foreign.k8s.calls.some(
                (call) => call.op === 'delete' && call.kind === 'deployments'
            )
        ).toBe(false)
    })

    it('prunes removed NetworkPolicy, PDB, Service and Job mappings on update', async () => {
        const h = makeHarness()
        const fullDeployment = {
            ...baseDeployment,
            replicas: 2,
            podDisruptionBudget: true,
            placementJob: {},
        }
        const first = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'prune-1',
                    deployment: fullDeployment,
                })
            )
        )
        expect(first.ok).toBe(true)
        expect(first.resources.map((row) => row.resourceKind).sort()).toEqual([
            'deployment',
            'job',
            'network_policy',
            'pod_disruption_budget',
            'service',
        ])
        expect(h.k8s.objects.size).toBe(5)

        const second = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'prune-2',
                    deployment: {
                        ...baseDeployment,
                        replicas: 1,
                        service: false,
                        networkPolicy: false,
                        podDisruptionBudget: false,
                        placementJob: false,
                    },
                })
            )
        )
        expect(second.ok).toBe(true)
        expect(second.status).toBe('succeeded')
        const mappings = await h.execute(
            h.service.getDeploymentResources({
                scope,
                provider: 'kubernetes',
            })
        )
        const byKind = new Map(mappings.map((row) => [row.resourceKind, row]))
        expect(byKind.get('deployment')?.status).toBe('active')
        for (const kind of [
            'service',
            'pod_disruption_budget',
            'network_policy',
            'job',
        ] as const) {
            expect(byKind.get(kind)).toMatchObject({
                status: 'deleted',
                refusalCode: null,
                lastError: null,
            })
        }
        expect(
            h.k8s.calls
                .filter((call) => call.op === 'delete')
                .map((call) => call.kind)
                .sort()
        ).toEqual([
            'jobs',
            'networkpolicies',
            'poddisruptionbudgets',
            'services',
        ])
        expect(h.k8s.objects.size).toBe(1)
        expect(
            (second.operation?.detail as { removed?: unknown[] } | null)
                ?.removed
        ).toHaveLength(4)
    })

    it('persists failed prune row and returns honest failure when deleting a stale resource fails', async () => {
        const h = makeHarness()
        const first = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'prune-fail-1',
                    deployment: {
                        ...baseDeployment,
                        networkPolicy: false,
                    },
                })
            )
        )
        expect(first.ok).toBe(true)
        const serviceName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'service',
        })
        const serviceIdentity = `services/team-a/${serviceName}`
        h.k8s.failDelete.add(serviceIdentity)

        const second = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'prune-fail-2',
                    deployment: {
                        ...baseDeployment,
                        service: false,
                        networkPolicy: false,
                    },
                })
            )
        )
        expect(second).toMatchObject({
            ok: false,
            status: 'failed',
            refusalCode: 'upstream_failed',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
        expect(second.operation?.status).toBe('failed')
        const row = await h.execute(
            h.repository.findResourceByExternalIdentity({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                resourceKind: 'service',
                resourceName: serviceName,
            })
        )
        expect(row).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(row?.lastError).toContain('injected delete failure')
        expect(h.k8s.objects.has(serviceIdentity)).toBe(true)
    })

    it('deletes and recreates an immutable Kubernetes Job on spec change', async () => {
        const h = makeHarness()
        const first = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'job-1',
                    deployment: {
                        ...baseDeployment,
                        image: 'ghcr.io/acme/web:1',
                        placementJob: {},
                    },
                })
            )
        )
        expect(first.ok).toBe(true)
        const jobRow1 = first.resources.find(
            (row) => row.resourceKind === 'job'
        )
        expect(jobRow1).toBeDefined()
        const jobName = jobRow1?.resourceName ?? ''
        const jobIdentity = `jobs/team-a/${jobName}`
        expect(h.k8s.objects.has(jobIdentity)).toBe(true)
        const callsBefore = h.k8s.calls.length

        const second = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'job-2',
                    deployment: {
                        ...baseDeployment,
                        image: 'ghcr.io/acme/web:2',
                        placementJob: { backoffLimit: 1 },
                    },
                })
            )
        )
        expect(second.ok).toBe(true)
        const jobRow2 = second.resources.find(
            (row) => row.resourceKind === 'job'
        )
        expect(jobRow2?.specHash).not.toBe(jobRow1?.specHash)
        expect(jobRow2?.externalUid).toBeTruthy()
        expect(jobRow2?.externalUid).not.toBe(jobRow1?.externalUid)
        const jobOps = h.k8s.calls
            .slice(callsBefore)
            .filter(
                (call) =>
                    (call.op === 'delete' || call.op === 'apply') &&
                    call.kind === 'jobs'
            )
        expect(jobOps.map((call) => call.op)).toEqual(['delete', 'apply'])
        expect(h.k8s.objects.get(jobIdentity)).toMatchObject({
            metadata: { uid: jobRow2?.externalUid },
        })
        expect(
            [...h.k8s.objects.keys()].filter((key) => key.startsWith('jobs/'))
        ).toHaveLength(1)
        const jobMappings = [...h.repository.resources.values()].filter(
            (row) => row.resourceKind === 'job'
        )
        expect(jobMappings).toHaveLength(1)
        expect(jobMappings[0]?.externalUid).toBe(jobRow2?.externalUid)
        expect(jobMappings[0]?.specHash).toBe(jobRow2?.specHash)

        const failedHarness = makeHarness()
        const seeded = await failedHarness.execute(
            failedHarness.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'job-fail-1',
                    deployment: {
                        ...baseDeployment,
                        placementJob: {},
                    },
                })
            )
        )
        expect(seeded.ok).toBe(true)
        const failedJobName =
            seeded.resources.find((row) => row.resourceKind === 'job')
                ?.resourceName ?? ''
        failedHarness.k8s.failDelete.add(`jobs/team-a/${failedJobName}`)
        const failed = await failedHarness.execute(
            failedHarness.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'job-fail-2',
                    deployment: {
                        ...baseDeployment,
                        image: 'ghcr.io/acme/web:2',
                        placementJob: {},
                    },
                })
            )
        )
        expect(failed).toMatchObject({
            ok: false,
            status: 'failed',
            refusalCode: 'upstream_failed',
            manualPath: KUBERNETES_MANUAL_PATH,
        })
        expect(
            failedHarness.k8s.calls.filter(
                (call) => call.op === 'apply' && call.kind === 'jobs'
            )
        ).toHaveLength(1)
        const failedRow = await failedHarness.execute(
            failedHarness.repository.findResourceByExternalIdentity({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                resourceKind: 'job',
                resourceName: failedJobName,
            })
        )
        expect(failedRow).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
    })

    it('requires fully populated matching principal fields and refuses partial or cross-tenant claims', async () => {
        const h = makeHarness()
        const matching = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'principal-ok',
                    principal: {
                        actorId: 'actor-1',
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: scope.serviceId,
                        deploymentId: scope.deploymentId,
                    },
                })
            )
        )
        expect(matching.ok).toBe(true)
        expect(matching.operation?.actorId).toBe('actor-1')

        const partialPrincipals = [
            {
                actorId: ' ',
                organizationId: scope.organizationId,
                serviceId: scope.serviceId,
                deploymentId: scope.deploymentId,
            },
            {
                actorId: 'actor-1',
                organizationId: '',
                serviceId: scope.serviceId,
                deploymentId: scope.deploymentId,
            },
            {
                actorId: 'actor-1',
                organizationId: scope.organizationId,
                serviceId: '',
                deploymentId: scope.deploymentId,
            },
            {
                actorId: 'actor-1',
                organizationId: scope.organizationId,
                serviceId: scope.serviceId,
                deploymentId: '',
            },
        ]
        for (const [index, principal] of partialPrincipals.entries()) {
            const result = await h.execute(
                h.service.applyDeployment(
                    applyInput({
                        idempotencyKey: `principal-missing-${String(index)}`,
                        principal,
                    })
                )
            )
            expect(result).toMatchObject({
                ok: false,
                status: 'refused',
                refusalCode: 'invalid_principal',
                dependency: 'principal',
                operation: null,
                persisted: false,
            })
            expect(result.manualPath).toBeTruthy()
            expect(result.resources).toEqual([])
        }

        const mismatchedService = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'principal-mismatch-service',
                    principal: {
                        actorId: 'actor-1',
                        organizationId: scope.organizationId,
                        serviceId: 'other-service',
                        deploymentId: scope.deploymentId,
                    },
                })
            )
        )
        expect(mismatchedService).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'tenant_scope_mismatch',
            dependency: 'principal',
        })
        expect(mismatchedService.manualPath).toBeTruthy()

        const mismatchedDeployment = await h.execute(
            h.service.applyDeployment(
                applyInput({
                    idempotencyKey: 'principal-mismatch-deployment',
                    principal: {
                        actorId: 'actor-1',
                        organizationId: scope.organizationId,
                        serviceId: scope.serviceId,
                        deploymentId: 'other-deployment',
                    },
                })
            )
        )
        expect(mismatchedDeployment).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'tenant_scope_mismatch',
            dependency: 'principal',
        })
        expect(h.repository.operations.size).toBe(1)
    })
})

describe('RuntimeDoorProvisioningService runtime door', () => {
    it('provisions Kubernetes door ConfigMap and DaemonSet and reconciles/deletes honestly', async () => {
        const h = makeHarness()
        const result = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(result.ok).toBe(true)
        expect(result.status).toBe('succeeded')
        expect(result.resources.map((row) => row.resourceKind).sort()).toEqual([
            'configmap',
            'daemonset',
        ])
        for (const row of result.resources) {
            expect(row.status).toBe('active')
            expect(row.specHash).toMatch(/^[0-9a-f]{64}$/)
            expect(row.externalUid).toBeTruthy()
            expect(row.clusterId).toBe('cluster-a')
            expect(row.namespace).toBe('team-a')
        }
        const applied = h.k8s.calls.filter((call) => call.op === 'apply')
        expect(applied.map((call) => call.kind)).toEqual([
            'configmaps',
            'daemonsets',
        ])
        const configMapManifest = applied[0]?.manifest as {
            data: { hostPath: string }
            metadata: { labels: Record<string, string> }
        }
        expect(configMapManifest.data.hostPath).toBe('/var/lib/runtime')
        expect(configMapManifest.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'runtime_app_door',
        })
        const daemonSetManifest = applied[1]?.manifest as {
            spec: {
                template: {
                    spec: {
                        volumes: Array<{ hostPath: { path: string } }>
                    }
                }
            }
        }
        expect(
            daemonSetManifest.spec.template.spec.volumes[0]?.hostPath.path
        ).toBe('/var/lib/runtime')

        const reconciled = await h.execute(
            h.service.reconcileRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(reconciled.ok).toBe(true)
        expect(
            reconciled.resources.every((row) => row.status === 'active')
        ).toBe(true)

        h.k8s.objects.delete('configmaps/team-a/deployer-runtime-door')
        const afterGone = await h.execute(
            h.service.reconcileRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(
            afterGone.resources.find((row) => row.resourceKind === 'configmap')
                ?.status
        ).toBe('deleted')

        const again = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(again.ok).toBe(true)
    })

    it('refuses missing hostPath with typed dependency/manual path and persists refused row', async () => {
        const k8s = makeFakeKubernetes({ hostPath: null })
        const h = makeHarness({ k8s })
        const result = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(result).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: 'kubernetes-runtime-door-host-path',
            manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
        })
        expect(result.manualPath).toContain('KUBERNETES_RUNTIME_DOOR_HOST_PATH')
        expect(result.resources).toHaveLength(1)
        expect(result.resources[0]).toMatchObject({
            provider: 'kubernetes',
            resourceKind: 'daemonset',
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: 'kubernetes-runtime-door-host-path',
        })
        expect(k8s.calls.filter((call) => call.op === 'apply')).toHaveLength(0)
    })

    it('refuses foreign runtime door DaemonSet without overwriting it', async () => {
        const k8s = makeFakeKubernetes()
        k8s.objects.set('daemonsets/team-a/deployer-runtime-door', {
            apiVersion: 'apps/v1',
            kind: 'DaemonSet',
            metadata: {
                name: 'deployer-runtime-door',
                namespace: 'team-a',
                uid: 'foreign-daemonset',
                labels: {
                    'app.kubernetes.io/managed-by': 'someone-else',
                },
            },
            spec: {},
        })
        const h = makeHarness({ k8s })
        const result = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(result).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
        expect(
            k8s.calls.some(
                (call) => call.op === 'apply' && call.kind === 'daemonsets'
            )
        ).toBe(false)
        expect(
            k8s.objects.get('daemonsets/team-a/deployer-runtime-door')
        ).toMatchObject({
            metadata: { uid: 'foreign-daemonset' },
        })
        expect(
            result.resources.find((row) => row.resourceKind === 'daemonset')
                ?.status
        ).toBe('refused')
    })

    it('never fakes Nomad host volume provisioning and persists a refused row', async () => {
        const h = makeHarness()
        const result = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'nomad',
                namespace: 'batch',
            })
        )
        expect(result).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'nomad_host_volume_unavailable',
            dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
        })
        expect(result.manualPath).toContain('host_volume')
        expect(result.resources).toHaveLength(1)
        expect(result.resources[0]).toMatchObject({
            provider: 'nomad',
            clusterId: '',
            namespace: 'batch',
            resourceKind: 'host_volume',
            resourceName: 'deployer-runtime',
            status: 'refused',
            refusalCode: 'nomad_host_volume_unavailable',
            dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
        })
        expect(
            [...h.repository.runtimeDoorProvisionings.values()].some(
                (row) => row.status === 'active' || row.status === 'provisioned'
            )
        ).toBe(false)
        const reconciled = await h.execute(
            h.service.reconcileRuntimeDoor({
                provider: 'nomad',
                namespace: 'batch',
            })
        )
        expect(reconciled.status).toBe('refused')
        expect(reconciled.refusalCode).toBe('nomad_host_volume_unavailable')
        expect(
            reconciled.resources.every((row) => row.status === 'refused')
        ).toBe(true)
        expect(
            h.nomad.calls.filter((call) => call.op === 'submit')
        ).toHaveLength(0)
    })

    it('refuses runtime door reconcile when there are no provisioned rows instead of empty success', async () => {
        const h = makeHarness()
        const kubernetes = await h.execute(
            h.service.reconcileRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(kubernetes).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'no_runtime_door_resources',
            dependency: 'kubernetes',
            manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
        })
        expect(kubernetes.resources).toEqual([])
        expect(
            h.k8s.calls.filter(
                (call) => call.op === 'get' || call.op === 'apply'
            )
        ).toHaveLength(0)

        const nomad = await h.execute(
            h.service.reconcileRuntimeDoor({
                provider: 'nomad',
                namespace: 'batch',
            })
        )
        expect(nomad).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'no_runtime_door_resources',
            dependency: 'nomad',
            manualPath: NOMAD_RUNTIME_DOOR_MANUAL_PATH,
        })
        expect(nomad.resources).toEqual([])
        expect(h.repository.operations.size).toBe(0)
    })

    it('propagates typed revision conflict when runtime door mapping update persistently fails', async () => {
        const h = makeHarness()
        const provisioned = await h.execute(
            h.service.provisionRuntimeDoor({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
            })
        )
        expect(provisioned.ok).toBe(true)
        const originalUpdate = h.repository.updateRuntimeDoorProvisioning
        h.repository.updateRuntimeDoorProvisioning = (() =>
            Effect.succeed(
                null
            )) as typeof h.repository.updateRuntimeDoorProvisioning
        try {
            const reconciled = await h.execute(
                h.service.reconcileRuntimeDoor({
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'team-a',
                })
            )
            expect(reconciled).toMatchObject({
                ok: false,
                status: 'refused',
                refusalCode: 'revision_conflict',
                manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
            })
            expect(reconciled.reason).toContain(
                'changed while it was being updated'
            )
        } finally {
            h.repository.updateRuntimeDoorProvisioning = originalUpdate
        }
    })
})

describe('RuntimeDoorProvisioningService Nomad jobs', () => {
    function nomadInput(overrides: Record<string, unknown> = {}) {
        return {
            scope,
            provider: 'nomad' as const,
            namespace: 'batch',
            idempotencyKey: 'nomad-key-1',
            deployment: baseDeployment,
            ...overrides,
        } as Parameters<
            RuntimeDoorProvisioningServiceShape['applyDeployment']
        >[0]
    }

    it('submits a Nomad job, persists mapping/status and enforces idempotency', async () => {
        const h = makeHarness()
        const result = await h.execute(h.service.applyDeployment(nomadInput()))
        expect(result.ok).toBe(true)
        expect(result.status).toBe('succeeded')
        expect(result.resources).toHaveLength(1)
        const row = result.resources[0]
        expect(row).toMatchObject({
            provider: 'nomad',
            clusterId: '',
            namespace: 'batch',
            resourceKind: 'nomad_job',
            status: 'active',
        })
        expect(row?.externalUid).toBeTruthy()
        expect(row?.specHash).toMatch(/^[0-9a-f]{64}$/)
        const submitted = h.nomad.calls.find((call) => call.op === 'submit')
        expect(submitted).toBeDefined()
        const job = [...h.nomad.jobs.values()][0]
        expect(job).toMatchObject({
            ID: row?.resourceName,
            Namespace: 'batch',
            Datacenters: ['dc1'],
            Meta: {
                'deployer.managed': 'true',
                'deployer.managed_by': 'runtime_app_door',
                'deployer.organization_id': 'org-1',
                'deployer.project_id': scope.projectId,
                'deployer.service_id': scope.serviceId,
                'deployer.deployment_id': scope.deploymentId,
            },
        })
        const groups = job?.TaskGroups as Record<string, unknown>[]
        expect(groups[0]).toMatchObject({ Count: 1 })
        expect(
            (groups[0]?.Tasks as Record<string, unknown>[])[0]
        ).toMatchObject({
            Driver: 'docker',
            Config: {
                image: 'ghcr.io/acme/web:1',
                readonly_rootfs: true,
                cap_drop: ['ALL'],
            },
        })

        const callsBefore = h.nomad.calls.length
        const replay = await h.execute(h.service.applyDeployment(nomadInput()))
        expect(replay.idempotentReplay).toBe(true)
        expect(replay.ok).toBe(true)
        expect(h.nomad.calls.length).toBe(callsBefore)

        const conflict = await h.execute(
            h.service.applyDeployment(
                nomadInput({
                    deployment: {
                        ...baseDeployment,
                        image: 'ghcr.io/acme/web:2',
                    },
                })
            )
        )
        expect(conflict).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'idempotency_conflict',
        })
        expect(h.nomad.calls.length).toBe(callsBefore)

        const upstreamBefore = h.nomad.calls.filter(
            (call) => call.op !== 'resolveConfig'
        ).length
        const sameSpecNewKey = await h.execute(
            h.service.applyDeployment(
                nomadInput({ idempotencyKey: 'nomad-key-2' })
            )
        )
        expect(sameSpecNewKey.ok).toBe(true)
        expect(
            h.nomad.calls.filter((call) => call.op !== 'resolveConfig').length
        ).toBe(upstreamBefore)
    })

    it('refuses missing NOMAD_ADDR/NOMAD_TOKEN, foreign ownership and namespace mismatch', async () => {
        for (const dependency of ['NOMAD_ADDR', 'NOMAD_TOKEN'] as const) {
            const nomad = makeFakeNomad({
                configDependency: dependencyMissing({
                    dependency,
                    manualPath: NOMAD_MANUAL_PATH,
                    reason: `missing ${dependency}`,
                }),
            })
            const h = makeHarness({ nomad })
            const result = await h.execute(
                h.service.applyDeployment(nomadInput())
            )
            expect(result).toMatchObject({
                ok: false,
                status: 'refused',
                refusalCode: 'dependency_missing',
                dependency,
                manualPath: NOMAD_MANUAL_PATH,
            })
            expect(result.operation?.status).toBe('refused')
            expect(
                nomad.calls.filter((call) => call.op === 'submit')
            ).toHaveLength(0)
        }

        const foreign = makeHarness()
        const jobName = deriveRuntimeResourceName({
            scope,
            provider: 'nomad',
            resourceKind: 'nomad_job',
        })
        const foreignJob = {
            ID: jobName,
            Name: jobName,
            Namespace: 'batch',
            Status: 'running',
            JobModifyIndex: 7,
            Meta: {
                'deployer.managed': 'true',
                'deployer.managed_by': 'runtime_app_door',
                'deployer.organization_id': 'org-other',
                'deployer.project_id': 'other-project',
                'deployer.service_id': 'other-service',
                'deployer.deployment_id': 'other-deployment',
            },
        }
        foreign.nomad.jobs.set(jobName, foreignJob)
        const refused = await foreign.execute(
            foreign.service.applyDeployment(nomadInput())
        )
        expect(refused).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
        expect(
            foreign.nomad.calls.filter((call) => call.op === 'submit')
        ).toHaveLength(0)
        expect(foreign.nomad.jobs.get(jobName)).toEqual(foreignJob)
        expect(refused.resources[0]).toMatchObject({
            resourceKind: 'nomad_job',
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })

        const mismatch = makeHarness()
        const namespaceRefusal = await mismatch.execute(
            mismatch.service.applyDeployment(nomadInput({ namespace: 'other' }))
        )
        expect(namespaceRefusal).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'namespace_not_allowed',
            dependency: 'NOMAD_NAMESPACE',
        })
        expect(
            mismatch.nomad.calls.filter((call) => call.op === 'submit')
        ).toHaveLength(0)
    })

    it('persists failed row and operation on partial Nomad failure and reconciles dead jobs', async () => {
        const h = makeHarness()
        h.nomad.setFailGetAfterSubmit(true)
        const failed = await h.execute(h.service.applyDeployment(nomadInput()))
        expect(failed).toMatchObject({
            ok: false,
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(failed.resources[0]).toMatchObject({
            resourceKind: 'nomad_job',
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(failed.operation?.status).toBe('failed')
        expect([...h.nomad.jobs.values()]).toHaveLength(1)

        const healthy = makeHarness()
        await healthy.execute(healthy.service.applyDeployment(nomadInput()))
        const job = [...healthy.nomad.jobs.values()][0]
        const jobId = String(job?.ID)
        healthy.nomad.deployments.set(jobId, {
            Status: 'failed',
            StatusDescription: 'alloc crashed',
        })
        healthy.nomad.allocations.set(jobId, [
            { ID: 'alloc-1', ClientStatus: 'failed' },
        ])
        const reconciled = await healthy.execute(
            healthy.service.reconcileDeployment({
                scope,
                provider: 'nomad',
                namespace: 'batch',
                idempotencyKey: 'nomad-reconcile-1',
            })
        )
        expect(reconciled.ok).toBe(true)
        expect(reconciled.resources[0]).toMatchObject({
            resourceKind: 'nomad_job',
            status: 'failed',
            refusalCode: 'upstream_failed',
        })
        expect(reconciled.resources[0]?.lastError).toContain('alloc crashed')

        const deleteHarness = makeHarness()
        await deleteHarness.execute(
            deleteHarness.service.applyDeployment(nomadInput())
        )
        const deleted = await deleteHarness.execute(
            deleteHarness.service.deleteDeployment({
                scope,
                provider: 'nomad',
                namespace: 'batch',
                idempotencyKey: 'nomad-delete-1',
            })
        )
        expect(deleted.ok).toBe(true)
        expect(deleted.resources[0]?.status).toBe('deleted')
        expect(deleteHarness.nomad.jobs.size).toBe(0)
    })

    it('returns scoped resources and validates tenant scope on reads', async () => {
        const h = makeHarness()
        await h.execute(h.service.applyDeployment(applyInput()))
        const rows = await h.execute(
            h.service.getDeploymentResources({
                scope,
                provider: 'kubernetes',
            })
        )
        expect(rows).toHaveLength(3)
        expect(
            rows.every((row) => row.organizationId === scope.organizationId)
        ).toBe(true)
        const denied = await h.execute(
            h.service
                .getDeploymentResources({
                    scope,
                    principal: {
                        actorId: 'actor-1',
                        organizationId: 'org-other',
                    },
                })
                .pipe(Effect.flip)
        )
        expect(denied).toMatchObject({
            code: 'tenant_scope_mismatch',
        })
    })
})

describe('RuntimeDoorProvisioningService policy-only lifecycle mode', () => {
    it('applies only NetworkPolicy and PDB with the runner selector and replays idempotently', async () => {
        const h = makeHarness()
        const selectorLabels = {
            'app.kubernetes.io/name': 'deployer-svc-prod',
            'app.kubernetes.io/instance': 'deployer-svc-prod',
        }
        const input = applyInput({
            idempotencyKey: 'policy-key',
            includeWorkload: false,
            selectorLabels,
            deployment: {
                ...baseDeployment,
                replicas: 2,
                podDisruptionBudget: true,
            },
        })
        const result = await h.execute(h.service.applyDeployment(input))
        expect(result.ok).toBe(true)
        expect(result.status).toBe('succeeded')
        expect(result.resources.map((row) => row.resourceKind).sort()).toEqual([
            'network_policy',
            'pod_disruption_budget',
        ])
        const applyCalls = h.k8s.calls.filter((call) => call.op === 'apply')
        expect(applyCalls.map((call) => call.kind).sort()).toEqual([
            'networkpolicies',
            'poddisruptionbudgets',
        ])
        for (const call of applyCalls) {
            const spec = (call.manifest as { spec: Record<string, unknown> })
                .spec
            const selector = (spec.podSelector ?? spec.selector) as {
                matchLabels: Record<string, string>
            }
            expect(selector.matchLabels).toEqual(selectorLabels)
        }
        expect(result.operation?.detail?.includeWorkload).toBe(false)

        const callsBeforeReplay = h.k8s.calls.length
        const replay = await h.execute(h.service.applyDeployment(input))
        expect(replay.ok).toBe(true)
        expect(replay.idempotentReplay).toBe(true)
        expect(h.k8s.calls.length).toBe(callsBeforeReplay)

        const conflict = await h.execute(
            h.service.applyDeployment({
                ...input,
                includeWorkload: true,
            })
        )
        expect(conflict).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'idempotency_conflict',
        })
    })

    it('treats Nomad policy-only apply as a delegated no-op without submitting a duplicate job', async () => {
        const h = makeHarness()
        const result = await h.execute(
            h.service.applyDeployment({
                scope,
                provider: 'nomad',
                namespace: 'batch',
                idempotencyKey: 'nomad-policy-1',
                deployment: baseDeployment,
                includeWorkload: false,
            })
        )
        expect(result.ok).toBe(true)
        expect(result.resources).toEqual([])
        expect(
            h.nomad.calls.filter((call) => call.op === 'submit')
        ).toHaveLength(0)
        expect(result.operation?.detail).toMatchObject({
            provider: 'nomad',
            operation: 'apply',
            includeWorkload: false,
        })
    })
})
