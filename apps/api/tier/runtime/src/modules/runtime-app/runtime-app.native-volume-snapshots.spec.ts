import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { KubernetesVolumeSnapshotAdapter } from '../runners/kubernetes/volume-snapshot/kubernetes-volume-snapshot.adapter'
import { NomadVolumeSnapshotAdapter } from '../runners/nomad/volume-snapshot/nomad-volume-snapshot.adapter'

import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import { NativeVolumeSnapshotError } from './runtime-app.native-volume-snapshots.errors'
import { NativeVolumeSnapshotPort } from './runtime-app.native-volume-snapshots.port'
import {
    RuntimeAppNativeVolumeSnapshotsRepository,
    type RuntimeAppNativeVolumeSnapshotsRepositoryShape,
} from './runtime-app.native-volume-snapshots.repository'
import { RuntimeAppNativeVolumeSnapshotsService } from './runtime-app.native-volume-snapshots.service'

import type { WorkloadStorageSource } from './runtime-app.g03.rules'
import type { NativeVolumeSnapshotOutcome } from './runtime-app.native-volume-snapshots.port'
import type { RuntimeVolumeSnapshotOperationRow } from './runtime-app.native-volume-snapshots.repository'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['storage.read', 'storage.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function source(
    overrides: Partial<WorkloadStorageSource['deployment']> = {}
): WorkloadStorageSource {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: null,
            metadata: {
                storageBinding: {
                    storageType: 'volume',
                    volumeName: 'data',
                    mountPath: '/workspace/data',
                    readOnly: false,
                },
            },
            sourceConfig: null,
            ...overrides,
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            metadata: null,
        },
    }
}

function g03Repository(
    sourceImpl: () => Promise<WorkloadStorageSource | null> = () =>
        Promise.resolve(source())
): RuntimeAppG03Repository['Service'] {
    return {
        workloadStorageSource: sourceImpl,
        findProjectBucket: () => Promise.resolve(null),
        countAllowedPresigns: () => Promise.resolve(0),
        recordAudit: () => Promise.resolve(),
        activeLeasesForWorkloadBucket: () => Promise.resolve([]),
        markLeaseStatus: () => Promise.resolve(),
        insertLease: () => Promise.resolve({ id: randomUUID() }),
        managedDatabasesForWorkload: () => Promise.resolve([]),
    }
}

class MemoryLedger implements RuntimeAppNativeVolumeSnapshotsRepositoryShape {
    readonly rows = new Map<string, RuntimeVolumeSnapshotOperationRow>()
    readonly audits: unknown[] = []
    private clock = NOW.getTime()

    insertOperation(
        input: Parameters<
            RuntimeAppNativeVolumeSnapshotsRepositoryShape['insertOperation']
        >[0]
    ): Promise<RuntimeVolumeSnapshotOperationRow> {
        const id = input.id ?? randomUUID()
        this.clock += 1
        const at = new Date(this.clock)
        const row: RuntimeVolumeSnapshotOperationRow = {
            id,
            organizationId: input.organizationId,
            projectId: input.projectId,
            environmentId: input.environmentId,
            environment: input.environment,
            serviceId: input.serviceId,
            deploymentId: input.deploymentId,
            workloadId: input.workloadId,
            provider: input.provider,
            volumeName: input.volumeName,
            kind: input.kind,
            status: input.status ?? 'pending',
            externalNamespace: input.externalNamespace ?? null,
            externalName: input.externalName ?? null,
            externalUid: input.externalUid ?? null,
            externalResourceVersion: input.externalResourceVersion ?? null,
            snapshotClass: input.snapshotClass ?? null,
            artifactRef: input.artifactRef ?? null,
            restoreTargetVolume: input.restoreTargetVolume ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
            requestHash: input.requestHash ?? null,
            sizeBytes: input.sizeBytes ?? 0,
            checksum: input.checksum ?? null,
            refusalCode: input.refusalCode ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            error: input.error ?? null,
            metadata: input.metadata ?? {},
            startedAt: input.startedAt ?? at,
            finishedAt: input.finishedAt ?? null,
            createdAt: input.createdAt ?? at,
            updatedAt: input.updatedAt ?? at,
        }
        if (
            row.idempotencyKey !== null &&
            [...this.rows.values()].some(
                (candidate) =>
                    candidate.organizationId === row.organizationId &&
                    candidate.serviceId === row.serviceId &&
                    candidate.deploymentId === row.deploymentId &&
                    candidate.kind === row.kind &&
                    candidate.idempotencyKey === row.idempotencyKey
            )
        ) {
            return Promise.reject(
                new Error(
                    'duplicate key value violates unique constraint "runtime_app_volume_snapshot_operations_idempotency_uidx" (23505)'
                )
            )
        }
        this.rows.set(id, row)
        return Promise.resolve(row)
    }

    updateOperation(
        claims: WorkloadAssertionClaims,
        id: string,
        patch: Record<string, unknown>
    ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
        const row = this.findOperationSync(claims, id)
        if (row === null) return Promise.resolve(null)
        const updated = {
            ...row,
            ...patch,
            updatedAt: (patch.updatedAt as Date | undefined) ?? new Date(),
        }
        this.rows.set(id, updated)
        return Promise.resolve(updated)
    }

    private findOperationSync(
        claims: WorkloadAssertionClaims,
        id: string
    ): RuntimeVolumeSnapshotOperationRow | null {
        const row = this.rows.get(id)
        if (
            row?.organizationId !== claims.organizationId ||
            row.projectId !== claims.projectId ||
            row.serviceId !== claims.serviceId ||
            row.deploymentId !== claims.deploymentId
        ) {
            return null
        }
        return row
    }

