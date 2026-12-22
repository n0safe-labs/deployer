import type { BackupDestinationsKind } from '@deployer/bff-contracts/modules/backups/backup-destinations'
import type { BackupDestinationAdapterCredentials } from '@deployer/runtime-contracts/modules/backup-destinations'

import type { BackupDestinationSafeFields } from './backup-destinations.port'

export const BACKUP_DESTINATION_REASON_MAX = 500

const S3_KINDS = new Set<BackupDestinationsKind>(['s3', 'r2', 'b2', 'minio'])

export type BackupDestinationConfigInput = {
    readonly kind: string
    readonly endpoint?: string | null | undefined
    readonly region?: string | null | undefined
    readonly bucket?: string | null | undefined
    readonly prefix?: string | null | undefined
    readonly forcePathStyle?: boolean | undefined
    readonly accessKeyId?: string | null | undefined
    readonly mountPath?: string | null | undefined
    readonly host?: string | null | undefined
    readonly port?: number | null | undefined
    readonly username?: string | null | undefined
    readonly remotePath?: string | null | undefined
    readonly options?: unknown
    readonly secretAccessKey?: string | null | undefined
    readonly sessionToken?: string | null | undefined
    readonly password?: string | null | undefined
    readonly privateKey?: string | null | undefined
    readonly passphrase?: string | null | undefined
    readonly existingCredentials?: BackupDestinationAdapterCredentials | null
}

export type BackupDestinationConfigValidation =
    | {
          readonly ok: true
          readonly fields: BackupDestinationSafeFields
          readonly credentials: BackupDestinationAdapterCredentials | null
      }
    | { readonly ok: false; readonly reason: string }

export function isS3Kind(kind: string): kind is 's3' | 'r2' | 'b2' | 'minio' {
    return S3_KINDS.has(kind as BackupDestinationsKind)
}

export function normalizeKind(value: string): BackupDestinationsKind | null {
    const normalized = value.trim().toLowerCase()
    return normalized === 's3' ||
        normalized === 'r2' ||
        normalized === 'b2' ||
        normalized === 'minio' ||
        normalized === 'nfs' ||
        normalized === 'sftp'
        ? normalized
        : null
}

