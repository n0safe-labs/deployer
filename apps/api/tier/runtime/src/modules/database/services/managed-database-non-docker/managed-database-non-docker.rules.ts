import { createHash } from 'node:crypto'


import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type {
    ManagedDatabaseRuntimeOperationKind,
    ManagedDatabaseRuntimeOperationStatus,
    ManagedDatabaseRuntimeProvider,
    ManagedDatabaseRuntimeResourceStatus,
} from '@deployer/schema/global/runtime/managed-database-non-docker'

import {
    DATABASE_DATA_PATHS,
    databaseEnvironment,
    databaseHealthcheck,
} from '../../managed-database/managed-database.rules'

import {
    KUBERNETES_MANAGED_DATABASE_MANUAL_PATH,
    NOMAD_MANAGED_DATABASE_MANUAL_PATH,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeValidationError,
    type ManagedDatabaseRuntimeAdapterError,
} from './managed-database-non-docker.errors'

import type { Effect } from 'effect'

export type {
    ManagedDatabaseRuntimeOperationKind,
    ManagedDatabaseRuntimeOperationStatus,
    ManagedDatabaseRuntimeProvider,
    ManagedDatabaseRuntimeResourceStatus,
}

export type ManagedDatabaseNonDockerDatabase = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly name: string
    readonly engine: ManagedDatabaseEngine
    readonly image: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly status: string
    readonly volumeName: string
    readonly metadata: Record<string, unknown> | null
}

export type ManagedDatabaseRuntimeApplyResult = {
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly clusterId: string | null
    readonly namespace: string | null
    readonly externalName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVolumeName: string | null
    readonly status: 'pending' | 'active' | 'failed' | 'unknown'
    readonly specHash: string
    readonly error: string | null
    readonly detail: Record<string, unknown>
}

export type ManagedDatabaseRuntimeDeleteResult = {
    readonly deleted: true
    readonly externalUid: string | null
}

export type ManagedDatabaseRuntimeAdapter = {
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly provision: (input: {
        readonly database: ManagedDatabaseNonDockerDatabase
        readonly clusterId?: string | undefined
        readonly requestedNamespace?: string | undefined
    }) => Effect.Effect<
        ManagedDatabaseRuntimeApplyResult,
        ManagedDatabaseRuntimeAdapterError
    >
    readonly update: (input: {
        readonly database: ManagedDatabaseNonDockerDatabase
        readonly clusterId?: string | undefined
        readonly requestedNamespace?: string | undefined
    }) => Effect.Effect<
        ManagedDatabaseRuntimeApplyResult,
        ManagedDatabaseRuntimeAdapterError
    >
    readonly observe: (input: {
        readonly database: ManagedDatabaseNonDockerDatabase
        readonly clusterId?: string | undefined
        readonly requestedNamespace?: string | undefined
    }) => Effect.Effect<
        ManagedDatabaseRuntimeApplyResult,
        ManagedDatabaseRuntimeAdapterError
    >
    readonly remove: (input: {
        readonly database: ManagedDatabaseNonDockerDatabase
        readonly clusterId?: string | undefined
        readonly requestedNamespace?: string | undefined
        readonly externalUid?: string | null | undefined
    }) => Effect.Effect<
        ManagedDatabaseRuntimeDeleteResult,
        ManagedDatabaseRuntimeAdapterError
    >
}