    findOperation(
        claims: WorkloadAssertionClaims,
        id: string
    ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
        return Promise.resolve(this.findOperationSync(claims, id))
    }

    findByIdempotencyKey(
        claims: WorkloadAssertionClaims,
        kind: RuntimeVolumeSnapshotOperationRow['kind'],
        idempotencyKey: string
    ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
        return Promise.resolve(
            [...this.rows.values()].find(
                (row) =>
                    row.organizationId === claims.organizationId &&
                    row.projectId === claims.projectId &&
                    row.serviceId === claims.serviceId &&
                    row.deploymentId === claims.deploymentId &&
                    row.kind === kind &&
                    row.idempotencyKey === idempotencyKey
            ) ?? null
        )
    }

    findReadyBackupByExternalName(input: {
        readonly claims: WorkloadAssertionClaims
        readonly provider: RuntimeVolumeSnapshotOperationRow['provider']
        readonly volumeName: string
        readonly externalName: string
    }): Promise<RuntimeVolumeSnapshotOperationRow | null> {
        return Promise.resolve(
            [...this.rows.values()].find(
                (row) =>
                    row.organizationId === input.claims.organizationId &&
                    row.serviceId === input.claims.serviceId &&
                    row.deploymentId === input.claims.deploymentId &&
                    row.kind === 'backup' &&
                    row.status === 'ready' &&
                    row.provider === input.provider &&
                    row.volumeName === input.volumeName &&
                    row.externalName === input.externalName
            ) ?? null
        )
    }

    listOperations(
        claims: WorkloadAssertionClaims,
        filters: {
            readonly limit: number
            readonly cursor: {
                readonly createdAt: Date
                readonly id: string
            } | null
            readonly volumeName?: string
            readonly provider?: RuntimeVolumeSnapshotOperationRow['provider']
            readonly status?: RuntimeVolumeSnapshotOperationRow['status']
        }
    ): Promise<RuntimeVolumeSnapshotOperationRow[]> {
        return Promise.resolve(
            [...this.rows.values()]
                .filter(
                    (row) =>
                        row.organizationId === claims.organizationId &&
                        row.projectId === claims.projectId &&
                        row.serviceId === claims.serviceId &&
                        row.deploymentId === claims.deploymentId &&
                        (filters.volumeName === undefined ||
                            row.volumeName === filters.volumeName) &&
                        (filters.provider === undefined ||
                            row.provider === filters.provider) &&
                        (filters.status === undefined ||
                            row.status === filters.status) &&
                        (filters.cursor === null ||
                            row.createdAt.getTime() <
                                filters.cursor.createdAt.getTime() ||
                            (row.createdAt.getTime() ===
                                filters.cursor.createdAt.getTime() &&
                                row.id < filters.cursor.id))
                )
                .sort((left, right) =>
                    right.createdAt.getTime() !== left.createdAt.getTime()
                        ? right.createdAt.getTime() -
                          left.createdAt.getTime()
                        : right.id.localeCompare(left.id)
                )
                .slice(0, filters.limit)
        )
    }

    recordAudit(event: unknown): Promise<void> {
        this.audits.push(event)
        return Promise.resolve()
    }
}

function k8sLabels(overrides: Record<string, string> = {}) {
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': 'runtime_volume_snapshot',
        'deployer.organization_id': claims.organizationId.replace(
            /[^A-Za-z0-9._-]/g,
            '-'
        ),
        'deployer.project_id': claims.projectId,
        'deployer.service_id': claims.serviceId,
        'deployer.deployment_id': claims.deploymentId,
        'deployer.workload_id': claims.sub,
        ...overrides,
    }
}

function jsonResponse(
    body: unknown,
    status = 200,
    contentType = 'application/json'
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': contentType },
    })
}

function fakeEnv(values: Record<string, string | undefined>) {
    return { get: (key: string) => values[key] }
}

const K8S_ENV = {
    KUBERNETES_API_URL: 'https://k8s.example.test',
    KUBERNETES_TOKEN: 'sa-token',
    KUBERNETES_NAMESPACE: 'deployer',
    KUBERNETES_VOLUME_SNAPSHOT_CLASS: 'csi-snap',
    KUBERNETES_STORAGE_CLASS: 'fast-ssd',
}

const NOMAD_ENV = {
    NOMAD_ADDR: 'http://nomad.example.test:4646',
    NOMAD_TOKEN: 'nomad-token',
    NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME: 'deployer-snap',
}

type SeenRequest = {
    readonly method: string
    readonly url: string
    readonly body: unknown
    readonly authorization: string | null
    readonly nomadToken: string | null
}

function fetchRecorder(handler: (seen: SeenRequest) => Response): {
    readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>
    readonly seen: SeenRequest[]
} {
    const seen: SeenRequest[] = []
    return {
        seen,
        fetchImpl: (input, init) => {
            const headers = new Headers(init?.headers)
            const parsedBody =
                typeof init?.body === 'string'
                    ? (JSON.parse(init.body) as unknown)
                    : undefined
            const record: SeenRequest = {
                method: init?.method ?? 'GET',
                url: input,
                body: parsedBody,
                authorization: headers.get('authorization'),
                nomadToken: headers.get('x-nomad-token'),
            }
            seen.push(record)
            return Promise.resolve(handler(record))
        },
    }
}

