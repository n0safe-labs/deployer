import type { RuntimeDatabaseEngine } from '@deployer/runtime-app-contracts'

import { shellQuote } from '../../../database/database-connection/database-connection.rules'
import { databaseConnectionString } from '../../../database/managed-database/managed-database.rules'

export const DATABASE_CONNECTION_DELIVERY_TARGET_DIR =
    '/run/deployer-secrets/database'
export const DATABASE_DELIVERY_FILE_MODE = 0o400
export const DATABASE_DELIVERY_DIR_MODE = 0o700
export const DATABASE_CREDENTIAL_MOUNT_DEPENDENCY = 'database-credential-mount'
export const DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH =
    'Mount a writable secrets directory into the workload'

// eslint-disable-next-line no-control-regex -- reject control characters in delivery fields
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateDeliveryAbsolutePath(
    raw: unknown,
    _field: string
): string | null {
    if (typeof raw !== 'string') return null
    const value = raw.trim()
    if (
        value === '' ||
        !value.startsWith('/') ||
        CONTROL_CHAR_PATTERN.test(value) ||
        value.includes('\\') ||
        value.split('/').some((segment) => segment === '..')
    ) {
        return null
    }
    return value.replace(/\/+$/, '') || '/'
}

export function validateDeliveryDatabaseId(raw: unknown): string | null {
    return typeof raw === 'string' && UUID_SHAPE.test(raw.trim())
        ? raw.trim()
        : null
}

export function writerFileNames(databaseId: string) {
    return {
        env: `${databaseId}.env`,
        envPrevious: `${databaseId}.env.previous`,
        dsn: `${databaseId}.dsn`,
        dsnPrevious: `${databaseId}.dsn.previous`,
    }
}

export function writerEnvPlan(input: {
    readonly databaseId: string
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly targetDir: string
}): Record<string, string> {
    const base = `${input.targetDir}/${input.databaseId}`
    return {
        DEPLOYER_DB_HOST: input.host,
        DEPLOYER_DB_PORT: String(input.port),
        DEPLOYER_DB_NAME: input.databaseName,
        DEPLOYER_DB_USER: input.username,
        DEPLOYER_DB_ENV_FILE: `${base}.env`,
        DEPLOYER_DB_DSN_FILE: `${base}.dsn`,
        DEPLOYER_DB_PREVIOUS_ENV_FILE: `${base}.env.previous`,
        DEPLOYER_DB_PREVIOUS_DSN_FILE: `${base}.dsn.previous`,
    }
}

export function buildDatabaseConnectionFileContents(input: {
    readonly engine: RuntimeDatabaseEngine
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
}): {
    readonly url: string
    readonly envContent: string
    readonly dsnContent: string
} {
    if (
        typeof input.password !== 'string' ||
        input.password.length === 0 ||
        /[\r\n]/.test(input.password)
    ) {
        throw new Error(
            'Database credential password must be a non-empty single-line string'
        )
    }
    if (
        typeof input.host !== 'string' ||
        input.host.trim() === '' ||
        /[\r\n]/.test(input.host)
    ) {
        throw new Error('Database host must be a non-empty single-line string')
    }
    if (!Number.isInteger(input.port) || input.port <= 0) {
        throw new Error('Database port must be a positive integer')
    }
    const url = databaseConnectionString({
        engine: input.engine,
        host: input.host,
        port: input.port,
        databaseName: input.databaseName,
        username: input.username,
        password: input.password,
    })
    const envContent = [
        `DATABASE_URL=${shellQuote(url)}`,
        `DEPLOYER_DB_HOST=${shellQuote(input.host)}`,
        `DEPLOYER_DB_PORT=${shellQuote(String(input.port))}`,
        `DEPLOYER_DB_NAME=${shellQuote(input.databaseName)}`,
        `DEPLOYER_DB_USER=${shellQuote(input.username)}`,
        '',
    ].join('\n')
    return {
        url,
        envContent,
        dsnContent: `${url}\n`,
    }
}
