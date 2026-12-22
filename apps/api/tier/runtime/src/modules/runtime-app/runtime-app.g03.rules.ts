import {
    RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD,
    RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS,
    RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS,
    RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS,
    RUNTIME_STORAGE_PRESIGN_MAX_SECONDS,
    RUNTIME_STORAGE_PRESIGN_MIN_SECONDS,
    type RuntimeDatabaseBinding,
    type RuntimeDatabaseBranchMetadata,
    type RuntimeDatabaseEngine,
    type RuntimeDatabaseStatus,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import { managedDatabaseTargetServiceName } from '../database/managed-database/managed-database.rules'

export { RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD }

export const RUNTIME_STORAGE_PRESIGN_QUOTA_PER_MINUTE = 120
export const RUNTIME_STORAGE_PRESIGN_QUOTA_WINDOW_MS = 60_000
export const RUNTIME_DATABASE_BRANCH_DEFAULT_TTL_SECONDS = 3600
export const STORAGE_KEY_MAX_LENGTH = 1024
export const STORAGE_FREE_SPACE_UNKNOWN_REASON = 'engine_stat_unavailable'

// eslint-disable-next-line no-control-regex -- reject control characters in storage keys
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const SECRET_LIKE_KEY_PATTERN =
    /(password|passwd|secret|token|credential|accesskey|sessionkey)/i
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STORAGE_TYPES = ['local', 's3', 'nfs', 'volume'] as const
const BRANCH_MODES = ['live', 'backup', 'pitr'] as const

export type RuleResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: string; readonly message: string }

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function booleanField(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null
}

function recordOf(value: unknown): UnknownRecord | null {
    return isRecord(value) ? value : null
}