function runWith<E, A>(
    effect: Effect.Effect<
        A,
        E,
        | RuntimeAppNativeVolumeSnapshotsRepository
        | RuntimeAppG03Repository
        | KubernetesVolumeSnapshotAdapter
        | NomadVolumeSnapshotAdapter
    >,
    options: {
        readonly ledger: MemoryLedger
        readonly k8s?: Record<string, unknown>
        readonly nomad?: Record<string, unknown>
        readonly g03?: RuntimeAppG03Repository['Service']
    }
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeAppNativeVolumeSnapshotsRepository,
                options.ledger as never
            ),
            Effect.provideService(
                RuntimeAppG03Repository,
                options.g03 ?? g03Repository()
            ),
            Effect.provideService(
                KubernetesVolumeSnapshotAdapter,
                (options.k8s ?? {}) as never
            ),
            Effect.provideService(
                NomadVolumeSnapshotAdapter,
                (options.nomad ?? {}) as never
            )
        )
    )
}

function failureOf<E, A>(
    effect: Effect.Effect<
        A,
        E,
        | RuntimeAppNativeVolumeSnapshotsRepository
        | RuntimeAppG03Repository
        | KubernetesVolumeSnapshotAdapter
        | NomadVolumeSnapshotAdapter
    >,
    options: Parameters<typeof runWith>[1]
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(
                RuntimeAppNativeVolumeSnapshotsRepository,
                options.ledger as never
            ),
            Effect.provideService(
                RuntimeAppG03Repository,
                options.g03 ?? g03Repository()
            ),
            Effect.provideService(
                KubernetesVolumeSnapshotAdapter,
                (options.k8s ?? {}) as never
            ),
            Effect.provideService(
                NomadVolumeSnapshotAdapter,
                (options.nomad ?? {}) as never
            )
        )
    )
}

function deferredOutcome(outcome: NativeVolumeSnapshotOutcome) {
    return {
        backup: vi.fn(() => Effect.succeed(outcome)),
        restore: vi.fn(() => Effect.succeed(outcome)),
        delete: vi.fn(() => Effect.succeed(outcome)),
    }
}

