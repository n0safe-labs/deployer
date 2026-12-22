import { randomUUID } from 'node:crypto'
import {
    chmod,
    mkdir,
    readFile,
    rename,
    stat,
    unlink,
    writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

import type { RuntimeDatabaseEngine } from '@deployer/runtime-app-contracts'

import {
    DATABASE_CONNECTION_DELIVERY_TARGET_DIR,
    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
    DATABASE_DELIVERY_DIR_MODE,
    DATABASE_DELIVERY_FILE_MODE,
    buildDatabaseConnectionFileContents,
    validateDeliveryAbsolutePath,
    validateDeliveryDatabaseId,
    writerEnvPlan,
    writerFileNames,
} from './database-connection-delivery.rules'

export class DatabaseConnectionDeliveryError extends Error {
    readonly code = 'connection_delivery_unavailable' as const
    readonly statusCode = 412

    constructor(
        readonly reason: string,
        readonly dependency: string = DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
        readonly manualPath: string = DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
    ) {
        super(reason)
        this.name = 'DatabaseConnectionDeliveryError'
    }
}

export type DatabaseConnectionDeliveryMountPlan = {
    readonly source: string
    readonly target: string
    readonly readOnly: true
}

export type DatabaseConnectionDeliveryFilePlan = {
    readonly id: 'env' | 'dsn'
    readonly path: string
    readonly mode: '0400'
    readonly previousPath: string
}

export type DatabaseConnectionDeliveryWriteResult = {
    readonly databaseId: string
    readonly sourceDir: string
    readonly mount: DatabaseConnectionDeliveryMountPlan
    readonly files: readonly DatabaseConnectionDeliveryFilePlan[]
    readonly env: Readonly<Record<string, string>>
    readonly writtenAt: string
    readonly previousPreserved: boolean
}

export type DatabaseConnectionDeliveryRemoveResult = {
    readonly databaseId: string
    readonly sourceDir: string
    readonly mount: DatabaseConnectionDeliveryMountPlan
    readonly env: Readonly<Record<string, string>>
    readonly removedFiles: readonly string[]
    readonly removed: true
}

function errorCode(error: unknown): string | null {
    if (typeof error === 'object' && error !== null && 'code' in error) {
        const code = (error as { readonly code?: unknown }).code
        return typeof code === 'string' ? code : null
    }
    return null
}

async function readRaw(filePath: string): Promise<string | null> {
    try {
        return await readFile(filePath, 'utf8')
    } catch (error) {
        if (errorCode(error) === 'ENOENT') return null
        throw error
    }
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
    const temporary = `${filePath}.tmp-${randomUUID()}`
    try {
        await writeFile(temporary, content, {
            encoding: 'utf8',
            mode: DATABASE_DELIVERY_FILE_MODE,
            flag: 'wx',
        })
        await chmod(temporary, DATABASE_DELIVERY_FILE_MODE)
        await rename(temporary, filePath)
        await chmod(filePath, DATABASE_DELIVERY_FILE_MODE)
    } catch (error) {
        await unlink(temporary).catch(() => undefined)
        throw error
    }
}

/**
 * Filesystem writer for runtime database connection files. The caller supplies
 * the short-lived lease credential; the writer emits 0400 `.env`/`.dsn` files
 * in the mounted secrets directory, preserves the previous pair for overlap,
 * and never returns the plaintext credential in its plan.
 */
export class DatabaseConnectionDeliveryWriter {
    constructor(
        private readonly options: {
            readonly now?: () => Date
        } = {}
    ) {}

    private async ensureSourceDir(raw: string): Promise<string> {
        const sourceDir = validateDeliveryAbsolutePath(raw, 'sourceDir')
        if (sourceDir === null) {
            throw new DatabaseConnectionDeliveryError(
                'The database credential mount directory is missing or invalid',
                DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
            )
        }
        try {
            const info = await stat(sourceDir)
            if (!info.isDirectory()) {
                throw new DatabaseConnectionDeliveryError(
                    'The database credential mount path is not a directory',
                    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
                )
            }
        } catch (error) {
            if (error instanceof DatabaseConnectionDeliveryError) throw error
            throw new DatabaseConnectionDeliveryError(
                'The database credential mount directory does not exist',
                DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
            )
        }
        return sourceDir
    }

    async write(input: {
        readonly sourceDir: string
        readonly targetDir?: string | undefined
        readonly databaseId: string
        readonly engine: RuntimeDatabaseEngine
        readonly host: string
        readonly port: number
        readonly databaseName: string
        readonly username: string
        readonly password: string
        readonly rotatePrevious?: boolean | undefined
    }): Promise<DatabaseConnectionDeliveryWriteResult> {
        const sourceDir = await this.ensureSourceDir(input.sourceDir)
        const databaseId = validateDeliveryDatabaseId(input.databaseId)
        if (databaseId === null) {
            throw new DatabaseConnectionDeliveryError(
                'databaseId must be a UUID'
            )
        }
        const targetDir =
            input.targetDir === undefined
                ? DATABASE_CONNECTION_DELIVERY_TARGET_DIR
                : validateDeliveryAbsolutePath(input.targetDir, 'targetDir')
        if (targetDir === null) {
            throw new DatabaseConnectionDeliveryError(
                'targetDir must be an absolute path without traversal'
            )
        }
        let contents: ReturnType<typeof buildDatabaseConnectionFileContents>
        try {
            contents = buildDatabaseConnectionFileContents({
                engine: input.engine,
                host: input.host,
                port: input.port,
                databaseName: input.databaseName,
                username: input.username,
                password: input.password,
            })
        } catch (error) {
            throw new DatabaseConnectionDeliveryError(
                error instanceof Error
                    ? error.message
                    : 'Database connection files are invalid'
            )
        }
        const names = writerFileNames(databaseId)
        const envPath = join(sourceDir, names.env)
        const envPreviousPath = join(sourceDir, names.envPrevious)
        const dsnPath = join(sourceDir, names.dsn)
        const dsnPreviousPath = join(sourceDir, names.dsnPrevious)
        const rotatePrevious = input.rotatePrevious ?? true
        let previousPreserved = false
        try {
            await mkdir(sourceDir, { recursive: true, mode: 0o700 })
            await chmod(sourceDir, DATABASE_DELIVERY_DIR_MODE)
            if (rotatePrevious) {
                const existingEnv = await readRaw(envPath)
                const existingDsn = await readRaw(dsnPath)
                if (existingEnv !== null && existingEnv.length > 0) {
                    await writeAtomic(envPreviousPath, existingEnv)
                    previousPreserved = true
                }
                if (existingDsn !== null && existingDsn.length > 0) {
                    await writeAtomic(dsnPreviousPath, existingDsn)
                    previousPreserved = true
                }
            }
            await writeAtomic(envPath, contents.envContent)
            await writeAtomic(dsnPath, contents.dsnContent)
        } catch (error) {
            if (error instanceof DatabaseConnectionDeliveryError) throw error
            throw new DatabaseConnectionDeliveryError(
                'The database connection files could not be written',
                DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
            )
        }
        const planEnv = writerEnvPlan({
            databaseId,
            host: input.host,
            port: input.port,
            databaseName: input.databaseName,
            username: input.username,
            targetDir,
        })
        const base = `${targetDir}/${databaseId}`
        return {
            databaseId,
            sourceDir,
            mount: { source: sourceDir, target: targetDir, readOnly: true },
            files: [
                {
                    id: 'env',
                    path: `${base}.env`,
                    mode: '0400',
                    previousPath: `${base}.env.previous`,
                },
                {
                    id: 'dsn',
                    path: `${base}.dsn`,
                    mode: '0400',
                    previousPath: `${base}.dsn.previous`,
                },
            ],
            env: planEnv,
            writtenAt: (this.options.now?.() ?? new Date()).toISOString(),
            previousPreserved,
        }
    }

    async remove(input: {
        readonly sourceDir: string
        readonly targetDir?: string | undefined
        readonly databaseId: string
    }): Promise<DatabaseConnectionDeliveryRemoveResult> {
        const sourceDir = await this.ensureSourceDir(input.sourceDir)
        const databaseId = validateDeliveryDatabaseId(input.databaseId)
        if (databaseId === null) {
            throw new DatabaseConnectionDeliveryError(
                'databaseId must be a UUID'
            )
        }
        const targetDir =
            input.targetDir === undefined
                ? DATABASE_CONNECTION_DELIVERY_TARGET_DIR
                : validateDeliveryAbsolutePath(input.targetDir, 'targetDir')
        if (targetDir === null) {
            throw new DatabaseConnectionDeliveryError(
                'targetDir must be an absolute path without traversal'
            )
        }
        const names = writerFileNames(databaseId)
        const hostPaths = [
            join(sourceDir, names.env),
            join(sourceDir, names.envPrevious),
            join(sourceDir, names.dsn),
            join(sourceDir, names.dsnPrevious),
        ]
        const removedFiles: string[] = []
        for (const filePath of hostPaths) {
            try {
                await unlink(filePath)
                removedFiles.push(filePath)
            } catch (error) {
                if (errorCode(error) !== 'ENOENT') {
                    throw new DatabaseConnectionDeliveryError(
                        'The database connection files could not be removed',
                        DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                        DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH
                    )
                }
            }
        }
        const base = `${targetDir}/${databaseId}`
        return {
            databaseId,
            sourceDir,
            mount: { source: sourceDir, target: targetDir, readOnly: true },
            env: {
                DEPLOYER_DB_ENV_FILE: `${base}.env`,
                DEPLOYER_DB_DSN_FILE: `${base}.dsn`,
                DEPLOYER_DB_PREVIOUS_ENV_FILE: `${base}.env.previous`,
                DEPLOYER_DB_PREVIOUS_DSN_FILE: `${base}.dsn.previous`,
            },
            removedFiles,
            removed: true,
        }
    }
}
