import { encodeSegment, optionalInteger, resolvedProjectId } from './args'
import {
    asRecord,
    numberOr,
    optionalArray,
    requireArray,
    requireRecord,
} from './shapes'

import type { ToolDefinition } from './types'

/**
 * Services are listed from `/services` when unscoped. A project-scoped read uses
 * `/projects/{projectId}` instead: the service row does not carry its project id,
 * and the project detail is the BFF's real read that returns exactly that
 * project's services (the same rows) without a filter grammar the MCP server
 * would otherwise have to re-implement.
 */
export const servicesListTool: ToolDefinition = {
    name: 'services.list',
    title: 'List services',
    description:
        'List services, optionally scoped to one project. Uses DEPLOYER_PROJECT_ID when projectId is omitted.',
    inputSchema: {
        type: 'object',
        properties: {
            projectId: {
                type: 'string',
                description:
                    'Project id to scope to. Defaults to DEPLOYER_PROJECT_ID when set.',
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
    async handler(args, { bff, config }) {
        const limit = optionalInteger(args, 'limit', 20)
        const offset = optionalInteger(args, 'offset', 0)
        const projectId = resolvedProjectId(args, config.projectId)

        if (projectId !== undefined) {
            const detail = requireRecord(
                await bff.getJson(`/projects/${encodeSegment(projectId)}`),
                'project detail'
            )
            const all = requireArray(detail.services, 'project services')
            return {
                services: all.slice(offset, offset + limit),
                total: all.length,
                limit,
                offset,
                projectId,
                notChecked: optionalArray(detail.notChecked),
            }
        }

        const page = requireRecord(
            await bff.getJson('/services', { limit, offset }),
            'service list'
        )
        const services = requireArray(page.data, 'service list')
        const meta = asRecord(page.meta)
        return {
            services,
            total:
                meta === null
                    ? services.length
                    : numberOr(meta.total, services.length),
            limit,
            offset,
        }
    },
}