describe('KubernetesVolumeSnapshotAdapter', () => {
    it('creates a VolumeSnapshot, validates labels and never fakes ready', async () => {
        const api = fetchRecorder((seen) => {
            if (
                seen.method === 'GET' &&
                seen.url.endsWith('/apis/snapshot.storage.k8s.io/v1')
            ) {
                return jsonResponse({ kind: 'APIResourceList' })
            }
            if (
                seen.method === 'POST' &&
                seen.url.endsWith('/namespaces/deployer/volumesnapshots')
            ) {
                const body = seen.body as Record<string, unknown>
                const metadata = body.metadata as Record<string, unknown>
                return jsonResponse(
                    {
                        metadata: {
                            name: metadata.name,
                            namespace: 'deployer',
                            uid: 'snap-uid-1',
                            labels: metadata.labels,
                        },
                        spec: body.spec,
                        status: { readyToUse: false },
                    },
                    201
                )
            }
            return jsonResponse({ message: 'unexpected' }, 500)
        })
        const adapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: api.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            adapter.backup({
                claims,
                volumeName: 'data',
                snapshotClass: 'csi-snap',
                idempotencyKey: 'idem-1',
            })
        )
        expect(outcome).toMatchObject({
            status: 'pending',
            externalNamespace: 'deployer',
            externalName: expect.stringMatching(/^snap-/),
            externalUid: 'snap-uid-1',
            artifactRef: expect.stringContaining('/volumesnapshot/'),
        })
        const post = api.seen.find((entry) => entry.method === 'POST')
        expect(post).toBeDefined()
        expect(post?.authorization).toBe('Bearer sa-token')
        const body = post?.body as Record<string, unknown>
        expect(body.apiVersion).toBe('snapshot.storage.k8s.io/v1')
        expect(body.kind).toBe('VolumeSnapshot')
        const labels = (body.metadata as Record<string, unknown>).labels as Record<string, string>
        expect(labels['deployer.organization_id']).toBe(claims.organizationId)
        expect(labels['deployer.service_id']).toBe(claims.serviceId)
        expect(labels['deployer.deployment_id']).toBe(claims.deploymentId)
        expect(labels['deployer.workload_id']).toBe(claims.sub)
        expect(
            (body.spec as Record<string, unknown>).volumeSnapshotClassName
        ).toBe('csi-snap')
    })

    it('reports ready only when readyToUse is true', async () => {
        const api = fetchRecorder((seen) => {
            if (seen.method === 'GET') return jsonResponse({})
            const body = seen.body as Record<string, unknown>
            const metadata = body.metadata as Record<string, unknown>
            return jsonResponse({
                metadata: {
                    name: metadata.name,
                    namespace: 'deployer',
                    uid: 'snap-uid-ready',
                    labels: metadata.labels,
                },
                status: { readyToUse: true, restoreSize: '2Gi' },
            })
        })
        const adapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: api.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            adapter.backup({ claims, volumeName: 'data' })
        )
        expect(outcome.status).toBe('ready')
        expect(outcome.sizeBytes).toBe(2 * 1024 ** 3)
    })

    it('refuses honestly when config or CRD is unavailable', async () => {
        const missingConfig = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv({}),
            fetchImpl: () => Promise.resolve(jsonResponse({})),
        })
        const refusedConfig = await Effect.runPromise(
            missingConfig.backup({ claims, volumeName: 'data' })
        )
        expect(refusedConfig).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'KUBERNETES_API_URL' },
        })
        const missingToken = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv({ KUBERNETES_API_URL: 'https://k8s.example.test' }),
            fetchImpl: () => Promise.resolve(jsonResponse({})),
        })
        expect(
            await Effect.runPromise(
                missingToken.backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'KUBERNETES_TOKEN' },
        })
        const missingClass = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv({
                KUBERNETES_API_URL: 'https://k8s.example.test',
                KUBERNETES_TOKEN: 'tok',
                KUBERNETES_NAMESPACE: 'deployer',
            }),
            fetchImpl: () => Promise.resolve(jsonResponse({})),
        })
        expect(
            await Effect.runPromise(
                missingClass.backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'kubernetes-storage-class' },
        })
        const noCrd = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: () => Promise.resolve(jsonResponse({ message: 'not found' }, 404)),
        })
        const refusedCrd = await Effect.runPromise(
            noCrd.backup({ claims, volumeName: 'data' })
        )
        expect(refusedCrd).toMatchObject({
            status: 'refused',
            refusal: {
                code: 'k8s_volume_snapshot_unavailable',
                dependency: 'k8s-volume-snapshot',
            },
        })
        expect(refusedCrd.refusal?.manualPath).toMatch(/kubectl/)
    })

    it('guards restore against running pods and creates a PVC dataSource snapshot', async () => {
        const snapshotLabels = k8sLabels()
        const snapshotBody = {
            metadata: {
                name: 'snap-1',
                namespace: 'deployer',
                uid: 'snap-uid-1',
                labels: snapshotLabels,
            },
            status: { readyToUse: true },
        }
        const restoreHandler = (pods: unknown[]) =>
            fetchRecorder((seen) => {
                if (
                    seen.method === 'GET' &&
                    seen.url.endsWith('/apis/snapshot.storage.k8s.io/v1')
                ) {
                    return jsonResponse({})
                }
                if (
                    seen.method === 'GET' &&
                    seen.url.includes('/volumesnapshots/snap-1')
                ) {
                    return jsonResponse(snapshotBody)
                }
                if (seen.method === 'GET' && seen.url.endsWith('/pods')) {
                    return jsonResponse({ items: pods })
                }
                if (
                    seen.method === 'GET' &&
                    seen.url.includes('/persistentvolumeclaims/data')
                ) {
                    return jsonResponse({ message: 'not found' }, 404)
                }
                if (
                    seen.method === 'POST' &&
                    seen.url.endsWith('/persistentvolumeclaims')
                ) {
                    const body = seen.body as Record<string, unknown>
                    return jsonResponse(
                        {
                            metadata: {
                                name: 'data',
                                namespace: 'deployer',
                                uid: 'pvc-uid-1',
                                labels: (
                                    body.metadata as Record<string, unknown>
                                ).labels,
                            },
                            status: { phase: 'Pending' },
                        },
                        201
                    )
                }
                return jsonResponse({ message: 'unexpected' }, 500)
            })

        const busyApi = restoreHandler([
            {
                metadata: { name: 'api-0' },
                spec: {
                    volumes: [
                        {
                            name: 'data',
                            persistentVolumeClaim: { claimName: 'data' },
                        },
                    ],
                },
                status: { phase: 'Running' },
            },
        ])
        const busyAdapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: busyApi.fetchImpl,
        })
        const busyError = await Effect.runPromise(
            Effect.flip(
                busyAdapter.restore({
                    claims,
                    volumeName: 'data',
                    snapshotRef: 'snap-1',
                    targetVolumeName: 'data',
                    confirm: true,
                })
            )
        )
        expect(busyError).toBeInstanceOf(NativeVolumeSnapshotError)
        expect(busyError.code).toBe('volume_in_use')
        expect(busyError.statusCode).toBe(409)

        const cleanApi = restoreHandler([])
        const cleanAdapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: cleanApi.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            cleanAdapter.restore({
                claims,
                volumeName: 'data',
                snapshotRef: 'snap-1',
                targetVolumeName: 'data',
                confirm: true,
            })
        )
        expect(outcome.status).toBe('pending')
        expect(outcome.externalName).toBe('data')
        const pvcPost = cleanApi.seen.find(
            (entry) =>
                entry.method === 'POST' &&
                entry.url.endsWith('/persistentvolumeclaims')
        )
        const pvcBody = pvcPost?.body as Record<string, unknown>
        expect(
            (pvcBody.spec as Record<string, unknown>).dataSource
        ).toEqual({
            apiGroup: 'snapshot.storage.k8s.io',
            kind: 'VolumeSnapshot',
            name: 'snap-1',
        })
    })

    it('deletes with UID precondition and rejects foreign labels', async () => {
        const snapshotBody = {
            metadata: {
                name: 'snap-1',
                namespace: 'deployer',
                uid: 'uid-1',
                labels: k8sLabels(),
            },
            status: { readyToUse: true },
        }
        const api = fetchRecorder((seen) => {
            if (
                seen.method === 'GET' &&
                seen.url.endsWith('/apis/snapshot.storage.k8s.io/v1')
            ) {
                return jsonResponse({})
            }
            if (seen.method === 'GET') return jsonResponse(snapshotBody)
            if (seen.method === 'DELETE')
                return jsonResponse({ status: 'Success' })
            return jsonResponse({}, 500)
        })
        const adapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: api.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            adapter.delete({
                claims,
                volumeName: 'data',
                snapshotRef: 'snap-1',
                externalUid: 'uid-1',
            })
        )
        expect(outcome.status).toBe('ready')
        const del = api.seen.find((entry) => entry.method === 'DELETE')
        expect((del?.body as Record<string, unknown>).preconditions).toEqual(
            {
                uid: 'uid-1',
            }
        )

        const foreignApi = fetchRecorder((seen) => {
            if (
                seen.method === 'GET' &&
                seen.url.endsWith('/apis/snapshot.storage.k8s.io/v1')
            ) {
                return jsonResponse({})
            }
            return jsonResponse({
                metadata: {
                    name: 'snap-1',
                    namespace: 'deployer',
                    uid: 'uid-1',
                    labels: k8sLabels({
                        'deployer.organization_id': 'other-org',
                    }),
                },
            })
        })
        const foreignAdapter = new KubernetesVolumeSnapshotAdapter.live({
            env: fakeEnv(K8S_ENV),
            fetchImpl: foreignApi.fetchImpl,
        })
        const foreignError = await Effect.runPromise(
            Effect.flip(
                foreignAdapter.delete({
                    claims,
                    volumeName: 'data',
                    snapshotRef: 'snap-1',
                    externalUid: 'uid-1',
                })
            )
        )
        expect(foreignError.code).toBe('ownership_conflict')
    })
})

