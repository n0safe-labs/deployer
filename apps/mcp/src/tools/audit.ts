import { optionalInteger, optionalString } from './args'
import { requireArray, requireRecord } from './shapes'

import type { JsonSchema, ToolDefinition } from './types'

const auditListSchema: JsonSchema = {
    type: 'object',
    properties: {
        action: {
            type: 'string',
            description: 'Only this recorded action.',
            minLength: 1,
            maxLength: 200,
        },
        beforeId: {
            type: 'integer',
            description: 'Newest-first cursor from a previous page.',
            minimum: 1,
        },
        limit: {
            type: 'integer',
            description: 'Page size (1-200).',
            minimum: 1,
            maximum: 200,
            default: 50,
        },
    },
    additionalProperties: false,
}

export const auditListTool: ToolDefinition = {
    name: 'audit.list',
    title: 'Read the platform audit log',
    description:
        'Read the platform audit chain newest first, optionally filtered by action. Cursor pagination via nextCursor/beforeId.',
    inputSchema: auditListSchema,
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const limit = optionalInteger(args, 'limit', 50)
        const action = optionalString(args, 'action')
        const beforeId =
            typeof args.beforeId === 'number' ? args.beforeId : undefined
        const page = requireRecord(
            await sdk.audit.list({
                query: {
                    limit,
                    ...(action === undefined ? {} : { action }),
                    ...(beforeId === undefined ? {} : { beforeId }),
                },
            }),
            'audit page'
        )
        return {
            events: requireArray(page.items, 'audit page'),
            nextCursor: page.nextCursor ?? null,
            hasMore: page.hasMore === true,
            limit,
        }
    },
}

export const auditVerifyTool: ToolDefinition = {
    name: 'audit.verify',
    title: 'Verify the audit hash chain',
    description:
        'Walk a window of the platform audit chain and report the first event that does not verify.',
    inputSchema: {
        type: 'object',
        properties: {
            fromId: {
                type: 'integer',
                description: 'Start of the window (default: newest rows).',
                minimum: 1,
            },
            toId: {
                type: 'integer',
                description: 'End of the window (default: newest event).',
                minimum: 1,
            },
            limit: {
                type: 'integer',
                description: 'Rows to walk (1-5000).',
                minimum: 1,
                maximum: 5000,
                default: 1000,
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
        const limit = optionalInteger(args, 'limit', 1000)
        const fromId = typeof args.fromId === 'number' ? args.fromId : undefined
        const toId = typeof args.toId === 'number' ? args.toId : undefined
        return sdk.audit.verify({
            query: {
                limit,
                ...(fromId === undefined ? {} : { fromId }),
                ...(toId === undefined ? {} : { toId }),
            },
        })
    },
}

export const auditRetentionTool: ToolDefinition = {
    name: 'audit.retention',
    title: 'Read audit retention state',
    description:
        'Read the configured audit retention window, event and checkpoint counts, and the latest checkpoint.',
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
        return sdk.audit.retention({})
    },
}

export const accessAuditTool: ToolDefinition = {
    name: 'access.audit',
    title: 'Read the identity audit log',
    description:
        'Read the identity audit log (sign-ins, role changes, invitations and API keys).',
    inputSchema: {
        type: 'object',
        properties: {
            action: {
                type: 'string',
                description: 'Only this action.',
                minLength: 1,
                maxLength: 120,
            },
            beforeId: {
                type: 'integer',
                description: 'Read the next older page before this id.',
                minimum: 1,
            },
            limit: {
                type: 'integer',
                description: 'Page size (1-200).',
                minimum: 1,
                maximum: 200,
                default: 50,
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
        const limit = optionalInteger(args, 'limit', 50)
        const action = optionalString(args, 'action')
        const beforeId =
            typeof args.beforeId === 'number' ? args.beforeId : undefined
        return sdk.access.audit.list({
            query: {
                limit,
                ...(action === undefined ? {} : { action }),
                ...(beforeId === undefined ? {} : { beforeId }),
            },
        })
    },
}
