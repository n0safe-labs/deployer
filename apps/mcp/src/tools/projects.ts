import { optionalInteger, optionalString } from './args'

import type { ToolDefinition } from './types'

/**
 * Projects are read from the BFF's `/projects` screen read. The project service
 * owns the filter grammar and the caller's membership; this tool forwards only
 * the documented search/sort/page fields and never widens the scope.
 */
export const projectsListTool: ToolDefinition = {
    name: 'projects.list',
    title: 'List projects',
    description:
        'List the projects the configured token can see. Read-only; supports search and offset pagination.',
    inputSchema: {
        type: 'object',
        properties: {
            search: {
                type: 'string',
                description: 'Match a project name.',
                maxLength: 200,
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
    async handler(args, { bff }) {
        const limit = optionalInteger(args, 'limit', 20)
        const offset = optionalInteger(args, 'offset', 0)
        const search = optionalString(args, 'search')
        return bff.getJson('/projects', {
            limit,
            offset,
            ...(search === undefined ? {} : { search }),
        })
    },
}