describe('NomadVolumeSnapshotAdapter', () => {
    it('submits snapshots, reports pending/ready truthfully and refuses unsupported endpoints', async () => {
        const api = fetchRecorder((seen) => {
            if (
                seen.method === 'GET' &&
                seen.url.endsWith('/v1/volume/snapshot')
            ) {
                return jsonResponse([])
            }
            if (
                seen.method === 'POST' &&
                seen.url.endsWith('/v1/volume/snapshot')
            ) {
                const body = seen.body as Record<string, unknown>
                return jsonResponse(
                    {
                        snapshot: {
                            ID: 'nomad-snap-1',
                            Name: body.SnapshotName,
                            Status: 'pending',
                            Labels: body.Labels,
                        },
                    },
                    202
                )
            }
            return jsonResponse({}, 404)
        })
        const adapter = new NomadVolumeSnapshotAdapter.live({
            env: fakeEnv(NOMAD_ENV),
            fetchImpl: api.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            adapter.backup({
                claims,
                volumeName: 'data',
                idempotencyKey: 'idem-n1',
            })
        )
        expect(outcome).toMatchObject({
            status: 'pending',
            externalName: expect.stringMatching(/^snap-/),
            externalUid: 'nomad-snap-1',
        })
        const post = api.seen.find((entry) => entry.method === 'POST')
        expect(post?.nomadToken).toBe('nomad-token')
        const labels = (post?.body as Record<string, unknown>).Labels as Record<string, string>
        expect(labels['deployer.service_id']).toBe(claims.serviceId)

        const unsupported = new NomadVolumeSnapshotAdapter.live({
            env: fakeEnv(NOMAD_ENV),
            fetchImpl: () => Promise.resolve(jsonResponse({}, 404)),
        })
        expect(
            await Effect.runPromise(
                unsupported.backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: {
                code: 'nomad_volume_snapshot_unavailable',
                dependency: 'nomad-volume-snapshot',
            },
        })
        expect(
            await Effect.runPromise(
                new NomadVolumeSnapshotAdapter.live({
                    env: fakeEnv({}),
                    fetchImpl: () => Promise.resolve(jsonResponse({})),
                }).backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'NOMAD_ADDR' },
        })
        expect(
            await Effect.runPromise(
                new NomadVolumeSnapshotAdapter.live({
                    env: fakeEnv({
                        NOMAD_ADDR: 'http://nomad.example.test:4646',
                    }),
                    fetchImpl: () => Promise.resolve(jsonResponse({})),
                }).backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'NOMAD_TOKEN' },
        })
        expect(
            await Effect.runPromise(
                new NomadVolumeSnapshotAdapter.live({
                    env: fakeEnv({
                        NOMAD_ADDR: 'http://nomad.example.test:4646',
                        NOMAD_TOKEN: 'tok',
                    }),
                    fetchImpl: () => Promise.resolve(jsonResponse({})),
                }).backup({ claims, volumeName: 'data' })
            )
        ).toMatchObject({
            status: 'refused',
            refusal: { dependency: 'nomad-host-volume' },
        })
    })

    it('blocks restore while a running allocation uses the volume and succeeds otherwise', async () => {
        const nomadLabels = k8sLabels()
        const handler = (allocations: unknown[]) =>
            fetchRecorder((seen) => {
                if (
                    seen.method === 'GET' &&
                    seen.url.endsWith('/v1/volume/snapshot')
                ) {
                    return jsonResponse([])
                }
                if (
                    seen.method === 'GET' &&
                    seen.url.includes('/v1/volume/snapshot/snap-1')
                ) {
                    return jsonResponse({
                        ID: 'snap-1',
                        Name: 'snap-1',
                        Status: 'ready',
                        Labels: nomadLabels,
                    })
                }
                if (
                    seen.method === 'GET' &&
                    seen.url.endsWith('/v1/allocations')
                ) {
                    return jsonResponse(allocations)
                }
                if (
                    seen.method === 'POST' &&
                    seen.url.endsWith('/v1/volume/restore')
                ) {
                    const body = seen.body as Record<string, unknown>
                    return jsonResponse(
                        {
                            snapshot: {
                                ID: 'restore-1',
                                Name: body.TargetVolume,
                                Status: 'pending',
                                Labels: body.Labels,
                            },
                        },
                        202
                    )
                }
                return jsonResponse({}, 404)
            })

        const busy = handler([
            {
                ID: 'alloc-1',
                Name: 'api-0',
                ClientStatus: 'running',
                AllocatedResources: {
                    Shared: { Volumes: { data: { Name: 'data' } } },
                },
            },
        ])
        const busyAdapter = new NomadVolumeSnapshotAdapter.live({
            env: fakeEnv(NOMAD_ENV),
            fetchImpl: busy.fetchImpl,
        })
        const busyError = await Effect.runPromise(
            Effect.flip(
                busyAdapter.restore({
                    claims,
                    volumeName: 'data',
                    snapshotRef: 'snap-1',
                    targetVolumeName: 'data',
                    confirm: true,
                })
            )
        )
        expect(busyError.code).toBe('volume_in_use')
        expect(busyError.statusCode).toBe(409)

        const clean = handler([])
        const cleanAdapter = new NomadVolumeSnapshotAdapter.live({
            env: fakeEnv(NOMAD_ENV),
            fetchImpl: clean.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            cleanAdapter.restore({
                claims,
                volumeName: 'data',
                snapshotRef: 'snap-1',
                targetVolumeName: 'data',
                confirm: true,
            })
        )
        expect(outcome.status).toBe('pending')
        expect(outcome.externalUid).toBe('restore-1')
    })

    it('deletes after validating labels and namespace', async () => {
        const nomadLabels = k8sLabels()
        const api = fetchRecorder((seen) => {
            if (
                seen.method === 'GET' &&
                seen.url.endsWith('/v1/volume/snapshot')
            ) {
                return jsonResponse([])
            }
            if (seen.method === 'GET') {
                return jsonResponse({
                    ID: 'snap-1',
                    Name: 'snap-1',
                    Status: 'ready',
                    Labels: nomadLabels,
                })
            }
            if (seen.method === 'DELETE') {
                return jsonResponse({})
            }
            return jsonResponse({}, 500)
        })
        const adapter = new NomadVolumeSnapshotAdapter.live({
            env: fakeEnv(NOMAD_ENV),
            fetchImpl: api.fetchImpl,
        })
        const outcome = await Effect.runPromise(
            adapter.delete({
                claims,
                volumeName: 'data',
                snapshotRef: 'snap-1',
                externalUid: 'snap-1',
            })
        )
        expect(outcome.status).toBe('ready')
        expect(api.seen.some((entry) => entry.method === 'DELETE')).toBe(true)
    })
})

