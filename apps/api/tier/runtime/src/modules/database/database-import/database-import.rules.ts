import { basename } from 'node:path'

import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type { CreateContainerOptions } from '@deployer/docker'
import type {
    DatabaseImportInput,
    DatabaseImportMode,
} from '@deployer/runtime-contracts'
import { DATABASE_IMPORT_MAX_BYTES } from '@deployer/runtime-contracts'

import { MANAGED_DATABASE_OVERLAY } from '../managed-database/managed-database.rules'

/** The temp mount inside the one-shot import container. */
export const DATABASE_IMPORT_MOUNT_PATH = '/import'
export const DATABASE_IMPORT_FILE_PATH = `${DATABASE_IMPORT_MOUNT_PATH}/dump`
export const DATABASE_IMPORT_PGPASS_PATH = `${DATABASE_IMPORT_MOUNT_PATH}/pgpass`
export const DATABASE_IMPORT_MYSQL_CONFIG_PATH = `${DATABASE_IMPORT_MOUNT_PATH}/client.cnf`
export const DATABASE_IMPORT_MYSQL_ROOT_CONFIG_PATH = `${DATABASE_IMPORT_MOUNT_PATH}/root.cnf`
export const DATABASE_IMPORT_MONGO_CONFIG_PATH = `${DATABASE_IMPORT_MOUNT_PATH}/mongo.yml`

export const MONGO_ARCHIVE_MAGIC = Object.freeze([0x6d, 0xe2, 0x99, 0x81])
const GZIP_MAGIC = Object.freeze([0x1f, 0x8b])
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/

/** How the bytes have to be handed to the engine. */
export type DatabaseImportArchive = 'none' | 'plain' | 'gzip'

export type DatabaseImportValidation =
    | {
          readonly ok: true
          readonly filename: string
          readonly sizeBytes: number
          readonly mode: DatabaseImportMode
          readonly archive: DatabaseImportArchive
      }
    | { readonly ok: false; readonly reason: string }