function safeBounded(value: string, max = 300): string {
    const clean = value
        .replace(CONTROL_CHAR_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

// ─── Storage binding resolution ─────────────────────────────────────────────

export type WorkloadStorageSource = {
    readonly deployment: {
        readonly id: string
        readonly organizationId: string
        readonly serviceId: string
        readonly environment: string
        readonly environmentId: string | null
        readonly releaseManifest: unknown
        readonly metadata: unknown
        readonly sourceConfig: unknown
    }
    readonly service: {
        readonly id: string
        readonly organizationId: string
        readonly projectId: string
        readonly metadata: unknown
    }
}

export type ResolvedStorageBinding =
    | {
          readonly storageType: 'volume' | 'local' | 'nfs'
          readonly mountPath: string
          readonly volumeName: string
          readonly readOnly: boolean
      }
    | {
          readonly storageType: 's3'
          readonly mountPath: string
          readonly bucketId: string | null
          readonly bucketRef: string | null
          readonly bucketName: string | null
          readonly prefix: string | null
          readonly endpoint: string | null
          readonly region: string | null
          readonly forcePathStyle: boolean | null
      }

function looksLikeStoragePolicy(value: UnknownRecord): boolean {
    if (typeof value.type === 'string') return true
    return (
        isRecord(value.local) ||
        isRecord(value.s3) ||
        isRecord(value.nfs) ||
        isRecord(value.volume) ||
        typeof value.mountPath === 'string' ||
        typeof value.autoRedeployOnUpdate === 'boolean'
    )
}

function storageConfigFromContainer(container: unknown): UnknownRecord | null {
    const record = recordOf(container)
    if (record === null) return null
    const customData = recordOf(record.customData)
    if (customData !== null && isRecord(customData.storage)) {
        return customData.storage
    }
    if (isRecord(record.storage)) return record.storage
    if (looksLikeStoragePolicy(record)) return record
    return null
}

function mergeSection(
    left: UnknownRecord | null,
    right: UnknownRecord | null
): UnknownRecord | undefined {
    if (left === null && right === null) return undefined
    return { ...(left ?? {}), ...(right ?? {}) }
}

function mergeStoragePolicies(
    service: UnknownRecord | null,
    trigger: UnknownRecord | null
): UnknownRecord | null {
    if (service === null && trigger === null) return null
    if (service === null) return trigger
    if (trigger === null) return service
    const merged: UnknownRecord = { ...service, ...trigger }
    for (const section of ['local', 's3', 'nfs', 'volume'] as const) {
        const sectionValue = mergeSection(
            recordOf(service[section]),
            recordOf(trigger[section])
        )
        if (sectionValue !== undefined) merged[section] = sectionValue
    }
    return merged
}

/** Normalize a key namespace: no leading/trailing slash, no `.`/`..` segments. */
export function normalizeStoragePrefix(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const trimmed = raw.trim()
    if (
        trimmed === '' ||
        CONTROL_CHAR_PATTERN.test(trimmed) ||
        trimmed.includes('\\')
    ) {
        return null
    }
    const segments = trimmed
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
        .split('/')
        .filter((segment) => segment !== '')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        return null
    }
    const value = segments.join('/')
    return value === '' ? null : value
}

function bindingMetaValue(binding: UnknownRecord | null, key: string): unknown {
    if (binding === null) return undefined
    if (binding[key] !== undefined) return binding[key]
    return recordOf(binding.metadata)?.[key]
}

function defaultVolumeName(serviceId: string, environment: string): string {
    const environmentName = environment.replace(/[^a-zA-Z0-9_.-]/g, '-')
    return `deployer-storage-${serviceId.slice(0, 12)}-${environmentName}`
}

/**
 * Resolve the workload's persisted storage binding from deployment metadata,
 * the release manifest trigger source, deployment sourceConfig and service
 * metadata. Pure: no repository or provider access; secrets are never copied.
 */
export function resolveWorkloadStorageBinding(
    source: WorkloadStorageSource,
    claims: Pick<WorkloadAssertionClaims, 'serviceId' | 'environment'>
): ResolvedStorageBinding | null {
    const deploymentMetadata = recordOf(source.deployment.metadata)
    const binding = recordOf(deploymentMetadata?.storageBinding)
    const bindingOrDirect =
        binding ??
        (typeof deploymentMetadata?.storageType === 'string'
            ? deploymentMetadata
            : null)
    const manifest = recordOf(source.deployment.releaseManifest)
    const manifestSource = recordOf(manifest?.source)
    const manifestTrigger = storageConfigFromContainer(manifestSource)
    const sourceConfigTrigger = storageConfigFromContainer(
        source.deployment.sourceConfig
    )
    const deployTrigger = mergeStoragePolicies(
        sourceConfigTrigger,
        manifestTrigger
    )
    const serviceConfig = storageConfigFromContainer(source.service.metadata)
    const config = mergeStoragePolicies(serviceConfig, deployTrigger)

    const rawType =
        stringField(bindingOrDirect?.storageType) ?? stringField(config?.type)
    if (
        rawType === null ||
        !(STORAGE_TYPES as readonly string[]).includes(rawType)
    ) {
        return null
    }
    const storageType = rawType as (typeof STORAGE_TYPES)[number]
    const mountPath =
        stringField(bindingOrDirect?.mountPath) ??
        stringField(bindingMetaValue(bindingOrDirect, 'mountPath')) ??
        stringField(config?.mountPath) ??
        '/workspace/storage'

    if (storageType === 's3') {
        const s3Config = recordOf(config?.s3)
        const bucketId =
            stringField(bindingOrDirect?.bucketId) ??
            stringField(bindingMetaValue(bindingOrDirect, 'bucketId'))
        const bucketRef =
            stringField(s3Config?.bucket) ??
            stringField(bindingOrDirect?.bucket) ??
            stringField(bindingOrDirect?.bucketName) ??
            stringField(bindingMetaValue(bindingOrDirect, 'bucket')) ??
            stringField(bindingMetaValue(bindingOrDirect, 'bucketName')) ??
            null
        return {
            storageType: 's3',
            mountPath,
            bucketId,
            bucketRef,
            bucketName:
                stringField(bindingOrDirect?.bucketName) ??
                stringField(bindingMetaValue(bindingOrDirect, 'bucketName')) ??
                null,
            prefix: normalizeStoragePrefix(
                bindingOrDirect?.prefix ??
                    bindingMetaValue(bindingOrDirect, 'prefix') ??
                    s3Config?.prefix
            ),
            endpoint:
                stringField(s3Config?.endpoint) ??
                stringField(bindingOrDirect?.endpoint) ??
                stringField(bindingMetaValue(bindingOrDirect, 'endpoint')) ??
                null,
            region:
                stringField(s3Config?.region) ??
                stringField(bindingOrDirect?.region) ??
                stringField(bindingMetaValue(bindingOrDirect, 'region')) ??
                null,
            forcePathStyle:
                booleanField(bindingOrDirect?.forcePathStyle) ??
                booleanField(
                    bindingMetaValue(bindingOrDirect, 'forcePathStyle')
                ) ??
                booleanField(s3Config?.forcePathStyle) ??
                null,
        }
    }

    const volumeConfig = recordOf(config?.volume)
    const nfsConfig = recordOf(config?.nfs)
    const volumeName =
        stringField(bindingOrDirect?.volumeName) ??
        stringField(bindingMetaValue(bindingOrDirect, 'volumeName')) ??
        stringField(deploymentMetadata?.volumeName) ??
        stringField(volumeConfig?.volumeName) ??
        defaultVolumeName(claims.serviceId, claims.environment)
    const readOnly =
        booleanField(bindingOrDirect?.readOnly) ??
        booleanField(bindingMetaValue(bindingOrDirect, 'readOnly')) ??
        (storageType === 'nfs' ? nfsConfig?.readOnly === true : false)
    return {
        storageType,
        mountPath,
        volumeName,
        readOnly,
    }
}

// ─── Storage key, TTL, quota and credential-ref rules ───────────────────────

export type StorageKeyValidation =
    | { readonly ok: true; readonly key: string }
    | { readonly ok: false; readonly reason: string; readonly message: string }

export type StoragePresignKeyValidation =
    | {
          readonly ok: true
          readonly key: string
          readonly effectiveKey: string
          readonly prefix: string | null
      }
    | { readonly ok: false; readonly reason: string; readonly message: string }

function keyFailure(
    reason: string,
    message: string
): {
    readonly ok: false
    readonly reason: string
    readonly message: string
} {
    return { ok: false, reason, message }
}

/**
 * Validate an object key relative to its bucket prefix. Rejects absolute,
 * traversal, control-character and backslash keys and percent-encoded
 * traversal; never fabricates a normalized key.
 */
export function validateStorageKey(raw: unknown): StorageKeyValidation {
    if (typeof raw !== 'string') {
        return keyFailure('invalid_storage_key', 'Storage key must be a string')
    }
    const key = raw.trim()
    if (key === '') {
        return keyFailure('invalid_storage_key', 'Storage key is required')
    }
    if (key.length > STORAGE_KEY_MAX_LENGTH) {
        return keyFailure('invalid_storage_key', 'Storage key is too long')
    }
    if (CONTROL_CHAR_PATTERN.test(key)) {
        return keyFailure(
            'invalid_storage_key',
            'Storage key must not contain control characters'
        )
    }
    if (key.includes('\\')) {
        return keyFailure(
            'invalid_storage_key',
            'Storage key must not contain backslashes'
        )
    }
    if (key.startsWith('/') || key.endsWith('/')) {
        return keyFailure(
            'invalid_storage_key',
            'Storage key must not start or end with a slash'
        )
    }
    const segments = key.split('/')
    if (
        segments.some(
            (segment) => segment === '' || segment === '.' || segment === '..'
        )
    ) {
        return keyFailure(
            'invalid_storage_key',
            'Storage key must not contain empty, . or .. segments'
        )
    }
    let decoded: string | null
    try {
        decoded = decodeURIComponent(key)
    } catch {
        decoded = null
    }
    if (decoded !== null && decoded !== key) {
        if (
            CONTROL_CHAR_PATTERN.test(decoded) ||
            decoded.includes('\\') ||
            decoded.startsWith('/') ||
            decoded.endsWith('/')
        ) {
            return keyFailure(
                'invalid_storage_key',
                'Storage key contains an encoded path escape'
            )
        }
        const decodedSegments = decoded.split('/')
        if (
            decodedSegments.some(
                (segment) =>
                    segment === '' || segment === '.' || segment === '..'
            )
        ) {
            return keyFailure(
                'invalid_storage_key',
                'Storage key contains an encoded traversal segment'
            )
        }
    }
    return { ok: true, key }
}

/**
 * Validate a key against the effective binding prefix. The bucket S3 client
 * prepends the bucket prefix to relative keys, so containment is checked on the
 * joined key; any key that escapes the prefix fails closed.
 */
export function validateStorageKeyForPrefix(
    raw: unknown,
    rawPrefix: unknown
): StoragePresignKeyValidation {
    const validated = validateStorageKey(raw)
    if (!validated.ok) return validated
    const prefix = normalizeStoragePrefix(rawPrefix)
    if (prefix === null) {
        return {
            ok: true,
            key: validated.key,
            effectiveKey: validated.key,
            prefix: null,
        }
    }
    const effectiveKey = `${prefix}/${validated.key}`
    const effectiveSegments = effectiveKey.split('/')
    if (
        !effectiveKey.startsWith(`${prefix}/`) ||
        effectiveSegments.some(
            (segment) => segment === '' || segment === '.' || segment === '..'
        )
    ) {
        return keyFailure(
            'key_outside_prefix',
            'Storage key must remain inside the bound bucket prefix'
        )
    }
    return { ok: true, key: validated.key, effectiveKey, prefix }
}

export function resolveStoragePresignTtl(raw: unknown): RuleResult<number> {
    const value =
        raw === undefined ? RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS : raw
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < RUNTIME_STORAGE_PRESIGN_MIN_SECONDS ||
        value > RUNTIME_STORAGE_PRESIGN_MAX_SECONDS
    ) {
        return {
            ok: false,
            reason: 'invalid_ttl',
            message: `Presign TTL must be an integer between ${String(RUNTIME_STORAGE_PRESIGN_MIN_SECONDS)} and ${String(RUNTIME_STORAGE_PRESIGN_MAX_SECONDS)} seconds`,
        }
    }
    return { ok: true, value }
}

