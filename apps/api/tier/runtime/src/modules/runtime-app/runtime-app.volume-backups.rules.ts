import { createHash } from 'node:crypto'

import type {
    RuntimeVolumeBackup,
    RuntimeVolumeBackupCompression,
    RuntimeVolumeBackupDestination,
    RuntimeVolumeBackupProvider,
    RuntimeVolumeBackupRun,
    RuntimeVolumeBackupRunKind,
    RuntimeVolumeBackupRunStatus,
    RuntimeVolumeBackupStatus,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'
import type {
    RuntimeAppVolumeBackupRow,
    RuntimeAppVolumeBackupRunRow,
} from '@deployer/schema/global/runtime/runtime-app-volume-backups'

export const RUNTIME_VOLUME_BACKUP_QUOTA_PER_VOLUME = 10
export const RUNTIME_VOLUME_BACKUP_MAX_ACTIVE_RUNS = 2

export const VOLUME_BACKUP_PROVIDERS: readonly RuntimeVolumeBackupProvider[] = [
    'local',
    'docker',
    'kubernetes',
    'nomad',
    's3',
]
export const VOLUME_BACKUP_DESTINATIONS: readonly RuntimeVolumeBackupDestination[] =
    ['local', 's3']
export const VOLUME_BACKUP_COMPRESSIONS: readonly RuntimeVolumeBackupCompression[] =
    ['none', 'gzip', 'zstd']

export const VOLUME_BACKUP_STORE_MANUAL_PATH =
    'Set RUNTIME_APP_VOLUME_BACKUP_DIR to a writable backup directory'
export const VOLUME_BACKUP_S3_MANUAL_PATH =
    'Configure S3-compatible backup destination'
export const VOLUME_SOURCE_MANUAL_PATH =
    'Bind a writable local, volume or NFS storage mount to this workload and ensure it exists'
export const VOLUME_STATE_MANUAL_PATH =
    'Connect the runtime deployment state provider, then retry'
export const DRILL_TARGET_MANUAL_PATH =
    'Ensure the backup store can extract archives into an isolated temporary directory'
export const NATIVE_SNAPSHOT_MANUAL_PATH =
    'Configure the node admin transport for native volume snapshots'

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// eslint-disable-next-line no-control-regex -- reject control characters in volume backup values
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/

export type VolumeBackupRuleResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: string; readonly message: string }

export function isVolumeBackupUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_SHAPE.test(value)
}

export function validateVolumeBackupId(
    raw: unknown
): VolumeBackupRuleResult<string> {
    if (!isVolumeBackupUuid(raw)) {
        return {
            ok: false,
            reason: 'invalid_backup_id',
            message: 'Volume backup id must be a UUID',
        }
    }
    return { ok: true, value: raw }
}

export function validateVolumeBackupName(
    raw: unknown
): VolumeBackupRuleResult<string> {
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message: 'Volume name is required',
        }
    }
    const value = raw.trim()
    if (
        value.length === 0 ||
        value.length > 255 ||
        CONTROL_CHAR_PATTERN.test(value)
    ) {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message: 'Volume name must be 1-255 printable characters',
        }
    }
    return { ok: true, value }
}

export function validateBackupCreateInput(input: {
    readonly volumeName?: unknown
    readonly destination?: unknown
    readonly compression?: unknown
    readonly provider?: unknown
}): VolumeBackupRuleResult<{
    readonly volumeName: string
    readonly destination: RuntimeVolumeBackupDestination
    readonly compression: RuntimeVolumeBackupCompression
    readonly provider: RuntimeVolumeBackupProvider
}> {
    const record = input as Record<string, unknown>
    const allowed = new Set([
        'volumeName',
        'destination',
        'compression',
        'provider',
    ])
    if (Object.keys(record).some((key) => !allowed.has(key))) {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message: 'Volume backup request contains an unsupported field',
        }
    }
    const volumeName = validateVolumeBackupName(input.volumeName)
    if (!volumeName.ok) return volumeName
    const destination = input.destination ?? 'local'
    if (
        typeof destination !== 'string' ||
        !(VOLUME_BACKUP_DESTINATIONS as readonly string[]).includes(destination)
    ) {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message: 'Backup destination must be local or s3',
        }
    }
    const compression = input.compression ?? 'gzip'
    if (
        typeof compression !== 'string' ||
        !(VOLUME_BACKUP_COMPRESSIONS as readonly string[]).includes(compression)
    ) {
        return {
            ok: false,
            reason: 'unsupported_compression',
            message: 'Backup compression must be none, gzip or zstd',
        }
    }
    const provider = input.provider ?? 'local'
    if (
        typeof provider !== 'string' ||
        !(VOLUME_BACKUP_PROVIDERS as readonly string[]).includes(provider)
    ) {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message:
                'Backup provider must be local, docker, kubernetes, nomad or s3',
        }
    }
    return {
        ok: true,
        value: {
            volumeName: volumeName.value,
            destination: destination as RuntimeVolumeBackupDestination,
            compression: compression as RuntimeVolumeBackupCompression,
            provider: provider as RuntimeVolumeBackupProvider,
        },
    }
}