function formatMib(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

/**
 * Redis has no SQL/BSON restore path: its RDB is a binary snapshot of the
 * process, restored by starting the server on the file. Importing an arbitrary
 * byte stream into a running Redis is how a database is corrupted, so the
 * runtime refuses it rather than pretending an SQL import applies.
 */
export function databaseImportRefusal(
    engine: ManagedDatabaseEngine
): string | null {
    return engine === 'redis'
        ? "engine_unsupported: dump import is not supported for 'redis' databases (Redis stores an RDB snapshot, not a SQL dump). Restore Redis from a platform backup rather than importing a dump into the running server."
        : null
}

function looksLikeMongoArchive(bytes: Buffer): DatabaseImportArchive | null {
    if (bytes.length >= 4) {
        const magic = [bytes[0], bytes[1], bytes[2], bytes[3]]
        if (magic.every((byte, index) => byte === MONGO_ARCHIVE_MAGIC[index])) {
            return 'plain'
        }
    }
    if (
        bytes.length >= 2 &&
        bytes[0] === GZIP_MAGIC[0] &&
        bytes[1] === GZIP_MAGIC[1]
    ) {
        return 'gzip'
    }
    return null
}

function decodeBase64(content: string): Buffer | null {
    if (content.length === 0 || content.length % 4 !== 0) return null
    if (!BASE64_PATTERN.test(content)) return null
    const bytes = Buffer.from(content, 'base64')
    // `Buffer.from` is forgiving; require the canonical form the dashboard emits.
    return bytes.toString('base64') === content ? bytes : null
}

/**
 * Everything the caller can get wrong, checked BEFORE a container exists.
 *
 * The filename is reduced to its base name: nothing from the request is used
 * as a path, a shell string or a container name. The decoded byte length is the
 * authority for the size limit, not a client-supplied number.
 */
export function validateDatabaseImport(
    engine: ManagedDatabaseEngine,
    input: DatabaseImportInput
): DatabaseImportValidation {
    const refusal = databaseImportRefusal(engine)
    if (refusal !== null) return { ok: false, reason: refusal }

    const filename = input.filename.trim()
    if (
        filename.length === 0 ||
        filename.length > 255 ||
        filename.includes('\0') ||
        basename(filename) !== filename
    ) {
        return {
            ok: false,
            reason: 'The file name must be a plain name without a directory path.',
        }
    }

    if (input.content.length === 0) {
        return { ok: false, reason: 'The selected file is empty.' }
    }
    const bytes = decodeBase64(input.content)
    if (bytes === null) {
        return {
            ok: false,
            reason: 'The upload is not valid base64; choose the file again.',
        }
    }
    if (bytes.length === 0) {
        return { ok: false, reason: 'The selected file is empty.' }
    }
    if (bytes.length > DATABASE_IMPORT_MAX_BYTES) {
        return {
            ok: false,
            reason: `The dump is ${formatMib(bytes.length)}; the limit is ${formatMib(DATABASE_IMPORT_MAX_BYTES)}.`,
        }
    }

    if (input.replace && !input.confirm) {
        return {
            ok: false,
            reason: 'Replacing the existing data drops it first. Send replace with confirm to proceed.',
        }
    }

    let archive: DatabaseImportArchive = 'none'
    if (engine === 'mongodb') {
        const detected = looksLikeMongoArchive(bytes)
        if (detected === null) {
            return {
                ok: false,
                reason: 'MongoDB needs a mongodump archive (plain or gzip). This file does not look like one.',
            }
        }
        archive = detected
    } else if (bytes.includes(0)) {
        return {
            ok: false,
            reason: 'This engine needs a text SQL dump; the selected file looks binary.',
        }
    }

    return {
        ok: true,
        filename,
        sizeBytes: bytes.length,
        mode: input.replace ? 'replace' : 'append',
        archive,
    }
}

/** A UUID-derived name; never the user's file name. */
export function databaseImportVolumeName(executionId: string): string {
    return `deployer-db-import-${executionId.replaceAll('-', '').slice(0, 16)}`
}

export function databaseImportContainerName(executionId: string): string {
    return `deployer-db-import-${executionId}`
}

/**
 * The one-shot container joins the managed-database overlay, so it reaches the
 * database by the same DNS name and never publishes a port. The dump lives on
 * a named volume that is removed with the container; nothing is bind-mounted
 * from the API host, which is what makes this work when the runtime itself is
 * containerised.
 */
export function buildDatabaseImportContainer(input: {
    readonly database: {
        readonly id: string
        readonly image: string
    }
    readonly executionId: string
    readonly volumeName: string
}): CreateContainerOptions {
    return {
        Image: input.database.image,
        name: databaseImportContainerName(input.executionId),
        // The engine images have entrypoints that start a server. Override them
        // so this container only hosts the import tools and the temp volume.
        Entrypoint: ['/bin/sh'],
        Cmd: ['-c', 'sleep 3600'],
        // The temp volume is fresh and root-owned; the tool container runs as
        // root so every image can write its private auth file, whatever USER
        // the engine image sets for its server process.
        User: '0',
        Labels: {
            'deployer.managed': 'true',
            'deployer.managed_kind': 'database-import',
            'deployer.database_id': input.database.id,
            'deployer.database_import_id': input.executionId,
        },
        HostConfig: {
            AutoRemove: false,
            NetworkMode: MANAGED_DATABASE_OVERLAY,
            Mounts: [
                {
                    Type: 'volume',
                    Source: input.volumeName,
                    Target: DATABASE_IMPORT_MOUNT_PATH,
                    ReadOnly: false,
                },
            ],
        },
        Tty: false,
    }
}

export interface DatabaseImportStep {
    readonly id: string
    readonly cmd: readonly string[]
    /** Text written to the step's stdin; never logged. */
    readonly input?: string
}

export interface DatabaseImportPlan {
    /** Non-secret environment entries; auth files are on the temp volume. */
    readonly environment: readonly string[]
    readonly steps: readonly DatabaseImportStep[]
    /** Paths removed with the temp volume; recorded so cleanup is explicit. */
    readonly temporaryPaths: readonly string[]
}

function pgpassValue(value: string): string {
    return value.replaceAll('\\', '\\\\').replaceAll(':', '\\:')
}

/** `host:port:database:username:password`, one line, escaped per libpq. */
export function postgresPasswordFile(input: {
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
}): string {
    return `${[
        pgpassValue(input.host),
        pgpassValue(String(input.port)),
        pgpassValue(input.databaseName),
        pgpassValue(input.username),
        pgpassValue(input.password),
    ].join(':')}\n`
}

function mysqlOptionValue(value: string): string {
    return `"${value
        .replaceAll('\\', '\\\\')
        .replaceAll('"', '\\"')
        .replaceAll(/\r?\n/g, ' ')}"`
}

/** A `[client]` option file for `--defaults-extra-file`. */
export function mysqlClientOptions(input: {
    readonly host: string
    readonly port: number
    readonly username: string
    readonly password: string
}): string {
    return [
        '[client]',
        `host=${mysqlOptionValue(input.host)}`,
        `port=${String(input.port)}`,
        `user=${mysqlOptionValue(input.username)}`,
        `password=${mysqlOptionValue(input.password)}`,
        '',
    ].join('\n')
}

/** The MongoDB tools' YAML config. JSON string literals are valid YAML scalars. */
export function mongoClientConfig(input: {
    readonly host: string
    readonly port: number
    readonly username: string
    readonly password: string
}): string {
    return [
        `username: ${JSON.stringify(input.username)}`,
        `password: ${JSON.stringify(input.password)}`,
        `host: ${JSON.stringify(input.host)}`,
        `port: ${String(input.port)}`,
        'authenticationDatabase: "admin"',
        '',
    ].join('\n')
}

/** A database name is only interpolated into SQL after it passes this. */
export function safeMysqlIdentifier(value: string): boolean {
    return /^[A-Za-z0-9_$-]+$/.test(value)
}

function writeFileStep(id: string, path: string, input: string) {
    return {
        id,
        cmd: ['sh', '-c', `umask 077; cat > ${path}`],
        input,
    } satisfies DatabaseImportStep
}

/**
 * The steps run INSIDE the one-shot container, in order. Everything secret is
 * written through exec stdin to the temp volume; no password is placed in the
 * container environment or in an argv.
 */
export function planDatabaseImport(input: {
    readonly engine: Exclude<ManagedDatabaseEngine, 'redis'>
    readonly mode: DatabaseImportMode
    readonly archive: DatabaseImportArchive
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly dumpBase64: string
}): DatabaseImportPlan {
    const replace = input.mode === 'replace'
    const steps: DatabaseImportStep[] = [
        {
            id: 'write-dump',
            cmd: [
                'sh',
                '-c',
                `umask 077; base64 -d > ${DATABASE_IMPORT_FILE_PATH}`,
            ],
            input: input.dumpBase64,
        },
    ]

    switch (input.engine) {
        case 'postgres': {
            steps.push(
                writeFileStep(
                    'write-pgpass',
                    DATABASE_IMPORT_PGPASS_PATH,
                    postgresPasswordFile(input)
                )
            )
            const psql = [
                'psql',
                '--host',
                input.host,
                '--port',
                String(input.port),
                '--username',
                input.username,
                '--dbname',
                input.databaseName,
                '--no-password',
                '-v',
                'ON_ERROR_STOP=1',
            ]
            if (replace) {
                steps.push({
                    id: 'replace',
                    cmd: [
                        ...psql,
                        '--command',
                        'DROP SCHEMA public CASCADE; CREATE SCHEMA public;',
                    ],
                })
            }
            steps.push({
                id: 'import',
                // A single transaction makes an append import all-or-nothing;
                // a replacement was already destructive by explicit request.
                cmd: [
                    ...psql,
                    ...(replace ? [] : ['--single-transaction']),
                    '--file',
                    DATABASE_IMPORT_FILE_PATH,
                ],
            })
            return {
                environment: [`PGPASSFILE=${DATABASE_IMPORT_PGPASS_PATH}`],
                steps,
                temporaryPaths: [
                    DATABASE_IMPORT_FILE_PATH,
                    DATABASE_IMPORT_PGPASS_PATH,
                ],
            }
        }
        case 'mysql':
        case 'mariadb': {
            const client = input.engine === 'mysql' ? 'mysql' : 'mariadb'
            steps.push(
                writeFileStep(
                    'write-client-options',
                    DATABASE_IMPORT_MYSQL_CONFIG_PATH,
                    mysqlClientOptions(input)
                )
            )
            if (replace) {
                if (!safeMysqlIdentifier(input.databaseName)) {
                    return {
                        environment: [],
                        steps: [],
                        temporaryPaths: [],
                    }
                }
                steps.push(
                    writeFileStep(
                        'write-root-options',
                        DATABASE_IMPORT_MYSQL_ROOT_CONFIG_PATH,
                        mysqlClientOptions({
                            host: input.host,
                            port: input.port,
                            username: 'root',
                            password: input.password,
                        })
                    )
                )
                steps.push({
                    id: 'replace',
                    cmd: [
                        client,
                        `--defaults-extra-file=${DATABASE_IMPORT_MYSQL_ROOT_CONFIG_PATH}`,
                        '--execute',
                        `DROP DATABASE IF EXISTS \`${input.databaseName}\`; CREATE DATABASE \`${input.databaseName}\`;`,
                    ],
                })
            }
            steps.push({
                id: 'import',
                cmd: [
                    'sh',
                    '-c',
                    `exec ${client} --defaults-extra-file=${DATABASE_IMPORT_MYSQL_CONFIG_PATH} "$1" < ${DATABASE_IMPORT_FILE_PATH}`,
                    'sh',
                    input.databaseName,
                ],
            })
            return {
                environment: [],
                steps,
                temporaryPaths: [
                    DATABASE_IMPORT_FILE_PATH,
                    DATABASE_IMPORT_MYSQL_CONFIG_PATH,
                    ...(replace
                        ? [DATABASE_IMPORT_MYSQL_ROOT_CONFIG_PATH]
                        : []),
                ],
            }
        }
        case 'mongodb': {
            steps.push(
                writeFileStep(
                    'write-mongo-config',
                    DATABASE_IMPORT_MONGO_CONFIG_PATH,
                    mongoClientConfig(input)
                )
            )
            steps.push({
                id: 'import',
                cmd: [
                    'mongorestore',
                    '--config',
                    DATABASE_IMPORT_MONGO_CONFIG_PATH,
                    `--archive=${DATABASE_IMPORT_FILE_PATH}`,
                    '--stopOnError',
                    ...(input.archive === 'gzip' ? ['--gzip'] : []),
                    ...(replace ? ['--drop'] : []),
                ],
            })
            return {
                environment: [],
                steps,
                temporaryPaths: [
                    DATABASE_IMPORT_FILE_PATH,
                    DATABASE_IMPORT_MONGO_CONFIG_PATH,
                ],
            }
        }
    }
}

/** Why a plan refused a replacement before running anything. */
export function databaseImportPlanRefusal(
    plan: DatabaseImportPlan
): string | null {
    return plan.steps.length === 0
        ? 'This database name contains characters the safe replace path does not allow; rename it or import without replace.'
        : null
}

/**
 * The one message an execution row carries for a failed command. It names the
 * step and exit code only: importing tools often echo the statement that
 * failed, and that statement is dump content, not a safe error.
 */
export function databaseImportFailure(step: string, exitCode: number): string {
    return `The ${step} step exited with code ${String(exitCode)}. Check the database state before retrying; the dump was not reported as applied.`
}

/**
 * A bounded, secret-free error sentence for any failure that reached the
 * service from Docker or the ledger. Defence in depth: the expected paths never
 * put a secret in a message, but a daemon error must not be able to write one
 * into the execution history.
 */
export function redactImportError(
    message: string,
    secrets: readonly string[]
): string {
    let safe = message
    for (const secret of secrets) {
        if (secret.length === 0) continue
        safe = safe.replaceAll(secret, '[redacted]')
    }
    safe = safe.replaceAll(/\s+/g, ' ').trim()
    if (safe.length === 0) return 'The import failed without a reason.'
    return safe.length <= 400 ? safe : `${safe.slice(0, 397)}...`
}
