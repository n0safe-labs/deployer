import { optionalInteger, optionalString } from './args'
import { asRecord, requireArray, requireRecord } from './shapes'
import { ToolInputError, type ToolDefinition } from './types'

export const databasesListTool: ToolDefinition = {
    name: 'databases.list',
    title: 'List managed databases',
    description:
        'List managed databases with engine, status, owning project and the backup executions the caller may read.',
    inputSchema: {
        type: 'object',
        properties: {
            projectId: {
                type: 'string',
                description: 'Only databases of this project.',
                minLength: 1,
                maxLength: 128,
            },
            limit: {
                type: 'integer',
                description: 'Page size (1-100).',
                minimum: 1,
                maximum: 100,
                default: 20,
            },
            offset: {
                type: 'integer',
                description: 'Rows to skip.',
                minimum: 0,
                default: 0,
            },
        },
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const limit = optionalInteger(args, 'limit', 20)
        const offset = optionalInteger(args, 'offset', 0)
        const projectId = optionalString(args, 'projectId')
        const page = requireRecord(
            await sdk.databases.list({
                query: {
                    limit,
                    offset,
                    ...(projectId === undefined
                        ? {}
                        : {
                              filter: {
                                  projectId: {
                                      operator: 'eq' as const,
                                      value: projectId,
                                  },
                              },
                          }),
                },
            }),
            'database list'
        )
        const databases = requireArray(page.data, 'database list')
        const meta = asRecord(page.meta)
        return {
            databases,
            total:
                typeof meta?.total === 'number' ? meta.total : databases.length,
            limit,
            offset,
        }
    },
}

export const databasesGetTool: ToolDefinition = {
    name: 'databases.get',
    title: 'Get a managed database',
    description:
        'Read one managed database by id. The one-time connection string is never returned by this tool.',
    inputSchema: {
        type: 'object',
        properties: {
            id: {
                type: 'string',
                description: 'Database id.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['id'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const id = optionalString(args, 'id')
        if (id === undefined || id.length === 0) {
            throw new ToolInputError('id is required.')
        }
        return sdk.databases.findById({ params: { id } })
    },
}

export const databasesBackupsTool: ToolDefinition = {
    name: 'databases.backups',
    title: 'List database backup executions',
    description:
        'List the backup executions recorded for one managed database, with status, size and checksum facts.',
    inputSchema: {
        type: 'object',
        properties: {
            id: {
                type: 'string',
                description: 'Database id.',
                minLength: 1,
                maxLength: 128,
            },
            limit: {
                type: 'integer',
                description: 'Rows to read (1-200).',
                minimum: 1,
                maximum: 200,
                default: 50,
            },
        },
        required: ['id'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const id = optionalString(args, 'id')
        if (id === undefined || id.length === 0) {
            throw new ToolInputError('id is required.')
        }
        const limit = optionalInteger(args, 'limit', 50)
        const page = requireRecord(
            await sdk.databases.backupExecutionList({
                query: { databaseId: id, limit },
            }),
            'database backup executions'
        )
        return {
            executions: requireArray(page.data, 'database backup executions'),
            limit,
        }
    },
}

export const backupsListTool: ToolDefinition = {
    name: 'backups.list',
    title: 'List platform backups',
    description:
        'Read the platform self-backup list with retention, encryption, destination and per-copy state.',
    inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(_args, { sdk }) {
        return sdk.backups.list({})
    },
}
