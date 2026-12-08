import { optionalInteger, optionalString } from './args'
import {
    numberOr,
    optionalArray,
    requireArray,
    requireRecord,
    stringOrNull,
} from './shapes'
import { ToolInputError, type ToolDefinition } from './types'

export const releaseSetsListTool: ToolDefinition = {
    name: 'releaseSets.list',
    title: 'List release sets',
    description:
        'List release sets (several services released together in waves), filtered by environment or service.',
    inputSchema: {
        type: 'object',
        properties: {
            environment: {
                type: 'string',
                description: 'Only sets for this environment.',
                minLength: 1,
                maxLength: 128,
            },
            serviceId: {
                type: 'string',
                description: 'Only sets that include this service.',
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
        const environment = optionalString(args, 'environment')
        const serviceId = optionalString(args, 'serviceId')
        const page = requireRecord(
            await sdk.releases.listSets({
                query: {
                    limit,
                    offset,
                    ...(environment === undefined ? {} : { environment }),
                    ...(serviceId === undefined ? {} : { serviceId }),
                },
            }),
            'release set list'
        )
        const items = requireArray(page.items, 'release set list')
        return {
            releaseSets: items,
            /** The contract has no total for sets; the page length is all it reports. */
            count: items.length,
            limit,
            offset,
            notChecked: optionalArray(page.notChecked),
        }
    },
}

export const releaseSetsGetTool: ToolDefinition = {
    name: 'releaseSets.get',
    title: 'Get a release set',
    description:
        'Read one release set with its ordered waves, members and progress.',
    inputSchema: {
        type: 'object',
        properties: {
            id: {
                type: 'string',
                description: 'Release set id.',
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
        return sdk.releases.getSet({ params: { releaseSetId: id } })
    },
}

export const previewsListTool: ToolDefinition = {
    name: 'previews.list',
    title: 'List preview environments',
    description:
        'List preview environments, optionally scoped to one project, with provisioning state and expiry.',
    inputSchema: {
        type: 'object',
        properties: {
            projectId: {
                type: 'string',
                description: 'Only previews of this project.',
                minLength: 1,
                maxLength: 128,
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
        const projectId = optionalString(args, 'projectId')
        const page = requireRecord(
            await sdk.releases.previews({
                ...(projectId === undefined ? {} : { query: { projectId } }),
            }),
            'preview list'
        )
        return {
            previews: requireArray(page.items, 'preview list'),
            notChecked: optionalArray(page.notChecked),
            unreadProjects: numberOr(page.unreadProjects, 0),
            generatedAt: stringOrNull(page.generatedAt),
        }
    },
}
