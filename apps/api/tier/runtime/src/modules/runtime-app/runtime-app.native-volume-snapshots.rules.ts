import { createHash } from 'node:crypto'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { NativeVolumeSnapshotError } from './runtime-app.native-volume-snapshots.errors'

export const VOLUME_SNAPSHOT_MANAGED_BY = 'runtime_volume_snapshot'

export const KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH =
    'Install the Kubernetes VolumeSnapshot CRD and a CSI snapshot driver, ensure the bound namespace has RBAC for snapshot.storage.k8s.io, then create/restore snapshots with `kubectl apply -f <volumesnapshot>.yaml` / `kubectl apply -f <pvc>.yaml` in the bound namespace.'
export const NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH =
    'Configure NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME (and a CSI snapshot-capable volume/plugin when available), or take/restore/delete snapshots manually with `nomad volume snapshot create|delete` and the CSI plugin CLI.'

// eslint-disable-next-line no-control-regex -- reject control characters in snapshot identifiers
export const VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/
const NOMAD_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type VolumeSnapshotScope = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly workloadId: string
}

export function snapshotScopeOf(
    claims: WorkloadAssertionClaims
): VolumeSnapshotScope {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        environment: claims.environment,
        workloadId: claims.sub,
    }
}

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
    return createHash('sha256').update(value).digest('hex')
}

export function snapshotRequestHashOf(input: {
    readonly kind: string
    readonly provider: string
    readonly volumeName: string
    readonly snapshotClass?: string | null | undefined
    readonly targetVolumeName?: string | null | undefined
    readonly snapshotRef?: string | null | undefined
    readonly sourceOperationId?: string | null | undefined
}): string {
    return sha256Hex(
        canonicalJson({
            kind: input.kind,
            provider: input.provider,
            volumeName: input.volumeName,
            snapshotClass: input.snapshotClass ?? null,
            targetVolumeName: input.targetVolumeName ?? null,
            snapshotRef: input.snapshotRef ?? null,
            sourceOperationId: input.sourceOperationId ?? null,
        })
    )
}

export function sanitizeLabelValue(value: string): string {
    const normalized = value
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .replace(/[^A-Za-z0-9]+$/, '')
        .slice(0, 63)
    return normalized === '' ? 'unknown' : normalized
}

export function shortId(value: string): string {
    const clean = value.toLowerCase().replace(/[^a-z0-9]/g, '')
    return clean.slice(0, 8) !== ''
        ? clean.slice(0, 8)
        : sha256Hex(value).slice(0, 8)
}

export function volumeSnapshotOwnershipLabels(input: {
    readonly scope: VolumeSnapshotScope
    readonly resourceKind: string
    readonly resourceName: string
}): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': VOLUME_SNAPSHOT_MANAGED_BY,
        'deployer.organization_id': sanitizeLabelValue(
            input.scope.organizationId
        ),
        'deployer.project_id': sanitizeLabelValue(
            input.scope.projectId || 'none'
        ),
        'deployer.service_id': sanitizeLabelValue(input.scope.serviceId),
        'deployer.deployment_id': sanitizeLabelValue(input.scope.deploymentId),
        'deployer.workload_id': sanitizeLabelValue(input.scope.workloadId),
        'deployer.environment': sanitizeLabelValue(input.scope.environment),
        'deployer.resource_kind': sanitizeLabelValue(input.resourceKind),
        'deployer.resource_name': sanitizeLabelValue(input.resourceName),
    }
}

export type SnapshotOwnershipConflict = {
    readonly field: string
    readonly expected: string
    readonly actual: string | null
}

export function snapshotOwnershipConflictOf(input: {
    readonly existingLabels: Readonly<Record<string, string>> | null | undefined
    readonly scope: VolumeSnapshotScope
}): SnapshotOwnershipConflict | null {
    const labels = input.existingLabels ?? {}
    const expected: Record<string, string> = {
        'deployer.managed': 'true',
        'deployer.managed_by': VOLUME_SNAPSHOT_MANAGED_BY,
        'deployer.organization_id': sanitizeLabelValue(
            input.scope.organizationId
        ),
        'deployer.project_id': sanitizeLabelValue(
            input.scope.projectId || 'none'
        ),
        'deployer.service_id': sanitizeLabelValue(input.scope.serviceId),
        'deployer.deployment_id': sanitizeLabelValue(input.scope.deploymentId),
        'deployer.workload_id': sanitizeLabelValue(input.scope.workloadId),
    }
    for (const [key, value] of Object.entries(expected)) {
        if (labels[key] !== value) {
            return {
                field: key,
                expected: value,
                actual: labels[key] ?? null,
            }
        }
    }
    return null
}

