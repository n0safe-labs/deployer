import {
    normalizePrefix,
    type AwsCredentials,
    type S3ObjectMetadata,
} from '@deployer/capabilities'
import {
    backupDestinationStatusSchema,
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupRemoteState,
} from '@deployer/runtime-contracts'

/**
 * The env-first S3-compatible destination for BOTH backup families.
 *
 * Nothing here reads or writes the database and nothing returns a credential.
 * The resolution is total: `disabled` when no S3 key is set, `misconfigured`
 * (with the missing variable names) when the configuration is partial or
 * invalid, and `configured` only when every required value is present.
 */

export const BACKUP_S3_ENV = {
    endpoint: 'BACKUP_S3_ENDPOINT',
    region: 'BACKUP_S3_REGION',
    bucket: 'BACKUP_S3_BUCKET',
    accessKeyId: 'BACKUP_S3_ACCESS_KEY_ID',
    secretAccessKey: 'BACKUP_S3_SECRET_ACCESS_KEY',
    sessionToken: 'BACKUP_S3_SESSION_TOKEN',
    prefix: 'BACKUP_S3_PREFIX',
    forcePathStyle: 'BACKUP_S3_FORCE_PATH_STYLE',
} as const

/** The independent replica. Every variable is optional; empty means "not configured". */
export const BACKUP_S3_SECONDARY_ENV = {
    endpoint: 'BACKUP_S3_SECONDARY_ENDPOINT',
    region: 'BACKUP_S3_SECONDARY_REGION',
    bucket: 'BACKUP_S3_SECONDARY_BUCKET',
    accessKeyId: 'BACKUP_S3_SECONDARY_ACCESS_KEY_ID',
    secretAccessKey: 'BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY',
    sessionToken: 'BACKUP_S3_SECONDARY_SESSION_TOKEN',
    prefix: 'BACKUP_S3_SECONDARY_PREFIX',
    forcePathStyle: 'BACKUP_S3_SECONDARY_FORCE_PATH_STYLE',
} as const

export type BackupDestinationKind = 'primary' | 'secondary'

const ENV_BY_KIND = {
    primary: BACKUP_S3_ENV,
    secondary: BACKUP_S3_SECONDARY_ENV,
} as const

export const DEFAULT_BACKUP_S3_PREFIX = 'deployer-backups'

export type BackupS3Config = {
    readonly endpoint: string
    readonly region: string
    readonly bucket: string
    readonly prefix: string
    readonly forcePathStyle: boolean
    readonly credentials: AwsCredentials
}

export type BackupDestinationResolution =
    | {
          readonly kind: 'disabled'
          readonly status: BackupDestinationStatus
      }
    | {
          readonly kind: 'misconfigured'
          readonly status: BackupDestinationStatus
          readonly reason: string
      }
    | {
          readonly kind: 'configured'
          readonly status: BackupDestinationStatus
          readonly config: BackupS3Config
      }

export type BackupEnvSource =
    { get(key: string): unknown } | Readonly<Record<string, unknown>>

function readEnv(source: BackupEnvSource, key: string): string | null {
    const raw =
        typeof (source as { get?: unknown }).get === 'function'
            ? (source as { get(key: string): unknown }).get(key)
            : (source as Readonly<Record<string, unknown>>)[key]
    if (raw === undefined || raw === null) return null
    const text = (
        typeof raw === 'string'
            ? raw
            : typeof raw === 'number' || typeof raw === 'boolean'
              ? String(raw)
              : JSON.stringify(raw)
    ).trim()
    return text === '' ? null : text
}

/** The prefix the S3 client uses for every object. Empty input falls back. */
export function resolveBackupS3Prefix(
    value: string | null,
    variable: string = BACKUP_S3_ENV.prefix
): string {
    const raw = (value ?? DEFAULT_BACKUP_S3_PREFIX).trim()
    const trimmed = raw.replace(/^\/+/, '').replace(/\/+$/, '')
    if (
        trimmed === '' ||
        /[\0\r\n\\]/.test(raw) ||
        trimmed
            .split('/')
            .some(
                (segment) =>
                    segment === '' || segment === '.' || segment === '..'
            )
    ) {
        throw new TypeError(
            `${variable} must be a relative key prefix without empty, dot, dot-dot or backslash segments`
        )
    }
    return normalizePrefix(trimmed)
}