export function resolveStorageCredentialTtl(raw: unknown): RuleResult<number> {
    const value =
        raw === undefined ? RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS : raw
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS ||
        value > RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS
    ) {
        return {
            ok: false,
            reason: 'invalid_ttl',
            message: `Credential TTL must be an integer between ${String(RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS)} and ${String(RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS)} seconds`,
        }
    }
    return { ok: true, value }
}

export function storageCredentialRef(bucketId: string): string {
    return `storage-bucket:${bucketId}`
}

export function validateCredentialRedeemRef(raw: unknown): RuleResult<string> {
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_credential_ref',
            message: 'Storage credential reference is required',
        }
    }
    const ref = raw.trim()
    if (ref.length === 0 || ref.length > 128) {
        return {
            ok: false,
            reason: 'invalid_credential_ref',
            message: 'Storage credential reference is invalid',
        }
    }
    return { ok: true, value: ref }
}

export function assertCredentialRefBound(
    ref: string,
    bucketId: string
): RuleResult<string> {
    const expected = storageCredentialRef(bucketId)
    if (ref !== expected) {
        return {
            ok: false,
            reason: 'ref_not_bound',
            message:
                'Storage credential reference is not bound to this workload',
        }
    }
    return { ok: true, value: expected }
}

export function resolveStoragePresignExpiresAt(
    now: Date,
    ttlSeconds: number
): string {
    return new Date(now.getTime() + ttlSeconds * 1000).toISOString()
}