export function assertSnapshotOwnership(input: {
    readonly existingLabels: Readonly<Record<string, string>> | null | undefined
    readonly scope: VolumeSnapshotScope
    readonly provider: 'kubernetes' | 'nomad'
    readonly resourceKind: string
    readonly resourceName: string
}): void {
    const conflict = snapshotOwnershipConflictOf(input)
    if (conflict === null) return
    const manualPath =
        input.provider === 'kubernetes'
            ? KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH
            : NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH
    throw new NativeVolumeSnapshotError(
        'ownership_conflict',
        `Existing ${input.provider} ${input.resourceKind} '${input.resourceName}' is not owned by organization '${input.scope.organizationId}' service '${input.scope.serviceId}' deployment '${input.scope.deploymentId}' (label ${conflict.field} is ${JSON.stringify(conflict.actual)}, expected ${JSON.stringify(conflict.expected)}); refusing to use or delete it`,
        409,
        {
            provider: input.provider,
            dependency: null,
            manualPath,
            field: conflict.field,
            expected: conflict.expected,
            actual: conflict.actual,
            resourceKind: input.resourceKind,
            resourceName: input.resourceName,
        }
    )
}

export function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

export function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

export function sanitizeSnapshotMessage(
    raw: unknown,
    fallback = 'Volume snapshot operation failed',
    max = 300
): string {
    if (typeof raw !== 'string') return fallback
    const cleaned = raw
        .replace(VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned === '') return fallback
    return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

export function validateKubernetesNamespace(value: string): string {
    const namespace = value.trim()
    if (
        namespace.length === 0 ||
        namespace.length > 63 ||
        !DNS_LABEL.test(namespace)
    ) {
        throw new NativeVolumeSnapshotError(
            'namespace_invalid',
            `Kubernetes namespace '${value}' is not a valid DNS-1123 label`,
            400,
            {
                dependency: 'KUBERNETES_NAMESPACE',
                manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
            }
        )
    }
    return namespace
}

export function validateKubernetesName(value: string, field: string): string {
    const name = value.trim()
    if (name.length === 0 || name.length > 253 || !DNS_SUBDOMAIN.test(name)) {
        throw new NativeVolumeSnapshotError(
            'name_invalid',
            `${field} must be a Kubernetes DNS-1123 subdomain (got '${value}')`,
            400,
            {
                dependency: null,
                manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                field,
            }
        )
    }
    return name
}

export function validateNomadName(value: string, field: string): string {
    const name = value.trim()
    if (name.length === 0 || name.length > 128 || !NOMAD_NAME.test(name)) {
        throw new NativeVolumeSnapshotError(
            'name_invalid',
            `${field} must use letters, digits, '_', '-' or '.' (got '${value}')`,
            400,
            {
                dependency: null,
                manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                field,
            }
        )
    }
    return name
}

export function isUuid(value: string | undefined | null): value is string {
    return typeof value === 'string' && UUID_SHAPE.test(value.trim())
}

export type VolumeSnapshotCursor = {
    readonly createdAt: Date
    readonly id: string
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
}

export function encodeVolumeSnapshotCursor(input: {
    readonly createdAt: Date
    readonly id: string
    readonly claims: WorkloadAssertionClaims
}): string {
    return Buffer.from(
        JSON.stringify({
            v: 1,
            createdAt: input.createdAt.toISOString(),
            id: input.id,
            organizationId: input.claims.organizationId,
            serviceId: input.claims.serviceId,
            deploymentId: input.claims.deploymentId,
        }),
        'utf8'
    ).toString('base64url')
}

export function decodeVolumeSnapshotCursor(
    token: string,
    claims: WorkloadAssertionClaims
): VolumeSnapshotCursor | null {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(token, 'base64url').toString('utf8')
        )
        const record = asRecord(parsed)
        if (
            record?.v !== 1 ||
            record.organizationId !== claims.organizationId ||
            record.serviceId !== claims.serviceId ||
            record.deploymentId !== claims.deploymentId
        ) {
            return null
        }
        const createdAtValue = record.createdAt
        const createdAt = new Date(
            typeof createdAtValue === 'string' ? createdAtValue : ''
        )
        const id = record.id
        if (
            !Number.isFinite(createdAt.getTime()) ||
            typeof id !== 'string' ||
            !UUID_SHAPE.test(id)
        ) {
            return null
        }
        return {
            createdAt,
            id,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
        }
    } catch {
        return null
    }
}

export function normalizeSnapshotIdempotencyKey(
    raw: string | undefined | null
):
    | { readonly ok: true; readonly key: string | null }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined || raw === null) return { ok: true, key: null }
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_idempotency_key',
            message: 'Idempotency key must be a string',
        }
    }
    const key = raw.trim()
    if (
        key.length === 0 ||
        key.length > 200 ||
        VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN.test(key)
    ) {
        return {
            ok: false,
            reason: 'invalid_idempotency_key',
            message: 'Idempotency key must be between 1 and 200 characters',
        }
    }
    return { ok: true, key }
}
