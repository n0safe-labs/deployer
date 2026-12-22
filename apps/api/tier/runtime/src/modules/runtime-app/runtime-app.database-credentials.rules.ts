import { createHash } from 'node:crypto'

import {
    RUNTIME_DATABASE_CREDENTIAL_OVERLAP_DEFAULT_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_TTL_DEFAULT_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS,
    type RuntimeDatabaseCredentialLeaseStatus,
    type RuntimeDatabaseEngine,
} from '@deployer/runtime-app-contracts'

import type { RuleResult } from './runtime-app.g03.rules'

export const DATABASE_CREDENTIAL_DEPENDENCY = 'managed-database'
export const DATABASE_SECRET_STORE_DEPENDENCY = 'database-secret-store'
export const DATABASE_CONNECTION_HELPER_DEPENDENCY =
    'database-connection-helper'
export const DATABASE_CREDENTIAL_MOUNT_DEPENDENCY = 'database-credential-mount'

export const DATABASE_CREDENTIAL_MANUAL_PATH =
    'Provision the managed database and its credential, then retry the credential request.'
export const DATABASE_SECRET_STORE_MANUAL_PATH =
    'Configure the managed database credential secret store (encrypted database credential source) in the runtime.'
export const DATABASE_CONNECTION_HELPER_MANUAL_PATH =
    'Configure the database connection helper delivery mount directory in the runtime environment.'
export const DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH =
    'Mount a writable secrets directory into the workload'

// eslint-disable-next-line no-control-regex -- reject control characters in credential values
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type DatabaseCredentialEnvelope = {
    readonly password: string
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly engine: RuntimeDatabaseEngine
}

export type CredentialLeaseTimeFields = {
    readonly status: RuntimeDatabaseCredentialLeaseStatus
    readonly expiresAt: Date
    readonly overlapExpiresAt: Date | null
    readonly redeemedAt: Date | null
    readonly revokedAt: Date | null
}

export function resolveCredentialTtl(raw: unknown): RuleResult<number> {
    const value =
        raw === undefined
            ? RUNTIME_DATABASE_CREDENTIAL_TTL_DEFAULT_SECONDS
            : raw
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS ||
        value > RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS
    ) {
        return {
            ok: false,
            reason: 'invalid_ttl',
            message: `Credential TTL must be an integer between ${String(RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS)} and ${String(RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS)} seconds`,
        }
    }
    return { ok: true, value }
}

export function resolveCredentialOverlap(raw: unknown): RuleResult<number> {
    const value =
        raw === undefined
            ? RUNTIME_DATABASE_CREDENTIAL_OVERLAP_DEFAULT_SECONDS
            : raw
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS
    ) {
        return {
            ok: false,
            reason: 'invalid_overlap',
            message: `Credential overlap must be an integer between 0 and ${String(RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS)} seconds`,
        }
    }
    return { ok: true, value }
}

export function credentialSecretRef(
    databaseId: string,
    generation: number
): string {
    return `managed-database:${databaseId}:lease:${String(generation)}`
}

export function buildCredentialEnvelope(
    input: DatabaseCredentialEnvelope
): string {
    return JSON.stringify({
        password: input.password,
        host: input.host,
        port: input.port,
        databaseName: input.databaseName,
        username: input.username,
        engine: input.engine,
    })
}

export function parseCredentialEnvelope(
    raw: unknown
): DatabaseCredentialEnvelope | null {
    let value: unknown = raw
    if (typeof raw === 'string') {
        try {
            value = JSON.parse(raw) as unknown
        } catch {
            return null
        }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    const record = value as Record<string, unknown>
    const password = record.password
    const host = record.host
    const port = record.port
    const databaseName = record.databaseName
    const username = record.username
    const engine = record.engine
    if (
        typeof password !== 'string' ||
        password.length === 0 ||
        typeof host !== 'string' ||
        host.trim() === '' ||
        typeof port !== 'number' ||
        !Number.isInteger(port) ||
        port <= 0 ||
        typeof databaseName !== 'string' ||
        databaseName.length === 0 ||
        typeof username !== 'string' ||
        username.length === 0 ||
        (engine !== 'postgres' &&
            engine !== 'mysql' &&
            engine !== 'mariadb' &&
            engine !== 'mongodb' &&
            engine !== 'redis')
    ) {
        return null
    }
    return { password, host, port, databaseName, username, engine }
}

export function isCredentialLeaseExpired(
    row: Pick<
        CredentialLeaseTimeFields,
        'status' | 'expiresAt' | 'overlapExpiresAt'
    >,
    now: Date
): boolean {
    if (row.status !== 'active' && row.status !== 'overlap') {
        return row.status === 'expired'
    }
    if (row.expiresAt.getTime() <= now.getTime()) return true
    if (
        row.status === 'overlap' &&
        row.overlapExpiresAt !== null &&
        row.overlapExpiresAt.getTime() <= now.getTime()
    ) {
        return true
    }
    return false
}

export function effectiveCredentialLeaseStatus(
    row: Pick<
        CredentialLeaseTimeFields,
        'status' | 'expiresAt' | 'overlapExpiresAt'
    >,
    now: Date
): RuntimeDatabaseCredentialLeaseStatus {
    return isCredentialLeaseExpired(row, now) ? 'expired' : row.status
}

export function isLeaseRedeemable(
    row: CredentialLeaseTimeFields,
    now: Date
): boolean {
    if (row.revokedAt !== null) return false
    if (row.redeemedAt !== null) return false
    if (row.status !== 'active' && row.status !== 'overlap') return false
    return !isCredentialLeaseExpired(row, now)
}

export function overlapDeadline(
    now: Date,
    overlapSeconds: number,
    existingExpiresAt: Date
): Date {
    const candidate = now.getTime() + overlapSeconds * 1000
    return new Date(Math.min(existingExpiresAt.getTime(), candidate))
}

export function encodeLeaseCursor(input: {
    readonly issuedAt: Date
    readonly id: string
}): string {
    return Buffer.from(
        JSON.stringify([input.issuedAt.toISOString(), input.id]),
        'utf8'
    ).toString('base64url')
}

export function decodeLeaseCursor(
    raw: string
): { readonly issuedAt: Date; readonly id: string } | null {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(raw, 'base64url').toString('utf8')
        )
        if (
            !Array.isArray(parsed) ||
            parsed.length !== 2 ||
            typeof parsed[0] !== 'string' ||
            typeof parsed[1] !== 'string'
        ) {
            return null
        }
        const issuedAt = new Date(parsed[0])
        if (!Number.isFinite(issuedAt.getTime())) return null
        if (!UUID_SHAPE.test(parsed[1])) return null
        return { issuedAt, id: parsed[1] }
    } catch {
        return null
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
            return `{${Object.keys(record)
                .sort()
                .map(
                    (key) =>
                        `${JSON.stringify(key)}:${canonicalJson(record[key])}`
                )
                .join(',')}}`
        }
        default:
            return 'null'
    }
}

export function credentialRequestHash(input: unknown): string {
    return createHash('sha256')
        .update(canonicalJson(input), 'utf8')
        .digest('hex')
}

export function sanitizeRevokeReason(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const cleaned = raw
        .replace(CONTROL_CHAR_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned === '') return null
    return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned
}

export function isCredentialUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_SHAPE.test(value)
}
