import { Context, Effect } from 'effect'

import type {
    ConnectorsConnector,
    ConnectorsCreate,
    ConnectorsList,
    ConnectorsListQuery,
    ConnectorsQueryInput,
    ConnectorsQueryResult,
    ConnectorsTest,
} from '@deployer/bff-contracts/modules/connectors/connectors'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type ConnectorListOptions = {
    readonly dialect?: ConnectorsListQuery['dialect']
    readonly status?: ConnectorsListQuery['status']
    readonly projectId?: string
    readonly limit: number
}

export type ConnectorCreateOptions = {
    readonly name: string
    readonly dialect: ConnectorsCreate['dialect']
    readonly host?: string
    readonly port?: number
    readonly database: string
    readonly username?: string
    readonly password?: string
    readonly sslMode?: ConnectorsCreate['sslMode']
    readonly projectId?: string
}

type ConnectorsEffectClient = {
    list(input: {
        readonly query: ConnectorsListQuery
    }): Effect.Effect<ConnectorsList, unknown>
    create(input: {
        readonly body: ConnectorsCreate
    }): Effect.Effect<ConnectorsConnector, unknown>
    test(input: {
        readonly params: { readonly id: string }
    }): Effect.Effect<ConnectorsTest, unknown>
    query(input: {
        readonly params: { readonly id: string }
        readonly body: ConnectorsQueryInput
    }): Effect.Effect<ConnectorsQueryResult, unknown>
}

const connectorsOf = (client: unknown): ConnectorsEffectClient =>
    (client as { connectors: ConnectorsEffectClient }).connectors

const renderConnector = (connector: ConnectorsConnector): string =>
    [
        `${connector.name} (${connector.id})`,
        `dialect: ${connector.dialect}`,
        `status: ${connector.status}`,
        `secret: ${connector.hasSecret ? 'sealed' : 'missing'}`,
        ...(connector.lastTestResult === null
            ? []
            : [
                  `last test: ${connector.lastTestResult.status}${connector.lastTestResult.reason === null ? '' : ` (${connector.lastTestResult.reason})`}`,
              ]),
    ].join('\n')

const renderList = (list: ConnectorsList): string =>
    list.items.length === 0
        ? 'No database connectors.'
        : list.items
              .map(
                  (item) =>
                      `${item.id}  ${item.name}  ${item.dialect}  ${item.status}  secret=${item.hasSecret ? 'sealed' : 'missing'}`
              )
              .join('\n')

const renderCell = (value: unknown): string => {
    if (value === null || value === undefined) return 'NULL'
    if (typeof value === 'string') return value
    return JSON.stringify(value) || 'NULL'
}

const renderQuery = (result: ConnectorsQueryResult): string => {
    const lines = [result.columns.join('\t')]
    for (const row of result.rows) {
        lines.push(
            result.columns.map((column) => renderCell(row[column])).join('\t')
        )
    }
    lines.push(
        `${String(result.rowCount)} row(s) in ${String(result.durationMs)} ms${result.truncated ? ' (truncated)' : ''} · history ${result.audit.historyId}`
    )
    return lines.join('\n')
}

export type ConnectorsCommandServiceShape = {
    readonly list: (
        options: ConnectorListOptions
    ) => Effect.Effect<
        CommandResult<ConnectorsList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: ConnectorCreateOptions
    ) => Effect.Effect<
        CommandResult<ConnectorsConnector>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly test: (
        connectorId: string
    ) => Effect.Effect<
        CommandResult<ConnectorsTest>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly query: (
        connectorId: string,
        input: ConnectorsQueryInput
    ) => Effect.Effect<
        CommandResult<ConnectorsQueryResult>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ConnectorsCommandServiceImpl implements ConnectorsCommandServiceShape {
    list(
        options: ConnectorListOptions
    ): ReturnType<ConnectorsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const list = yield* connectorsOf(client).list({
                query: {
                    ...(options.dialect === undefined
                        ? {}
                        : { dialect: options.dialect }),
                    ...(options.status === undefined
                        ? {}
                        : { status: options.status }),
                    ...(options.projectId === undefined
                        ? {}
                        : { projectId: options.projectId }),
                    limit: options.limit,
                },
            })
            return { data: list, human: renderList(list) }
        }).pipe(Effect.withSpan('cli.connectors.list'))
    }

    create(
        options: ConnectorCreateOptions
    ): ReturnType<ConnectorsCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const connector = yield* connectorsOf(client).create({
                body: {
                    name: options.name,
                    dialect: options.dialect,
                    database: options.database,
                    ...(options.host === undefined
                        ? {}
                        : { host: options.host }),
                    ...(options.port === undefined
                        ? {}
                        : { port: options.port }),
                    ...(options.username === undefined
                        ? {}
                        : { username: options.username }),
                    ...(options.password === undefined
                        ? {}
                        : { password: options.password }),
                    ...(options.sslMode === undefined
                        ? {}
                        : { sslMode: options.sslMode }),
                    ...(options.projectId === undefined
                        ? {}
                        : { projectId: options.projectId }),
                    options: {},
                },
            })
            return { data: connector, human: renderConnector(connector) }
        }).pipe(Effect.withSpan('cli.connectors.create'))
    }

    test(
        connectorId: string
    ): ReturnType<ConnectorsCommandServiceShape['test']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* connectorsOf(client).test({
                params: { id: connectorId },
            })
            return {
                data: result,
                human: `${renderConnector(result.connector)}\ntest: ${result.result.status}${result.result.reason === null ? '' : ` (${result.result.reason})`}`,
            }
        }).pipe(Effect.withSpan('cli.connectors.test'))
    }

    query(
        connectorId: string,
        input: ConnectorsQueryInput
    ): ReturnType<ConnectorsCommandServiceShape['query']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* connectorsOf(client).query({
                params: { id: connectorId },
                body: input,
            })
            return { data: result, human: renderQuery(result) }
        }).pipe(Effect.withSpan('cli.connectors.query'))
    }
}

export class ConnectorsCommandService extends Context.Service<
    ConnectorsCommandService,
    ConnectorsCommandServiceShape
>()('cli/commands/ConnectorsCommandService') {
    static readonly live = ConnectorsCommandServiceImpl
}