function hasControlCharacters(value: string): boolean {
    for (const char of value) {
        const code = char.charCodeAt(0)
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const NOMAD_NAMESPACE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,200}$/
const MAX_LABEL_VALUE = 63
const MAX_EXTERNAL_NAME = 63

export function canonicalJson(value: unknown): string {
    const normalize = (entry: unknown): unknown => {
        if (Array.isArray(entry)) return entry.map(normalize)
        if (entry !== null && typeof entry === 'object') {
            return Object.fromEntries(
                Object.entries(entry as Record<string, unknown>)
                    .filter(([, item]) => item !== undefined)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, item]) => [key, normalize(item)])
            )
        }
        return entry
    }
    return JSON.stringify(normalize(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function specHashOf(value: unknown): string {
    return sha256Hex(canonicalJson(value))
}

export function managedDatabaseRuntimeRequestHash(input: {
    readonly operation: ManagedDatabaseRuntimeOperationKind
    readonly organizationId: string
    readonly managedDatabaseId: string
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
}): string {
    return sha256Hex(
        canonicalJson({
            operation: input.operation,
            organizationId: input.organizationId,
            managedDatabaseId: input.managedDatabaseId,
            provider: input.provider,
            clusterId: input.clusterId ?? null,
            namespace: input.namespace ?? null,
        })
    )
}

export function validateManagedDatabaseId(raw: unknown): string {
    if (
        typeof raw !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            raw.trim()
        )
    ) {
        throw new ManagedDatabaseRuntimeValidationError(
            'invalid_managed_database_id',
            'managedDatabaseId must be a UUID'
        )
    }
    return raw.trim()
}

export function validateOrganizationId(raw: unknown): string {
    if (
        typeof raw !== 'string' ||
        raw.trim() === '' ||
        raw.length > 200 ||
        hasControlCharacters(raw)
    ) {
        throw new ManagedDatabaseRuntimeValidationError(
            'invalid_organization_id',
            'organizationId is required'
        )
    }
    return raw.trim()
}

export function validateProvider(raw: unknown): ManagedDatabaseRuntimeProvider {
    if (raw === 'kubernetes' || raw === 'nomad') return raw
    throw new ManagedDatabaseRuntimeValidationError(
        'invalid_provider',
        'provider must be kubernetes or nomad'
    )
}

export function normalizeRuntimeIdempotencyKey(raw: unknown): string {
    if (typeof raw !== 'string') {
        throw new ManagedDatabaseRuntimeValidationError(
            'invalid_idempotency_key',
            'idempotencyKey is required'
        )
    }
    const key = raw.trim()
    if (key !== raw || !IDEMPOTENCY_KEY.test(key)) {
        throw new ManagedDatabaseRuntimeValidationError(
            'invalid_idempotency_key',
            'idempotencyKey must be 1-200 printable ASCII characters with no whitespace'
        )
    }
    return key
}

export function managedDatabaseRuntimeExternalName(
    managedDatabaseId: string
): string {
    const compact = managedDatabaseId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
    return `deployer-db-${compact.slice(0, 16) || 'database'}`.slice(
        0,
        MAX_EXTERNAL_NAME
    )
}

function labelValue(raw: string): string {
    if (
        raw.length > 0 &&
        raw.length <= MAX_LABEL_VALUE &&
        /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/.test(raw)
    ) {
        return raw
    }
    return `h-${sha256Hex(raw).slice(0, 16)}`
}

export function managedDatabaseOwnershipLabels(input: {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly managedDatabaseId: string
}): Record<string, string> {
    return {
        'deployer-managed-by': 'deployer-runtime',
        'deployer-managed-database-id': labelValue(input.managedDatabaseId),
        'deployer-organization-id': labelValue(input.organizationId),
        'deployer-project-id': labelValue(input.projectId),
        'deployer-service-id': labelValue(input.serviceId),
    }
}

export function hasManagedDatabaseOwnership(
    actual: unknown,
    expected: Readonly<Record<string, string>>
): boolean {
    if (
        typeof actual !== 'object' ||
        actual === null ||
        Array.isArray(actual)
    ) {
        return false
    }
    const record = actual as Record<string, unknown>
    return Object.entries(expected).every(
        ([key, value]) => record[key] === value
    )
}

function assertDnsLabel(value: string, field: string): void {
    if (value.length === 0 || value.length > 63 || !DNS_LABEL.test(value)) {
        throw new ManagedDatabaseRuntimeRefusedError(
            'namespace_not_allowed',
            `${field} must be a DNS-1123 label (lowercase letters, digits and '-', at most 63 characters)`,
            'kubernetes-namespace',
            KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
        )
    }
}

export function boundKubernetesNamespace(input: {
    readonly configuredNamespace?: string | null | undefined
    readonly requestedNamespace?: string | null | undefined
}): string {
    const configured = input.configuredNamespace?.trim() ?? null
    const requested = input.requestedNamespace?.trim() ?? null
    if (configured !== null) assertDnsLabel(configured, 'configured namespace')
    if (requested !== null) assertDnsLabel(requested, 'requested namespace')
    if (configured !== null && requested !== null && configured !== requested) {
        throw new ManagedDatabaseRuntimeRefusedError(
            'namespace_not_allowed',
            `Requested namespace '${requested}' does not match the bound namespace '${configured}'`,
            'kubernetes-namespace',
            KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
        )
    }
    return configured ?? requested ?? 'default'
}

export function boundNomadNamespace(input: {
    readonly configuredNamespace?: string | null | undefined
    readonly requestedNamespace?: string | null | undefined
}): string | null {
    const configured = input.configuredNamespace?.trim() ?? null
    const requested = input.requestedNamespace?.trim() ?? null
    for (const candidate of [configured, requested]) {
        if (
            candidate !== null &&
            (candidate.length > 128 || !NOMAD_NAMESPACE.test(candidate))
        ) {
            throw new ManagedDatabaseRuntimeRefusedError(
                'namespace_not_allowed',
                `Nomad namespace '${candidate}' is invalid`,
                'nomad-namespace',
                NOMAD_MANAGED_DATABASE_MANUAL_PATH
            )
        }
    }
    if (configured !== null && requested !== null && configured !== requested) {
        throw new ManagedDatabaseRuntimeRefusedError(
            'namespace_not_allowed',
            `Requested namespace '${requested}' does not match the bound namespace '${configured}'`,
            'nomad-namespace',
            NOMAD_MANAGED_DATABASE_MANUAL_PATH
        )
    }
    return configured ?? requested ?? null
}

export type KubernetesStatefulSetStatusParse = {
    readonly status: 'pending' | 'active' | 'failed' | 'unknown'
    readonly externalName: string | null
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly error: string | null
    readonly detail: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function parseKubernetesManagedDatabaseStatus(
    statefulSet: Record<string, unknown> | null
): KubernetesStatefulSetStatusParse {
    if (statefulSet === null) {
        return {
            status: 'unknown',
            externalName: null,
            externalUid: null,
            externalGeneration: null,
            error: null,
            detail: { observed: false, status: 'not_found' },
        }
    }
    const metadata = asRecord(statefulSet.metadata)
    const spec = asRecord(statefulSet.spec)
    const status = asRecord(statefulSet.status)
    const externalName = stringField(metadata, 'name')
    const externalUid = stringField(metadata, 'uid')
    const rawGeneration = numberField(metadata, 'generation')
    const externalGeneration =
        rawGeneration !== null && Number.isInteger(rawGeneration)
            ? rawGeneration
            : null
    const desired = Math.max(1, numberField(spec, 'replicas') ?? 1)
    const ready = numberField(status, 'readyReplicas') ?? 0
    const updated = numberField(status, 'updatedReplicas') ?? 0
    const observedGeneration = numberField(status, 'observedGeneration')
    const currentRevision = stringField(status, 'currentRevision')
    const updateRevision = stringField(status, 'updateRevision')
    const conditions = Array.isArray(status?.conditions)
        ? status.conditions
              .map((entry) => asRecord(entry))
              .filter(
                  (entry): entry is Record<string, unknown> => entry !== null
              )
        : []
    const failedCondition = conditions.find((condition) => {
        const type = (stringField(condition, 'type') ?? '').toLowerCase()
        const conditionStatus = stringField(condition, 'status')
        return (
            conditionStatus === 'True' &&
            (type.includes('fail') || type.includes('error'))
        )
    })
    const failedMessage =
        failedCondition === undefined
            ? null
            : (stringField(failedCondition, 'message') ??
              stringField(failedCondition, 'reason') ??
              'StatefulSet reported a failed condition')
    const revisionMismatch =
        currentRevision !== null &&
        updateRevision !== null &&
        currentRevision !== updateRevision
    const observedStale =
        observedGeneration !== null &&
        externalGeneration !== null &&
        observedGeneration < externalGeneration
    let parsedStatus: 'pending' | 'active' | 'failed' | 'unknown'
    if (failedCondition !== undefined) {
        parsedStatus = 'failed'
    } else if (
        ready >= desired &&
        updated >= desired &&
        !revisionMismatch &&
        !observedStale
    ) {
        parsedStatus = 'active'
    } else {
        parsedStatus = 'pending'
    }
    return {
        status: parsedStatus,
        externalName,
        externalUid,
        externalGeneration,
        error: failedMessage,
        detail: {
            desiredReplicas: desired,
            readyReplicas: ready,
            updatedReplicas: updated,
            observedGeneration,
            currentRevision,
            updateRevision,
            conditions: conditions.map((condition) => ({
                type: stringField(condition, 'type'),
                status: stringField(condition, 'status'),
                reason: stringField(condition, 'reason'),
            })),
        },
    }
}

export function parseNomadManagedDatabaseStatus(input: {
    readonly job: Record<string, unknown> | null
    readonly allocations: readonly Record<string, unknown>[]
}): KubernetesStatefulSetStatusParse {
    if (input.job === null) {
        return {
            status: 'unknown',
            externalName: null,
            externalUid: null,
            externalGeneration: null,
            error: null,
            detail: { observed: false, status: 'not_found' },
        }
    }
    const externalName =
        stringField(input.job, 'ID') ?? stringField(input.job, 'Name')
    const modifyIndexRaw = input.job.ModifyIndex
    const modifyIndex =
        typeof modifyIndexRaw === 'number' && Number.isFinite(modifyIndexRaw)
            ? modifyIndexRaw
            : null
    const jobStatus = stringField(input.job, 'Status')
    const stopRequested = input.job.Stop === true
    const allocations = input.allocations.map((allocation) => ({
        id: stringField(allocation, 'ID'),
        clientStatus: stringField(allocation, 'ClientStatus'),
        desiredStatus: stringField(allocation, 'DesiredStatus'),
        modifyTime:
            typeof allocation.ModifyTime === 'number'
                ? allocation.ModifyTime
                : 0,
    }))
    const latest =
        [...allocations].sort(
            (left, right) => right.modifyTime - left.modifyTime
        )[0] ?? null
    const running = allocations.filter(
        (allocation) =>
            allocation.clientStatus === 'running' &&
            allocation.desiredStatus !== 'stop'
    ).length
    const failed = allocations.filter(
        (allocation) =>
            allocation.clientStatus === 'failed' ||
            allocation.clientStatus === 'lost'
    ).length
    let status: 'pending' | 'active' | 'failed' | 'unknown'
    if (stopRequested) {
        status = 'unknown'
    } else if (
        latest !== null &&
        (latest.clientStatus === 'failed' || latest.clientStatus === 'lost')
    ) {
        status = 'failed'
    } else if (running > 0) {
        status = 'active'
    } else if (jobStatus === 'dead') {
        status = 'failed'
    } else {
        status = 'pending'
    }
    return {
        status,
        externalName,
        externalUid: modifyIndex === null ? null : String(modifyIndex),
        externalGeneration: modifyIndex,
        error:
            status === 'failed'
                ? latest?.clientStatus === 'failed' ||
                  latest?.clientStatus === 'lost'
                    ? `Nomad allocation ${latest.id ?? 'unknown'} is ${latest.clientStatus}`
                    : 'Nomad job status is dead'
                : null,
        detail: {
            jobStatus,
            stopRequested,
            runningAllocations: running,
            failedAllocations: failed,
            totalAllocations: allocations.length,
            latestAllocation: latest,
        },
    }
}

export type KubernetesManagedDatabaseManifests = {
    readonly externalName: string
    readonly externalVolumeName: string
    readonly serviceName: string
    readonly secretName: string
    readonly pvcName: string
    readonly secret: Record<string, unknown>
    readonly service: Record<string, unknown>
    readonly pvc: Record<string, unknown>
    readonly statefulSet: Record<string, unknown>
    readonly specHash: string
}

function envPairs(
    engine: ManagedDatabaseEngine,
    input: {
        readonly databaseName: string
        readonly username: string
        readonly password: string
    }
): [string, string][] {
    return databaseEnvironment(engine, input).map((entry) => {
        const index = entry.indexOf('=')
        return [
            index === -1 ? entry : entry.slice(0, index),
            index === -1 ? '' : entry.slice(index + 1),
        ]
    })
}

export function buildKubernetesManagedDatabaseManifests(input: {
    readonly database: ManagedDatabaseNonDockerDatabase
    readonly namespace: string
    readonly storageClass: string
}): KubernetesManagedDatabaseManifests {
    const database = input.database
    const externalName = managedDatabaseRuntimeExternalName(database.id)
    const labels = managedDatabaseOwnershipLabels({
        organizationId: database.organizationId,
        projectId: database.projectId,
        serviceId: database.serviceId,
        managedDatabaseId: database.id,
    })
    const selectorLabels = {
        'deployer-managed-by': labels['deployer-managed-by'],
        'deployer-managed-database-id': labels['deployer-managed-database-id'],
    }
    const secretName = `${externalName}-credentials`
    const serviceName = `${externalName}-headless`
    const pvcName = `${externalName}-data`
    const env = envPairs(database.engine, {
        databaseName: database.databaseName,
        username: database.username,
        password: database.password,
    })
    const secretData = Object.fromEntries(env)
    const containerEnv = env.map(([key]) => ({
        name: key,
        valueFrom: { secretKeyRef: { name: secretName, key } },
    }))
    const health = databaseHealthcheck(database.engine, {
        databaseName: database.databaseName,
        username: database.username,
    })
    const isRedis = database.engine === 'redis'
    const container: Record<string, unknown> = {
        name: 'database',
        image: database.image,
        imagePullPolicy: 'IfNotPresent',
        ports: [{ name: 'db', containerPort: database.port, protocol: 'TCP' }],
        env: containerEnv,
        volumeMounts: [
            {
                name: 'data',
                mountPath: DATABASE_DATA_PATHS[database.engine],
            },
        ],
        readinessProbe: {
            exec: { command: health.test },
            initialDelaySeconds: 10,
            periodSeconds: Math.round(health.intervalMs / 1000),
            timeoutSeconds: Math.max(1, Math.round(health.timeoutMs / 1000)),
            failureThreshold: health.retries,
        },
        ...(isRedis
            ? {
                  command: ['sh', '-c'],
                  args: [
                      'exec redis-server --requirepass "$REDIS_PASSWORD" --appendonly yes',
                  ],
              }
            : {}),
    }
    const secret: Record<string, unknown> = {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: {
            name: secretName,
            namespace: input.namespace,
            labels,
        },
        type: 'Opaque',
        stringData: secretData,
    }
    const service: Record<string, unknown> = {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: {
            name: serviceName,
            namespace: input.namespace,
            labels,
        },
        spec: {
            clusterIP: 'None',
            selector: selectorLabels,
            ports: [
                {
                    name: 'db',
                    port: database.port,
                    targetPort: database.port,
                    protocol: 'TCP',
                },
            ],
        },
    }
    const pvc: Record<string, unknown> = {
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: {
            name: pvcName,
            namespace: input.namespace,
            labels,
        },
        spec: {
            accessModes: ['ReadWriteOnce'],
            storageClassName: input.storageClass,
            resources: { requests: { storage: '1Gi' } },
        },
    }
    const statefulSet: Record<string, unknown> = {
        apiVersion: 'apps/v1',
        kind: 'StatefulSet',
        metadata: {
            name: externalName,
            namespace: input.namespace,
            labels,
        },
        spec: {
            serviceName,
            replicas: 1,
            selector: { matchLabels: selectorLabels },
            template: {
                metadata: { labels },
                spec: {
                    terminationGracePeriodSeconds: 30,
                    containers: [container],
                    volumes: [
                        {
                            name: 'data',
                            persistentVolumeClaim: { claimName: pvcName },
                        },
                    ],
                },
            },
        },
    }
    const specHash = specHashOf({
        kind: 'KubernetesManagedDatabase',
        namespace: input.namespace,
        storageClass: input.storageClass,
        externalName,
        service,
        pvc,
        statefulSet,
        secretKeys: Object.keys(secretData).sort(),
    })
    return {
        externalName,
        externalVolumeName: pvcName,
        serviceName,
        secretName,
        pvcName,
        secret,
        service,
        pvc,
        statefulSet,
        specHash,
    }
}

export function buildNomadManagedDatabaseJob(input: {
    readonly database: ManagedDatabaseNonDockerDatabase
    readonly namespace: string | null
    readonly datacenter: string
    readonly hostVolume: string
}): {
    readonly job: Record<string, unknown>
    readonly specHash: string
    readonly externalName: string
} {
    const database = input.database
    const externalName = managedDatabaseRuntimeExternalName(database.id)
    const labels = managedDatabaseOwnershipLabels({
        organizationId: database.organizationId,
        projectId: database.projectId,
        serviceId: database.serviceId,
        managedDatabaseId: database.id,
    })
    const env = envPairs(database.engine, {
        databaseName: database.databaseName,
        username: database.username,
        password: database.password,
    })
    const taskEnv = Object.fromEntries(env)
    const safeEnv = Object.fromEntries(
        env.map(([key, value]) => [
            key,
            /(password|passwd|secret|token)/i.test(key) ? '<redacted>' : value,
        ])
    )
    const isRedis = database.engine === 'redis'
    const task: Record<string, unknown> = {
        Name: 'database',
        Driver: 'docker',
        Config: {
            image: database.image,
            ports: ['db'],
            volumes: [`data:${DATABASE_DATA_PATHS[database.engine]}`],
            env: taskEnv,
            ...(isRedis
                ? {
                      command: 'sh',
                      args: [
                          '-c',
                          'exec redis-server --requirepass "$REDIS_PASSWORD" --appendonly yes',
                      ],
                  }
                : {}),
        },
        Resources: {
            CPU: 500,
            MemoryMB: 512,
        },
    }
    const job: Record<string, unknown> = {
        ID: externalName,
        Name: externalName,
        Type: 'service',
        Datacenters: [input.datacenter],
        ...(input.namespace === null ? {} : { Namespace: input.namespace }),
        Meta: labels,
        TaskGroups: [
            {
                Name: 'database',
                Count: 1,
                Volumes: [
                    {
                        Name: 'data',
                        Type: 'host',
                        Source: input.hostVolume,
                        ReadOnly: false,
                    },
                ],
                Tasks: [task],
                Networks: [
                    {
                        Mode: 'bridge',
                        DynamicPorts: [{ Label: 'db', To: database.port }],
                    },
                ],
                Services: [
                    {
                        Name: externalName,
                        PortLabel: 'db',
                        Provider: 'nomad',
                        Tags: ['managed-database'],
                    },
                ],
            },
        ],
    }
    const specHash = specHashOf({
        kind: 'NomadManagedDatabase',
        namespace: input.namespace,
        datacenter: input.datacenter,
        hostVolume: input.hostVolume,
        job: {
            ...job,
            TaskGroups: [
                {
                    ...(job.TaskGroups as Record<string, unknown>[])[0],
                    Tasks: [
                        {
                            ...task,
                            Config: {
                                ...(task.Config as Record<string, unknown>),
                                env: safeEnv,
                            },
                        },
                    ],
                },
            ],
        },
    })
    return { job, specHash, externalName }
}
