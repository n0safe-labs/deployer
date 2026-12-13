import { Context, Effect } from 'effect'

import type {
    DatabaseBackupExecution,
    ManagedDatabase,
} from '@deployer/contracts-entities'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type DatabaseListOptions = {
    readonly projectId?: string
    readonly engine?: ManagedDatabase['engine']
    readonly limit: number
    readonly offset: number
}

export type DatabaseCreateOptions = {
    readonly projectId: string
    readonly name: string
    readonly engine: string
    readonly image?: string
    readonly databaseName?: string
    readonly username?: string
}

export type DatabaseConnection = {
    readonly url: string
    readonly host: string
    readonly port: number
    readonly database: string
    readonly username: string
    readonly password: string
    readonly publicPort: number | null
}

export type DatabasesCommandServiceShape = {
    readonly list: (options: DatabaseListOptions) => Effect.Effect<
        CommandResult<{
            readonly databases: readonly ManagedDatabase[]
            readonly total: number
        }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly show: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: DatabaseCreateOptions
    ) => Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly remove: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<{ readonly ok: boolean }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly start: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly stop: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly restart: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly connection: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<DatabaseConnection>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly backups: (
        databaseId: string
    ) => Effect.Effect<
        CommandResult<readonly DatabaseBackupExecution[]>,
        CommandError,
        BffClient | CredentialStore
    >
}

class DatabasesCommandServiceImpl implements DatabasesCommandServiceShape {
    list(
        options: DatabaseListOptions
    ): ReturnType<DatabasesCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.databases.list({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.projectId === undefined
                        ? {}
                        : {
                              filter: {
                                  projectId: {
                                      operator: 'eq' as const,
                                      value: options.projectId,
                                  },
                              },
                          }),
                },
            })
            const databases = page.data
            return {
                data: { databases, total: page.meta.total },
                human: renderDatabases(databases),
            }
        }).pipe(Effect.withSpan('cli.databases.list'))
    }

    show(databaseId: string): ReturnType<DatabasesCommandServiceShape['show']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const database = yield* client.databases.findById({
                params: { id: databaseId },
            })
            return {
                data: database,
                human: renderDatabase(database),
            }
        }).pipe(Effect.withSpan('cli.databases.show'))
    }

    create(
        options: DatabaseCreateOptions
    ): ReturnType<DatabasesCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const database = yield* client.databases.create({
                projectId: options.projectId,
                name: options.name,
                engine: options.engine as ManagedDatabase['engine'],
                ...(options.image === undefined
                    ? {}
                    : { image: options.image }),
                ...(options.databaseName === undefined
                    ? {}
                    : { databaseName: options.databaseName }),
                ...(options.username === undefined
                    ? {}
                    : { username: options.username }),
            })
            return {
                data: database,
                human: `Created ${database.name} (${database.id}) ${database.status}`,
            }
        }).pipe(Effect.withSpan('cli.databases.create'))
    }

    remove(
        databaseId: string
    ): ReturnType<DatabasesCommandServiceShape['remove']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const plan = yield* client.databases.deletePlan({
                params: { id: databaseId },
            })
            yield* client.databases.delete({
                params: { id: databaseId },
                body: {
                    confirmationToken: plan.confirmationToken,
                    keepVolume: true,
                },
            })
            return {
                data: { ok: true },
                human: `Deleted database ${databaseId} (the volume is kept).`,
            }
        }).pipe(Effect.withSpan('cli.databases.delete'))
    }

    start(
        databaseId: string
    ): ReturnType<DatabasesCommandServiceShape['start']> {
        return lifecycle('start', databaseId)
    }

    stop(databaseId: string): ReturnType<DatabasesCommandServiceShape['stop']> {
        return lifecycle('stop', databaseId)
    }

    restart(
        databaseId: string
    ): ReturnType<DatabasesCommandServiceShape['restart']> {
        return lifecycle('restart', databaseId)
    }

    connection(
        databaseId: string
    ): ReturnType<DatabasesCommandServiceShape['connection']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const connection = yield* client.databases.connectionString({
                params: { id: databaseId },
            })
            return {
                data: connection,
                human: [
                    `Connection string (shown once): ${connection.url}`,
                    `Host ${connection.host}:${String(connection.port)}  database ${connection.database}  user ${connection.username}`,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.databases.connection'))
    }

    backups(
        databaseId: string
    ): ReturnType<DatabasesCommandServiceShape['backups']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.databases.backupExecutionList({
                query: { databaseId },
            })
            return {
                data: page.data,
                human:
                    page.data.length === 0
                        ? 'No backup executions.'
                        : page.data
                              .map(
                                  (execution) =>
                                      `${execution.id}  ${execution.status}  ${String(execution.sizeBytes)}B  ${execution.startedAt instanceof Date ? execution.startedAt.toISOString() : String(execution.startedAt)}`
                              )
                              .join('\n'),
            }
        }).pipe(Effect.withSpan('cli.databases.backups'))
    }
}

function lifecycle(
    action: 'start' | 'stop' | 'restart',
    databaseId: string
): ReturnType<DatabasesCommandServiceShape['start']> {
    return Effect.gen(function* () {
        const bff = yield* BffClient
        const { client } = yield* bff.connect()
        const input = { params: { id: databaseId }, body: {} }
        const database =
            action === 'start'
                ? yield* client.databases.start(input)
                : action === 'stop'
                  ? yield* client.databases.stop(input)
                  : yield* client.databases.restart(input)
        return {
            data: database,
            human: `${database.name}  ${database.status}`,
        }
    }).pipe(Effect.withSpan(`cli.databases.${action}`))
}

function renderDatabases(databases: readonly ManagedDatabase[]): string {
    if (databases.length === 0) return 'No databases.'
    return databases
        .map(
            (database) =>
                `${database.id}  ${database.name}  ${database.engine}  ${database.status}  ${database.projectId}`
        )
        .join('\n')
}

function renderDatabase(database: ManagedDatabase): string {
    return [
        `${database.name}  ${database.id}`,
        `Engine: ${database.engine}  status: ${database.status}`,
        `Project: ${database.projectId}  service: ${database.serviceId}`,
        `Image: ${database.image}  port: ${String(database.port)}  database: ${database.databaseName}`,
        `Volume: ${database.volumeName}  public port: ${database.publicPort === null ? 'none' : String(database.publicPort)}`,
    ].join('\n')
}

export class DatabasesCommandService extends Context.Service<
    DatabasesCommandService,
    DatabasesCommandServiceShape
>()('cli/commands/DatabasesCommandService') {
    static readonly live = DatabasesCommandServiceImpl
}