export function parseIssuedExpiry(
    raw: unknown,
    now: Date,
    ttlSeconds: number
): Date {
    if (typeof raw === 'string' || raw instanceof Date) {
        const parsed = raw instanceof Date ? raw : new Date(raw)
        if (
            Number.isFinite(parsed.getTime()) &&
            parsed.getTime() > now.getTime()
        ) {
            return parsed
        }
    }
    return new Date(now.getTime() + ttlSeconds * 1000)
}

export function sanitizeProviderReason(
    raw: unknown,
    fallback = 'Object storage is not configured'
): string {
    if (typeof raw !== 'string') return fallback
    const cleaned = safeBounded(raw, 240)
    return cleaned === '' ? fallback : cleaned
}

// ─── Managed database rules ─────────────────────────────────────────────────

export type WorkloadManagedDatabaseRow = {
    readonly id: string
    readonly projectId: string
    readonly serviceId: string
    readonly name: string
    readonly engine: RuntimeDatabaseEngine
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly status: RuntimeDatabaseStatus
    readonly publicPort: number | null
    readonly publicPortExpiresAt: Date | null
    readonly metadata: Record<string, unknown> | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export function databaseCredentialRef(databaseId: string): string {
    return `managed-database:${databaseId}`
}

export function databaseBranchCredentialRef(branchId: string): string {
    return `managed-database-branch:${branchId}`
}

export function workloadBranchOwner(
    claims: Pick<WorkloadAssertionClaims, 'serviceId' | 'deploymentId'>
): string {
    return `workload:${claims.serviceId}:${claims.deploymentId}`
}

export function branchOwnedByWorkload(
    metadata: unknown,
    claims: Pick<WorkloadAssertionClaims, 'serviceId' | 'deploymentId'>
): boolean {
    const record = recordOf(metadata)
    return record?.owner === workloadBranchOwner(claims)
}

export type WorkloadDatabaseSelection =
    | { readonly ok: true; readonly row: WorkloadManagedDatabaseRow }
    | {
          readonly ok: false
          readonly code: 'invalid_argument' | 'not_found'
          readonly reason: string
          readonly message: string
      }

export function selectWorkloadDatabase(
    rows: readonly WorkloadManagedDatabaseRow[],
    databaseId: string | undefined | null,
    emptyReason:
        'database_not_bound' | 'database_not_found' = 'database_not_bound'
): WorkloadDatabaseSelection {
    if (typeof databaseId === 'string' && databaseId.trim() !== '') {
        const selected = rows.find((row) => row.id === databaseId.trim())
        if (selected === undefined) {
            return {
                ok: false,
                code: 'not_found',
                reason: 'database_not_found',
                message: 'Managed database not found',
            }
        }
        return { ok: true, row: selected }
    }
    if (rows.length === 0) {
        return {
            ok: false,
            code: 'not_found',
            reason: emptyReason,
            message:
                emptyReason === 'database_not_bound'
                    ? 'No managed database is bound to this workload'
                    : 'Managed database not found',
        }
    }
    if (rows.length > 1) {
        return {
            ok: false,
            code: 'invalid_argument',
            reason: 'database_id_required',
            message:
                'Specify databaseId; this workload is bound to more than one managed database',
        }
    }
    const row = rows[0]
    if (row === undefined) {
        return {
            ok: false,
            code: 'not_found',
            reason: emptyReason,
            message: 'Managed database not found',
        }
    }
    return { ok: true, row }
}

export function resolvePublicPort(
    row: Pick<WorkloadManagedDatabaseRow, 'publicPort' | 'publicPortExpiresAt'>,
    now: Date
): number | null {
    if (row.publicPort === null) return null
    if (row.publicPortExpiresAt === null) return row.publicPort
    return row.publicPortExpiresAt.getTime() > now.getTime()
        ? row.publicPort
        : null
}

export function toRuntimeDatabaseBinding(
    row: WorkloadManagedDatabaseRow,
    claims: Pick<WorkloadAssertionClaims, 'serviceId' | 'projectId'>,
    now: Date
): RuntimeDatabaseBinding {
    return {
        databaseId: row.id,
        name: row.name,
        engine: row.engine,
        status: row.status,
        databaseName: row.databaseName,
        username: row.username,
        host: managedDatabaseTargetServiceName({
            projectId: row.projectId,
            name: row.name,
            metadata: row.metadata,
        }),
        port: row.port,
        publicPort: resolvePublicPort(row, now),
        credentialRef: databaseCredentialRef(row.id),
        serviceId: claims.serviceId,
        projectId: claims.projectId,
    }
}

export function databaseHostForRow(
    row: Pick<WorkloadManagedDatabaseRow, 'projectId' | 'name' | 'metadata'>
): string {
    return managedDatabaseTargetServiceName({
        projectId: row.projectId,
        name: row.name,
        metadata: row.metadata,
    })
}

// ─── Managed database branch rules ──────────────────────────────────────────

export type BranchCreateValidation =
    | { readonly ok: true; readonly ttlSeconds: number }
    | {
          readonly ok: false
          readonly code: 'invalid_argument' | 'precondition'
          readonly reason: string
          readonly message: string
      }

export function validateWorkloadBranchCreate(input: {
    readonly engine: RuntimeDatabaseEngine
    readonly mode: unknown
    readonly ttlSeconds?: number | undefined
}): BranchCreateValidation {
    if (input.engine !== 'postgres') {
        return {
            ok: false,
            code: 'precondition',
            reason: 'engine_unsupported',
            message: `Database branching is not supported for ${input.engine} sources`,
        }
    }
    if (
        typeof input.mode !== 'string' ||
        !(BRANCH_MODES as readonly string[]).includes(input.mode)
    ) {
        return {
            ok: false,
            code: 'invalid_argument',
            reason: 'invalid_branch_mode',
            message: 'Branch mode must be live, backup or pitr',
        }
    }
    if (input.mode === 'pitr') {
        return {
            ok: false,
            code: 'precondition',
            reason: 'branch_source_unsupported',
            message:
                'Point-in-time branches are not supported for runtime workloads',
        }
    }
    const ttlSeconds =
        input.ttlSeconds ?? RUNTIME_DATABASE_BRANCH_DEFAULT_TTL_SECONDS
    if (
        typeof ttlSeconds !== 'number' ||
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS ||
        ttlSeconds > RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS
    ) {
        return {
            ok: false,
            code: 'invalid_argument',
            reason: 'ttl_out_of_bounds',
            message: `Branch TTL must be between ${String(RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS)} and ${String(RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS)} seconds`,
        }
    }
    return { ok: true, ttlSeconds }
}

export function isWorkloadBranchUsable(
    row: {
        readonly status: RuntimeDatabaseBranchStatusLike
        readonly expiresAt: Date | null
    },
    now: Date
): boolean {
    if (row.status !== 'ready') return false
    return row.expiresAt === null || row.expiresAt.getTime() > now.getTime()
}

type RuntimeDatabaseBranchStatusLike = string

export function workloadBranchQuotaExceeded(activeCount: number): boolean {
    return activeCount >= RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD
}

export function sanitizeBranchMetadata(
    metadata: unknown
): RuntimeDatabaseBranchMetadata | null {
    const record = recordOf(metadata)
    if (record === null) return null
    const out: RuntimeDatabaseBranchMetadata = {}
    for (const [key, value] of Object.entries(record)) {
        if (SECRET_LIKE_KEY_PATTERN.test(key)) continue
        if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            value === null
        ) {
            out[key] = value
        } else if (typeof value === 'number' && Number.isFinite(value)) {
            out[key] = value
        }
    }
    return Object.keys(out).length === 0 ? null : out
}

export function extractBranchIssueCode(reason: string): string | null {
    const match = /^([a-z][a-z0-9_]*):/.exec(reason.trim())
    return match?.[1] ?? null
}

export function isEngineUnsupportedReason(reason: string): boolean {
    return /engine_unsupported|no per-user password rotation|no in-place user-password rotation|has no in-place/i.test(
        reason
    )
}

export function isProviderUnavailableReason(reason: string): boolean {
    return /provider_unavailable|docker|unavailable|no such (service|container)|daemon|no running task|exec failed|container (is )?not running/i.test(
        reason
    )
}

export function isDatabaseUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_SHAPE.test(value)
}

export function safeServiceMessage(value: unknown, fallback: string): string {
    if (typeof value !== 'string') return fallback
    const cleaned = safeBounded(value, 400)
    return cleaned === '' ? fallback : cleaned
}