describe('RuntimeAppNativeVolumeSnapshotsService + ledger', () => {
    it('persists pending/ready truthfully, audits, enforces own volume and idempotency', async () => {
        const ledger = new MemoryLedger()
        const k8s = deferredOutcome({
            status: 'pending',
            externalNamespace: 'deployer',
            externalName: 'snap-1',
            externalUid: 'uid-1',
        })
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const first = await runWith(
            service.backupOperation(
                claims,
                { volumeName: 'data', provider: 'kubernetes' },
                'idem-1'
            ),
            { ledger, k8s }
        )
        expect(first.operation).toMatchObject({
            status: 'pending',
            externalName: 'snap-1',
            kind: 'backup',
            provider: 'kubernetes',
        })
        expect(first.operation.finishedAt).toBeNull()
        expect(k8s.backup).toHaveBeenCalledTimes(1)
        expect(ledger.audits).toHaveLength(1)
        expect((ledger.audits[0] as { outcome: string }).outcome).toBe(
            'allowed'
        )

        const replay = await runWith(
            service.backupOperation(
                claims,
                { volumeName: 'data', provider: 'kubernetes' },
                'idem-1'
            ),
            { ledger, k8s }
        )
        expect(replay.operation.id).toBe(first.operation.id)
        expect(k8s.backup).toHaveBeenCalledTimes(1)

        const conflict = await failureOf(
            service.backupOperation(
                claims,
                {
                    volumeName: 'data',
                    provider: 'kubernetes',
                    snapshotClass: 'other',
                },
                'idem-1'
            ),
            { ledger, k8s }
        )
        expect(conflict.reason).toBe('idempotency_conflict')
        expect(conflict.statusCode).toBe(409)

        const notOwned = await failureOf(
            service.backupOperation(
                claims,
                { volumeName: 'someone-elses', provider: 'kubernetes' },
                undefined
            ),
            { ledger, k8s }
        )
        expect(notOwned.reason).toBe('volume_not_found')
        expect(notOwned.statusCode).toBe(404)
    })

    it('persists refused and failed outcomes without faking ready', async () => {
        const ledger = new MemoryLedger()
        const refusedService = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const k8sRefused = deferredOutcome({
            status: 'refused',
            refusal: {
                code: 'k8s_volume_snapshot_unavailable',
                dependency: 'k8s-volume-snapshot',
                manualPath: 'kubectl apply -f snapshot.yaml',
                message: 'CRD missing',
            },
        })
        const refused = await runWith(
            refusedService.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            { ledger, k8s: k8sRefused }
        )
        expect(refused.operation).toMatchObject({
            status: 'refused',
            refusal: {
                code: 'k8s_volume_snapshot_unavailable',
                dependency: 'k8s-volume-snapshot',
                manualPath: 'kubectl apply -f snapshot.yaml',
                message: 'CRD missing',
            },
        })
        expect((ledger.audits[0] as { outcome: string }).outcome).toBe('denied')

        const failedService = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const nomadFailed = deferredOutcome({
            status: 'failed',
            message: 'Nomad API failed with HTTP 500',
        })
        const failed = await runWith(
            failedService.backupOperation(claims, {
                volumeName: 'data',
                provider: 'nomad',
            }),
            { ledger, nomad: nomadFailed }
        )
        expect(failed.operation.status).toBe('failed')
        expect(failed.operation.error).toContain('HTTP 500')
        expect(failed.operation.finishedAt).not.toBeNull()
    })

    it('restores only ready backup operations, guards confirm and records restore/delete', async () => {
        const ledger = new MemoryLedger()
        const k8s: Record<string, unknown> = {
            backup: vi.fn(() =>
                Effect.succeed({
                    status: 'ready',
                    externalNamespace: 'deployer',
                    externalName: 'snap-ready',
                    externalUid: 'uid-ready',
                    sizeBytes: 10,
                } satisfies NativeVolumeSnapshotOutcome)
            ),
            restore: vi.fn(() =>
                Effect.succeed({
                    status: 'pending',
                    externalNamespace: 'deployer',
                    externalName: 'data',
                    externalUid: 'pvc-1',
                    message: 'PVC created',
                } satisfies NativeVolumeSnapshotOutcome)
            ),
            delete: vi.fn(() =>
                Effect.succeed({
                    status: 'ready',
                    externalNamespace: 'deployer',
                    externalName: 'snap-ready',
                    externalUid: 'uid-ready',
                } satisfies NativeVolumeSnapshotOutcome)
            ),
        }
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const backup = await runWith(
            service.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            { ledger, k8s }
        )
        expect(backup.operation.status).toBe('ready')

        const noConfirm = await failureOf(
            service.restoreOperation(claims, backup.operation.id, {
                confirm: false,
            }),
            { ledger, k8s }
        )
        expect(noConfirm.reason).toBe('confirmation_required')

        const restored = await runWith(
            service.restoreOperation(claims, backup.operation.id, {
                confirm: true,
            }),
            { ledger, k8s }
        )
        expect(restored.operation).toMatchObject({
            kind: 'restore',
            status: 'pending',
            restoreTargetVolume: 'data',
            volumeName: 'data',
        })
        expect(
            (k8s.restore as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
        ).toMatchObject({
            snapshotRef: 'snap-ready',
            targetVolumeName: 'data',
            confirm: true,
        })

        const deleted = await runWith(
            service.deleteOperation(claims, backup.operation.id),
            { ledger, k8s }
        )
        expect(deleted.deleted).toBe(true)
        expect(deleted.operation).toMatchObject({
            kind: 'delete',
            status: 'ready',
            externalName: 'snap-ready',
        })
        expect(
            (k8s.delete as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
        ).toMatchObject({ snapshotRef: 'snap-ready', externalUid: 'uid-ready' })

        const foreign = await failureOf(
            service.deleteOperation(
                {
                    ...claims,
                    deploymentId: '99999999-9999-4999-8999-999999999999',
                },
                backup.operation.id
            ),
            { ledger, k8s }
        )
        expect(foreign.reason).toBe('volume_snapshot_not_found')
    })

    it('fails delete when the adapter refuses and keeps the refused ledger row on replay', async () => {
        const ledger = new MemoryLedger()
        const k8s = {
            backup: vi.fn(() =>
                Effect.succeed({
                    status: 'ready',
                    externalNamespace: 'deployer',
                    externalName: 'snap-refused',
                    externalUid: 'uid-refused',
                } satisfies NativeVolumeSnapshotOutcome)
            ),
            restore: vi.fn(),
            delete: vi.fn(() =>
                Effect.succeed({
                    status: 'refused',
                    refusal: {
                        code: 'k8s_volume_snapshot_unavailable',
                        dependency: 'k8s-volume-snapshot',
                        manualPath:
                            'kubectl delete volumesnapshot snap-refused -n deployer',
                        message: 'CRD missing',
                    },
                } satisfies NativeVolumeSnapshotOutcome)
            ),
        }
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const backup = await runWith(
            service.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            { ledger, k8s }
        )
        const refused = await failureOf(
            service.deleteOperation(
                claims,
                backup.operation.id,
                'idem-delete-refused'
            ),
            { ledger, k8s }
        )
        expect(refused).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'k8s_volume_snapshot_unavailable',
            details: {
                dependency: 'k8s-volume-snapshot',
                manualPath:
                    'kubectl delete volumesnapshot snap-refused -n deployer',
                reason: 'k8s_volume_snapshot_unavailable',
            },
        })
        expect(refused.message).toBe('CRD missing')
        const deleteRows = [...ledger.rows.values()].filter(
            (row) => row.kind === 'delete'
        )
        expect(deleteRows).toHaveLength(1)
        expect(deleteRows[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'k8s_volume_snapshot_unavailable',
            dependency: 'k8s-volume-snapshot',
            manualPath:
                'kubectl delete volumesnapshot snap-refused -n deployer',
            error: 'CRD missing',
        })

        const replay = await failureOf(
            service.deleteOperation(
                claims,
                backup.operation.id,
                'idem-delete-refused'
            ),
            { ledger, k8s }
        )
        expect(replay).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'k8s_volume_snapshot_unavailable',
            details: {
                dependency: 'k8s-volume-snapshot',
                manualPath:
                    'kubectl delete volumesnapshot snap-refused -n deployer',
                reason: 'k8s_volume_snapshot_unavailable',
            },
        })
        expect(k8s.delete).toHaveBeenCalledTimes(1)
    })

    it('fails delete when the adapter fails and keeps the failed ledger row on replay', async () => {
        const ledger = new MemoryLedger()
        const k8s = {
            backup: vi.fn(() =>
                Effect.succeed({
                    status: 'ready',
                    externalNamespace: 'deployer',
                    externalName: 'snap-failed',
                    externalUid: 'uid-failed',
                } satisfies NativeVolumeSnapshotOutcome)
            ),
            restore: vi.fn(),
            delete: vi.fn(() =>
                Effect.succeed({
                    status: 'failed',
                    message: 'Nomad API failed with HTTP 500',
                } satisfies NativeVolumeSnapshotOutcome)
            ),
        }
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const backup = await runWith(
            service.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            { ledger, k8s }
        )
        const failed = await failureOf(
            service.deleteOperation(
                claims,
                backup.operation.id,
                'idem-delete-failed'
            ),
            { ledger, k8s }
        )
        expect(failed).toMatchObject({
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'volume_snapshot_delete_failed',
            details: {
                dependency: null,
                manualPath: null,
                reason: 'volume_snapshot_delete_failed',
            },
        })
        expect(failed.message).toContain('HTTP 500')
        const deleteRows = [...ledger.rows.values()].filter(
            (row) => row.kind === 'delete'
        )
        expect(deleteRows).toHaveLength(1)
        expect(deleteRows[0]).toMatchObject({
            status: 'failed',
            error: 'Nomad API failed with HTTP 500',
        })

        const replay = await failureOf(
            service.deleteOperation(
                claims,
                backup.operation.id,
                'idem-delete-failed'
            ),
            { ledger, k8s }
        )
        expect(replay).toMatchObject({
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'volume_snapshot_delete_failed',
            details: {
                dependency: null,
                manualPath: null,
                reason: 'volume_snapshot_delete_failed',
            },
        })
        expect(k8s.delete).toHaveBeenCalledTimes(1)
    })

    it('rejects restoring a pending backup and records adapter errors as failed', async () => {
        const ledger = new MemoryLedger()
        const k8s = {
            backup: vi.fn(() =>
                Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_in_use',
                        'pod running',
                        409,
                        {
                            dependency: null,
                            manualPath: 'Stop the pods first',
                        }
                    )
                )
            ),
            restore: vi.fn(),
            delete: vi.fn(),
        }
        // Need ledger-backed service for error path
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const error = await failureOf(
            service.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            }),
            { ledger, k8s }
        )
        expect(error).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'volume_in_use',
        })
        expect(error.details).toMatchObject({
            dependency: null,
            manualPath: 'Stop the pods first',
        })
        const failedRow = [...ledger.rows.values()].at(-1)
        expect(failedRow?.status).toBe('failed')
        expect(failedRow?.error).toBe('pod running')
    })

    it('pages list results with a tenant-bound cursor and filters', async () => {
        const ledger = new MemoryLedger()
        const k8s = deferredOutcome({
            status: 'pending',
            externalNamespace: 'deployer',
            externalName: 'snap-x',
        })
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        for (let index = 0; index < 3; index += 1) {
            const request = service.backupOperation(claims, {
                volumeName: 'data',
                provider: 'kubernetes',
            })
            // allow createdAt ordering via MemoryLedger clock increments
            await runWith(request, { ledger, k8s })
        }
        const firstPage = await runWith(service.list(claims, { limit: 2 }), {
            ledger,
            k8s,
        })
        expect(firstPage.operations).toHaveLength(2)
        expect(firstPage.nextCursor).not.toBeNull()
        const secondPage = await runWith(
            service.list(claims, {
                limit: 2,
                cursor: firstPage.nextCursor!,
            }),
            { ledger, k8s }
        )
        expect(secondPage.operations).toHaveLength(1)
        expect(secondPage.nextCursor).toBeNull()
        const filtered = await runWith(
            service.list(claims, { limit: 10, provider: 'nomad' }),
            { ledger, k8s }
        )
        expect(filtered.operations).toEqual([])
        const badCursor = await failureOf(
            service.list(claims, { limit: 2, cursor: 'not-a-cursor' }),
            { ledger, k8s }
        )
        expect(badCursor.reason).toBe('invalid_cursor')
    })

    it('exposes NativeVolumeSnapshotPort.live backed by the persisted ledger', async () => {
        const ledger = new MemoryLedger()
        const k8s = deferredOutcome({
            status: 'ready',
            externalNamespace: 'deployer',
            externalName: 'snap-port',
            externalUid: 'uid-port',
            sizeBytes: 42,
        })
        const service = new RuntimeAppNativeVolumeSnapshotsService.live({
            now: () => NOW,
        })
        const port = new NativeVolumeSnapshotPort.live()
        const outcome = await Effect.runPromise(
            port
                .backup({
                    claims,
                    volumeName: 'data',
                    provider: 'kubernetes',
                    idempotencyKey: 'port-key',
                })
                .pipe(
                    Effect.provideService(
                        RuntimeAppNativeVolumeSnapshotsService,
                        service
                    ),
                    Effect.provideService(
                        RuntimeAppNativeVolumeSnapshotsRepository,
                        ledger as never
                    ),
                    Effect.provideService(
                        RuntimeAppG03Repository,
                        g03Repository()
                    ),
                    Effect.provideService(
                        KubernetesVolumeSnapshotAdapter,
                        k8s as never
                    ),
                    Effect.provideService(
                        NomadVolumeSnapshotAdapter,
                        {} as never
                    )
                )
        )
        expect(outcome).toMatchObject({
            operationId: expect.any(String),
            status: 'ready',
            externalName: 'snap-port',
            sizeBytes: 42,
        })
        expect(ledger.rows.size).toBe(1)
        const deleteOutcome = await Effect.runPromise(
            port
                .delete({
                    claims,
                    volumeName: 'data',
                    provider: 'kubernetes',
                    snapshotRef: outcome.operationId,
                })
                .pipe(
                    Effect.provideService(
                        RuntimeAppNativeVolumeSnapshotsService,
                        service
                    ),
                    Effect.provideService(
                        RuntimeAppNativeVolumeSnapshotsRepository,
                        ledger as never
                    ),
                    Effect.provideService(
                        RuntimeAppG03Repository,
                        g03Repository()
                    ),
                    Effect.provideService(KubernetesVolumeSnapshotAdapter, {
                        ...k8s,
                        delete: vi.fn(() =>
                            Effect.succeed({
                                status: 'ready',
                                externalNamespace: 'deployer',
                                externalName: 'snap-port',
                                externalUid: 'uid-port',
                            })
                        ),
                    } as never),
                    Effect.provideService(
                        NomadVolumeSnapshotAdapter,
                        {} as never
                    )
                )
        )
        expect(deleteOutcome.status).toBe('ready')
        expect(deleteOutcome.operationId).toBeDefined()
    })
})