function parseForcePathStyle(value: string | null): boolean {
    if (value === null) return false
    return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

function disabledStatus(): BackupDestinationStatus {
    return {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    }
}

export function resolveBackupDestination(
    source: BackupEnvSource,
    kind: BackupDestinationKind = 'primary'
): BackupDestinationResolution {
    const env = ENV_BY_KIND[kind]
    const endpoint = readEnv(source, env.endpoint)
    const region = readEnv(source, env.region)
    const bucket = readEnv(source, env.bucket)
    const accessKeyId = readEnv(source, env.accessKeyId)
    const secretAccessKey = readEnv(source, env.secretAccessKey)
    const sessionToken = readEnv(source, env.sessionToken)
    const prefixRaw = readEnv(source, env.prefix)
    const forcePathStyleRaw = readEnv(source, env.forcePathStyle)

    const anySet = [
        endpoint,
        region,
        bucket,
        accessKeyId,
        secretAccessKey,
        sessionToken,
        prefixRaw,
        forcePathStyleRaw,
    ].some((value) => value !== null)

    if (!anySet) {
        return { kind: 'disabled', status: disabledStatus() }
    }

    const missing: string[] = []
    if (endpoint === null) missing.push(env.endpoint)
    if (region === null) missing.push(env.region)
    if (bucket === null) missing.push(env.bucket)
    if (accessKeyId === null) missing.push(env.accessKeyId)
    if (secretAccessKey === null) missing.push(env.secretAccessKey)

    const statusFor = (
        reason: string,
        fields: { endpoint?: string | null; bucket?: string | null }
    ): BackupDestinationResolution => ({
        kind: 'misconfigured',
        reason,
        status: {
            configured: false,
            misconfigured: true,
            healthy: null,
            endpoint: fields.endpoint ?? null,
            bucket: fields.bucket ?? null,
            prefix: prefixRaw,
            reason,
        },
    })

    if (missing.length > 0) {
        return statusFor(
            `The ${kind} backup destination is partially configured: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing. Local backups continue.`,
            { endpoint, bucket }
        )
    }

    // Every required value exists; validate without ever echoing a secret.
    if (endpoint === null || !isHttpUrl(endpoint)) {
        return statusFor(
            `${env.endpoint} must be an http(s) URL. Local backups continue.`,
            { endpoint: null, bucket }
        )
    }
    if (region === null || !/^[a-z0-9-]+$/.test(region)) {
        return statusFor(
            `${env.region} must contain only lowercase letters, digits and dashes. Local backups continue.`,
            { endpoint, bucket }
        )
    }
    if (bucket === null || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
        return statusFor(
            `${env.bucket} must be 3-63 lowercase letters, digits, dots or dashes. Local backups continue.`,
            { endpoint, bucket }
        )
    }
    if (accessKeyId === null || secretAccessKey === null) {
        // Unreachable after the missing check, kept for the narrowing.
        return statusFor(
            `The ${kind} backup destination credentials are incomplete. Local backups continue.`,
            { endpoint, bucket }
        )
    }

    let prefix: string
    try {
        prefix = resolveBackupS3Prefix(prefixRaw, env.prefix)
    } catch (cause) {
        return statusFor(
            `${cause instanceof Error ? cause.message : `${env.prefix} is invalid`}. Local backups continue.`,
            { endpoint, bucket }
        )
    }

    const config: BackupS3Config = {
        endpoint,
        region,
        bucket,
        prefix,
        forcePathStyle: parseForcePathStyle(forcePathStyleRaw),
        credentials: {
            accessKeyId,
            secretAccessKey,
            ...(sessionToken === null ? {} : { sessionToken }),
        },
    }
    return {
        kind: 'configured',
        config,
        status: {
            configured: true,
            misconfigured: false,
            healthy: null,
            endpoint,
            bucket,
            prefix,
            reason: null,
        },
    }
}

/** Resolve the optional replica independently of the primary. */
export function resolveSecondaryBackupDestination(
    source: BackupEnvSource
): BackupDestinationResolution {
    return resolveBackupDestination(source, 'secondary')
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return (
            (url.protocol === 'http:' || url.protocol === 'https:') &&
            url.username === '' &&
            url.password === '' &&
            url.search === '' &&
            url.hash === ''
        )
    } catch {
        return false
    }
}

/** A screen-safe destination label; the endpoint and credentials stay separate. */
export function backupDestinationLabel(config: BackupS3Config): string {
    return `s3://${config.bucket}/${config.prefix}`
}

