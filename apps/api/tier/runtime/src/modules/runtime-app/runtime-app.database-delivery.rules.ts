import { Context } from 'effect'

import type {
    RuntimeDatabaseConnectionDelivery,
    RuntimeDatabaseEngine,
} from '@deployer/runtime-app-contracts'

export const DATABASE_CONNECTION_DELIVERY_TARGET_DIR =
    '/run/deployer-secrets/database'
export const DATABASE_DELIVERY_FILE_MODE = '0400' as const

export type RuntimeDatabaseConnectionDeliveryConfig = {
    readonly mountDir: string | null
    readonly targetDir?: string | null
}

export class RuntimeDatabaseConnectionDeliveryConfigPort extends Context.Service<
    RuntimeDatabaseConnectionDeliveryConfigPort,
    RuntimeDatabaseConnectionDeliveryConfig
>()('runtime/RuntimeDatabaseConnectionDeliveryConfigPort') {}

// eslint-disable-next-line no-control-regex -- reject control characters in database delivery fields
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const SECRET_ENV_KEY_PATTERN = /(password|passwd|secret|token|credential)/i

export function validateDeliveryPath(
    raw: unknown,
    field: string
):
    | { readonly ok: true; readonly value: string }
    | {
          readonly ok: false
          readonly message: string
      } {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return { ok: false, message: `${field} must be a non-empty path` }
    }
    const value = raw.trim()
    if (
        !value.startsWith('/') ||
        CONTROL_CHAR_PATTERN.test(value) ||
        value.includes('\\') ||
        value.split('/').some((segment) => segment === '..')
    ) {
        return {
            ok: false,
            message: `${field} must be an absolute path without traversal`,
        }
    }
    return { ok: true, value: value.replace(/\/+$/, '') || '/' }
}

export function deliveryFilePaths(input: {
    readonly databaseId: string
    readonly targetDir: string
}): {
    readonly envPath: string
    readonly envPreviousPath: string
    readonly dsnPath: string
    readonly dsnPreviousPath: string
} {
    const base = `${input.targetDir}/${input.databaseId}`
    return {
        envPath: `${base}.env`,
        envPreviousPath: `${base}.env.previous`,
        dsnPath: `${base}.dsn`,
        dsnPreviousPath: `${base}.dsn.previous`,
    }
}

export function buildDatabaseConnectionDeliveryPlan(input: {
    readonly databaseId: string
    readonly engine: RuntimeDatabaseEngine
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly credentialRef: string
    readonly mountDir: string
    readonly targetDir?: string
    readonly generatedAt: Date
}): RuntimeDatabaseConnectionDelivery {
    const targetDir = input.targetDir ?? DATABASE_CONNECTION_DELIVERY_TARGET_DIR
    const paths = deliveryFilePaths({
        databaseId: input.databaseId,
        targetDir,
    })
    const env: Record<string, string> = {
        DEPLOYER_DB_HOST: input.host,
        DEPLOYER_DB_PORT: String(input.port),
        DEPLOYER_DB_NAME: input.databaseName,
        DEPLOYER_DB_USER: input.username,
        DEPLOYER_DB_ENV_FILE: paths.envPath,
        DEPLOYER_DB_DSN_FILE: paths.dsnPath,
        DEPLOYER_DB_PREVIOUS_ENV_FILE: paths.envPreviousPath,
        DEPLOYER_DB_PREVIOUS_DSN_FILE: paths.dsnPreviousPath,
    }
    for (const key of Object.keys(env)) {
        if (SECRET_ENV_KEY_PATTERN.test(key)) {
            throw new Error(
                `Connection delivery env must not expose secret key ${key}`
            )
        }
    }
    return {
        databaseId: input.databaseId,
        engine: input.engine,
        credentialRef: input.credentialRef,
        source: 'managed_database_binding',
        files: [
            {
                id: 'env',
                path: paths.envPath,
                mode: DATABASE_DELIVERY_FILE_MODE,
                previousPath: paths.envPreviousPath,
            },
            {
                id: 'dsn',
                path: paths.dsnPath,
                mode: DATABASE_DELIVERY_FILE_MODE,
                previousPath: paths.dsnPreviousPath,
            },
        ],
        env,
        mount: {
            source: input.mountDir,
            target: targetDir,
            readOnly: true,
        },
        leaseRequired: true,
        generatedAt: input.generatedAt.toISOString(),
    }
}
