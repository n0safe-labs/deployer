import { optionalString } from './args'
import { ToolInputError, type ToolDefinition } from './types'

export const metricsSummaryTool: ToolDefinition = {
    name: 'metrics.summary',
    title: 'Read the operational summary',
    description:
        'Read the platform operational summary: deployment and queue counts, inventory, fleet, backups, certificates, API tokens, SLOs and alerts. Requires the analytics read capability.',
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
        return sdk.metrics.summary({})
    },
}

export const groupsSchemaTool: ToolDefinition = {
    name: 'groups.settings',
    title: 'Read the group settings schema',
    description:
        'Read the settings schema every group inherits: names, value shapes, inheritance and when changes apply. Read-only.',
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
        return sdk.groups.schema({})
    },
}

export const groupDomainsTool: ToolDefinition = {
    name: 'groups.domains',
    title: 'List a group’s domains',
    description:
        'Read the domains attached to one group, with their verification state and owning project.',
    inputSchema: {
        type: 'object',
        properties: {
            groupId: {
                type: 'string',
                description: 'Group (project) id.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['groupId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const groupId = optionalString(args, 'groupId')
        if (groupId === undefined || groupId.length === 0) {
            throw new ToolInputError('groupId is required.')
        }
        return sdk.groups.domains({ params: { groupId } })
    },
}

export const deploymentsDiagnoseTool: ToolDefinition = {
    name: 'deployments.diagnose',
    title: 'Diagnose a failed deployment',
    description:
        'Read the deterministic diagnosis of a failed deployment (release): matched findings, evidence and next actions. Read-only; it never retries or rolls back.',
    inputSchema: {
        type: 'object',
        properties: {
            id: {
                type: 'string',
                description: 'Deployment/release id.',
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
        return sdk.releases.diagnose({ params: { id } })
    },
}