function cleanText(value: string | null | undefined): string | null {
    if (value === undefined || value === null) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function hasControlCharacter(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

function validateOptions(value: unknown): Record<string, unknown> | null {
    if (value === undefined || value === null) return {}
    if (typeof value !== 'object' || Array.isArray(value)) return null
    const out: Record<string, unknown> = {}
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length > 64) return null
    for (const [key, child] of entries) {
        if (
            key.length === 0 ||
            key.length > 128 ||
            hasControlCharacter(key) ||
            key === '__proto__' ||
            key === 'constructor' ||
            key === 'prototype'
        ) {
            return null
        }
        if (JSON.stringify(child).length > 4096) return null
        out[key] = child
    }
    return out
}

function validateSecret(value: string | null | undefined): string | null {
    if (value === undefined || value === null) return null
    if (
        value.length === 0 ||
        value.length > 16_384 ||
        value.includes('\u0000')
    ) {
        return null
    }
    return value
}

function normalizePrefix(
    value: string | null | undefined
):
    | { readonly ok: true; readonly value: string | null }
    | { readonly ok: false } {
    const raw = cleanText(value)
    if (raw === null) return { ok: true, value: null }
    if (/[\0\r\n\\]/.test(raw)) return { ok: false }
    const trimmed = raw.replace(/^\/+/, '').replace(/\/+$/, '')
    if (
        trimmed
            .split('/')
            .some(
                (segment) =>
                    segment === '' || segment === '.' || segment === '..'
            )
    ) {
        return { ok: false }
    }
    return { ok: true, value: trimmed === '' ? null : trimmed }
}

function validHttpUrl(value: string): boolean {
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

function validHost(value: string): boolean {
    return (
        value.length > 0 &&
        value.length <= 255 &&
        !/\s/.test(value) &&
        !hasControlCharacter(value) &&
        !value.includes('@') &&
        !value.includes('://') &&
        !value.includes('/')
    )
}

/**
 * Validate and normalize one destination's config and secret envelope.
 *
 * Secrets are separated from safe fields so a read projection never needs them;
 * on update an omitted secret keeps the stored envelope (`existingCredentials`).
 * The return value intentionally never echoes a secret in `reason`.
 */
export function validateBackupDestinationConfig(
    input: BackupDestinationConfigInput
): BackupDestinationConfigValidation {
    const kind = normalizeKind(input.kind)
    if (kind === null) {
        return {
            ok: false,
            reason: 'kind must be one of s3, r2, b2, minio, nfs or sftp',
        }
    }
    const options = validateOptions(input.options)
    if (options === null) {
        return { ok: false, reason: 'options must be a bounded JSON object' }
    }
    const existing = input.existingCredentials ?? null

    if (S3_KINDS.has(kind)) {
        const endpoint = cleanText(input.endpoint)
        if (endpoint === null || !validHttpUrl(endpoint)) {
            return {
                ok: false,
                reason: 'endpoint must be an http(s) URL without credentials, query or fragment',
            }
        }
        const bucket = cleanText(input.bucket)
        if (
            bucket === null ||
            !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
        ) {
            return {
                ok: false,
                reason: 'bucket must be 3-63 lowercase letters, digits, dots or dashes',
            }
        }
        const region =
            cleanText(input.region) ?? (kind === 'r2' ? 'auto' : 'us-east-1')
        if (!/^[a-z0-9-]{1,64}$/.test(region)) {
            return {
                ok: false,
                reason: 'region must contain only lowercase letters, digits and dashes',
            }
        }
        const prefix = normalizePrefix(input.prefix)
        if (!prefix.ok) {
            return {
                ok: false,
                reason: 'prefix must be a relative key prefix without empty, dot or dot-dot segments',
            }
        }
        const accessKeyId = cleanText(input.accessKeyId)
        if (accessKeyId === null || accessKeyId.length > 255) {
            return { ok: false, reason: 'accessKeyId is required' }
        }
        const secretAccessKey =
            validateSecret(input.secretAccessKey) ??
            (input.secretAccessKey === undefined ||
            input.secretAccessKey === null
                ? (existing?.secretAccessKey ?? null)
                : null)
        if (secretAccessKey === null) {
            return { ok: false, reason: 'secretAccessKey is required' }
        }
        const sessionToken =
            input.sessionToken === undefined || input.sessionToken === null
                ? existing?.sessionToken
                : validateSecret(input.sessionToken)
        if (
            input.sessionToken !== undefined &&
            input.sessionToken !== null &&
            sessionToken === null
        ) {
            return { ok: false, reason: 'sessionToken is invalid' }
        }
        return {
            ok: true,
            fields: {
                kind,
                endpoint,
                region,
                bucket,
                prefix: prefix.value,
                forcePathStyle: input.forcePathStyle ?? kind === 'minio',
                accessKeyId,
                mountPath: null,
                host: null,
                port: null,
                username: null,
                remotePath: null,
                options,
            },
            credentials: {
                secretAccessKey,
                ...(sessionToken === undefined || sessionToken === null
                    ? {}
                    : { sessionToken }),
            },
        }
    }

    if (kind === 'nfs') {
        const mountPath = cleanText(input.mountPath)
        if (
            mountPath === null ||
            !mountPath.startsWith('/') ||
            hasControlCharacter(mountPath) ||
            mountPath.length > 1024
        ) {
            return {
                ok: false,
                reason: 'mountPath must be an absolute path without control characters',
            }
        }
        const remotePath = cleanText(input.remotePath) ?? ''
        if (
            remotePath.startsWith('/') ||
            remotePath
                .split('/')
                .some((segment) => segment === '..' || segment === '.')
        ) {
            return {
                ok: false,
                reason: 'remotePath must be a relative path without dot segments',
            }
        }
        return {
            ok: true,
            fields: {
                kind,
                endpoint: null,
                region: null,
                bucket: null,
                prefix: null,
                forcePathStyle: false,
                accessKeyId: null,
                mountPath,
                host: null,
                port: null,
                username: null,
                remotePath: remotePath === '' ? null : remotePath,
                options,
            },
            credentials: null,
        }
    }

    const host = cleanText(input.host)
    if (host === null || !validHost(host)) {
        return {
            ok: false,
            reason: 'host must be a bare hostname or IP address without credentials or path',
        }
    }
    const username = cleanText(input.username)
    if (
        username === null ||
        username.length > 255 ||
        hasControlCharacter(username)
    ) {
        return {
            ok: false,
            reason: 'username is required for an SFTP destination',
        }
    }
    const port = input.port ?? 22
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
        return { ok: false, reason: 'port must be between 1 and 65535' }
    }
    const remotePath = cleanText(input.remotePath) ?? '/'
    if (
        remotePath.length > 1024 ||
        hasControlCharacter(remotePath) ||
        !remotePath.startsWith('/')
    ) {
        return {
            ok: false,
            reason: 'remotePath must be an absolute path without control characters',
        }
    }
    const password =
        input.password === undefined || input.password === null
            ? existing?.password
            : validateSecret(input.password)
    const privateKey =
        input.privateKey === undefined || input.privateKey === null
            ? existing?.privateKey
            : validateSecret(input.privateKey)
    const passphrase =
        input.passphrase === undefined || input.passphrase === null
            ? existing?.passphrase
            : validateSecret(input.passphrase)
    if (
        (input.password !== undefined &&
            input.password !== null &&
            password === null) ||
        (input.privateKey !== undefined &&
            input.privateKey !== null &&
            privateKey === null) ||
        (input.passphrase !== undefined &&
            input.passphrase !== null &&
            passphrase === null)
    ) {
        return { ok: false, reason: 'SFTP credential field is invalid' }
    }
    if (
        (password === undefined || password === null || password === '') &&
        (privateKey === undefined || privateKey === null || privateKey === '')
    ) {
        return {
            ok: false,
            reason: 'SFTP requires a password or privateKey credential',
        }
    }
    return {
        ok: true,
        fields: {
            kind,
            endpoint: null,
            region: null,
            bucket: null,
            prefix: null,
            forcePathStyle: false,
            accessKeyId: null,
            mountPath: null,
            host,
            port,
            username,
            remotePath,
            options,
        },
        credentials: {
            ...(password === undefined || password === null
                ? {}
                : { password }),
            ...(privateKey === undefined || privateKey === null
                ? {}
                : { privateKey }),
            ...(passphrase === undefined || passphrase === null
                ? {}
                : { passphrase }),
        },
    }
}

/** JSON for the schema's `encryptedText` column; empty envelopes stay null. */
export function serializeBackupDestinationCredentials(
    credentials: BackupDestinationAdapterCredentials | null
): string | null {
    if (credentials === null) return null
    const entries = Object.entries(credentials).filter(
        ([, value]) => typeof value === 'string' && value !== ''
    )
    return entries.length === 0
        ? null
        : JSON.stringify(Object.fromEntries(entries))
}

/** Parse the decrypted envelope inside the repository credential reader only. */
export function parseBackupDestinationCredentials(
    raw: string | null
): BackupDestinationAdapterCredentials | null {
    if (raw === null || raw.trim() === '') return null
    try {
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null) return null
        const record = parsed as Record<string, unknown>
        const read = (key: string): string | undefined => {
            const value = record[key]
            return typeof value === 'string' && value !== '' ? value : undefined
        }
        const credentials: BackupDestinationAdapterCredentials = {
            ...(read('secretAccessKey') === undefined
                ? {}
                : { secretAccessKey: read('secretAccessKey') }),
            ...(read('sessionToken') === undefined
                ? {}
                : { sessionToken: read('sessionToken') }),
            ...(read('password') === undefined
                ? {}
                : { password: read('password') }),
            ...(read('privateKey') === undefined
                ? {}
                : { privateKey: read('privateKey') }),
            ...(read('passphrase') === undefined
                ? {}
                : { passphrase: read('passphrase') }),
        }
        return Object.keys(credentials).length === 0 ? null : credentials
    } catch {
        return null
    }
}

export function sanitizeBackupDestinationReason(
    value: string,
    secrets: readonly (string | null | undefined)[] = [],
    max = BACKUP_DESTINATION_REASON_MAX
): string {
    let safe = value
    for (const secret of secrets) {
        if (typeof secret === 'string' && secret.length > 0) {
            safe = safe.split(secret).join('[redacted]')
        }
    }
    safe = safe
        .replace(
            /(authorization|x-amz-security-token|password|privateKey|passphrase)\s*[:=]\s*[^\s,;]+/gi,
            '$1=[redacted]'
        )
        .replace(/AWS4-HMAC-SHA256[^\n]*/g, '[signature redacted]')
        .replace(/\s+/g, ' ')
        .trim()
    if (safe === '')
        return 'the backup destination test failed without a message'
    return safe.length > max ? `…${safe.slice(-max)}` : safe
}

export function secretsOfCredentials(
    credentials: BackupDestinationAdapterCredentials | null
): string[] {
    if (credentials === null) return []
    return [
        credentials.secretAccessKey,
        credentials.sessionToken,
        credentials.password,
        credentials.privateKey,
        credentials.passphrase,
    ].filter(
        (value): value is string => typeof value === 'string' && value !== ''
    )
}