export function validateBackupIdempotencyKey(
    raw: string | undefined | null
): VolumeBackupRuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (
        typeof raw !== 'string' ||
        raw.length === 0 ||
        raw.length > 200 ||
        !/^[\x21-\x7e]+$/.test(raw)
    ) {
        return {
            ok: false,
            reason: 'invalid_backup_input',
            message:
                'Idempotency key must be 1-200 printable ASCII characters without whitespace',
        }
    }
    return { ok: true, value: raw }
}

export type DecodedVolumeBackupCursor = {
    readonly createdAt: Date
    readonly id: string
}

export function encodeVolumeBackupCursor(input: {
    readonly createdAt: Date
    readonly id: string
}): string {
    return Buffer.from(
        JSON.stringify({
            v: 1,
            createdAt: input.createdAt.toISOString(),
            id: input.id,
        }),
        'utf8'
    ).toString('base64url')
}

export function decodeVolumeBackupCursor(
    raw: string | undefined | null
): VolumeBackupRuleResult<DecodedVolumeBackupCursor | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string' || raw.trim() === '' || raw.length > 1024) {
        return {
            ok: false,
            reason: 'invalid_cursor',
            message: 'Backup list cursor is invalid',
        }
    }
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(raw, 'base64url').toString('utf8')
        )
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            !('v' in parsed) ||
            (parsed as { v?: unknown }).v !== 1
        ) {
            return {
                ok: false,
                reason: 'invalid_cursor',
                message: 'Backup list cursor is invalid',
            }
        }
        const record = parsed as {
            readonly createdAt?: unknown
            readonly id?: unknown
        }
        const createdAt =
            typeof record.createdAt === 'string'
                ? new Date(record.createdAt)
                : null
        if (
            createdAt === null ||
            !Number.isFinite(createdAt.getTime()) ||
            !isVolumeBackupUuid(record.id)
        ) {
            return {
                ok: false,
                reason: 'invalid_cursor',
                message: 'Backup list cursor is invalid',
            }
        }
        return {
            ok: true,
            value: { createdAt, id: record.id },
        }
    } catch {
        return {
            ok: false,
            reason: 'invalid_cursor',
            message: 'Backup list cursor is invalid',
        }
    }
}

function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    switch (typeof value) {
        case 'string':
        case 'number':
        case 'boolean':
            return JSON.stringify(value)
        case 'undefined':
            return 'null'
        case 'object': {
            if (Array.isArray(value)) {
                return `[${value.map(canonicalJson).join(',')}]`
            }
            const record = value as Record<string, unknown>
            const entries: string[] = []
            for (const key of Object.keys(record).sort()) {
                const property = record[key]
                if (property === undefined) continue
                entries.push(
                    `${JSON.stringify(key)}:${canonicalJson(property)}`
                )
            }
            return `{${entries.join(',')}}`
        }
        default:
            return 'null'
    }
}

export function volumeBackupRequestHash(
    kind: RuntimeVolumeBackupRunKind,
    payload: Record<string, unknown>
): string {
    return createHash('sha256')
        .update(canonicalJson({ kind, payload }), 'utf8')
        .digest('hex')
}

export function isoOf(value: Date | string): string {
    return (value instanceof Date ? value : new Date(value)).toISOString()
}