/**
 * Object layout, relative to `BACKUP_S3_PREFIX`. The S3 client prepends the
 * configured prefix, so the key builders stay independent of it.
 *
 *     platform-db/<backupId>.dump      platform-db/<backupId>.json
 *     volumes/<serviceId>/<backupId>.tar.gz
 *     volumes/<serviceId>/<backupId>.json
 */
export function platformDbBackupObjectKeys(backupId: string): {
    readonly archiveKey: string
    readonly metadataKey: string
} {
    return {
        archiveKey: `platform-db/${backupId}.dump`,
        metadataKey: `platform-db/${backupId}.json`,
    }
}

export function volumeBackupObjectKeys(
    serviceId: string,
    backupId: string
): {
    readonly archiveKey: string
    readonly metadataKey: string
} {
    return {
        archiveKey: `volumes/${serviceId}/${backupId}.tar.gz`,
        metadataKey: `volumes/${serviceId}/${backupId}.json`,
    }
}

/** The remote prefix that lists both sidecars of one platform database backup. */
export function platformDbBackupListPrefix(): string {
    return 'platform-db/'
}

export function volumeBackupListPrefix(serviceId: string): string {
    return `volumes/${serviceId}/`
}

export type RemoteVerification = {
    readonly status: 'ok' | 'unverified'
    readonly reason: string | null
}

/**
 * Honest verification of an upload: the HEAD must report the same byte count
 * AND the same SHA-256 metadata. A size match alone is not proof of content, so
 * a destination that does not return the checksum is `unverified`, never `ok`.
 */
export function verifyRemoteUpload(input: {
    readonly expectedSizeBytes: number
    readonly expectedSha256: string
    readonly head: S3ObjectMetadata | null
}): RemoteVerification {
    if (input.head === null) {
        return {
            status: 'unverified',
            reason: 'The destination did not report the uploaded object in a HEAD request',
        }
    }
    if (
        input.head.sizeBytes === null ||
        input.head.sizeBytes !== input.expectedSizeBytes
    ) {
        return {
            status: 'unverified',
            reason: `The destination reported ${input.head.sizeBytes === null ? 'no size' : `${String(input.head.sizeBytes)} bytes`} for a ${String(input.expectedSizeBytes)}-byte archive`,
        }
    }
    if (input.head.sha256 === null) {
        return {
            status: 'unverified',
            reason: 'The destination did not return the SHA-256 metadata recorded on upload',
        }
    }
    if (
        input.head.sha256.toLowerCase() !== input.expectedSha256.toLowerCase()
    ) {
        return {
            status: 'unverified',
            reason: 'The SHA-256 metadata returned by the destination does not match the local archive',
        }
    }
    return { status: 'ok', reason: null }
}

/** The remote state for a local-only backup. */
export function localOnlyRemote(): BackupRemoteState {
    return notConfiguredRemote()
}

/**
 * A bounded, credential-free failure sentence. The S3 client never puts a
 * credential in its errors, but a destination URL can appear in a proxy error,
 * so the obvious signed-header and query forms are removed as a second line of
 * defence before the value is stored in a sidecar.
 */
export function safeBackupRemoteError(cause: unknown): string {
    const raw = cause instanceof Error ? cause.message : String(cause)
    const safe = raw
        .replace(/AWS4-HMAC-SHA256[^\n]*/g, '[signature redacted]')
        .replace(
            /(X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=[^&\s]+/gi,
            '$1=[redacted]'
        )
        .replace(
            /(authorization|x-amz-security-token):\s*[^\n]+/gi,
            '$1: [redacted]'
        )
        .trim()
        .replace(/\s+/g, ' ')
    if (safe === '') return 'the destination request failed without a message'
    return safe.length > 400 ? `…${safe.slice(-400)}` : safe
}

/** The status a list response returns after a health probe (or without one). */
export function withBackupDestinationHealth(
    status: BackupDestinationStatus,
    health:
        | { readonly healthy: true }
        | { readonly healthy: false; readonly reason: string }
): BackupDestinationStatus {
    return {
        ...status,
        healthy: health.healthy,
        reason: health.healthy ? null : health.reason,
    }
}

export const notConfiguredBackupDestinationStatus: BackupDestinationStatus =
    backupDestinationStatusSchema.parse(disabledStatus())