export function toVolumeBackupView(
    row: RuntimeAppVolumeBackupRow
): RuntimeVolumeBackup {
    return {
        id: row.id,
        volumeName: row.volumeName,
        provider: row.provider,
        destination: row.destination,
        status: row.status,
        sizeBytes: row.sizeBytes,
        checksum: row.checksum,
        compression: row.compression,
        storageLocation: row.storageLocation,
        credentialRef: row.credentialRef,
        manifest: row.manifest,
        error: row.error,
        createdBy: row.createdBy,
        createdAt: isoOf(row.createdAt),
        updatedAt: isoOf(row.updatedAt),
        deletedAt: row.deletedAt === null ? null : isoOf(row.deletedAt),
    }
}

export function toVolumeBackupRunView(
    row: RuntimeAppVolumeBackupRunRow
): RuntimeVolumeBackupRun {
    return {
        id: row.id,
        backupId: row.backupId,
        kind: row.kind,
        status: row.status,
        error: row.error,
        startedAt: isoOf(row.startedAt),
        finishedAt: row.finishedAt === null ? null : isoOf(row.finishedAt),
    }
}

export function backupRowScopeMatches(
    row: Pick<
        RuntimeAppVolumeBackupRow,
        'organizationId' | 'serviceId' | 'deploymentId'
    >,
    claims: {
        readonly organizationId: string
        readonly serviceId: string
        readonly deploymentId: string
    }
): boolean {
    return (
        row.organizationId === claims.organizationId &&
        row.serviceId === claims.serviceId &&
        row.deploymentId === claims.deploymentId
    )
}

export function safeBackupErrorText(
    cause: unknown,
    fallback = 'Volume backup operation failed'
): string {
    if (typeof cause !== 'object' || cause === null) return fallback
    const message =
        'message' in cause && typeof cause.message === 'string'
            ? cause.message
            : 'reason' in cause && typeof cause.reason === 'string'
              ? cause.reason
              : ''
    const clean = message
        .replace(CONTROL_CHAR_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (clean === '') return fallback
    return clean.length > 300 ? `${clean.slice(0, 300)}…` : clean
}

export function manifestWithMetadata(input: {
    readonly storeManifest: Record<string, unknown>
    readonly claims: {
        readonly organizationId: string
        readonly projectId: string
        readonly environmentId: string
        readonly environment: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly sub: string
    }
    readonly volumeName: string
    readonly provider: RuntimeVolumeBackupProvider
    readonly destination: RuntimeVolumeBackupDestination
    readonly compression: RuntimeVolumeBackupCompression
    readonly status: RuntimeVolumeBackupStatus
    readonly createdAt: Date
}): Record<string, unknown> {
    const safeStoreManifest: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(input.storeManifest)) {
        if (
            /(secret|password|passwd|token|privatekey|accesskey|sessionkey)/i.test(
                key
            )
        ) {
            continue
        }
        safeStoreManifest[key] = value
    }
    return {
        ...safeStoreManifest,
        volumeName: input.volumeName,
        organizationId: input.claims.organizationId,
        projectId: input.claims.projectId,
        environmentId: input.claims.environmentId,
        environment: input.claims.environment,
        serviceId: input.claims.serviceId,
        deploymentId: input.claims.deploymentId,
        workloadId: input.claims.sub,
        provider: input.provider,
        destination: input.destination,
        compression: input.compression,
        status: input.status,
        createdAt: input.createdAt.toISOString(),
    }
}

export function safeAuditMetadata(
    metadata: Record<string, unknown>
): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(metadata)) {
        if (
            /(secret|password|passwd|token|privatekey|accesskey|sessionkey)/i.test(
                key
            )
        ) {
            continue
        }
        if (
            value === null ||
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            (typeof value === 'number' && Number.isFinite(value))
        ) {
            out[key] = value
        }
    }
    return out
}

export function runResultOf(
    row: Pick<RuntimeAppVolumeBackupRunRow, 'detail'>
): unknown {
    const detail = row.detail
    return detail.result
}

export const VOLUME_BACKUP_RUN_STATUS_TERMINAL: readonly RuntimeVolumeBackupRunStatus[] =
    ['succeeded', 'failed', 'refused']
