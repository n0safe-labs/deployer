import { redactSecrets } from '../lib/redact'

import {
    encodeSegment,
    optionalId,
    optionalInteger,
    optionalString,
} from './args'
import {
    numberOr,
    optionalArray,
    requireArray,
    requireRecord,
    stringOrNull,
} from './shapes'
import { ToolInputError, type ToolDefinition } from './types'

import type { QueryValue } from '../client/bff-client'

/** The runtime's deployment states as the BFF exposes them (it calls them releases). */
const RELEASE_STATUSES = [
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
    'success',
    'failed',
    'cancelled',
] as const

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
const MAX_LINE_LENGTH = 8_000

function offsetFromCursor(cursor: string): number {
    if (!/^\d{1,9}$/u.test(cursor)) {
        throw new ToolInputError(
            'cursor is not a valid cursor from a previous response.'
        )
    }
    return Number(cursor)
}

function pageCursor(
    offset: number,
    returned: number,
    total: number
): string | null {
    if (returned === 0) return null
    const next = offset + returned
    return next < total ? String(next) : null
}

/**
 * The operator's "deployment" is the runtime's deployment and the BFF's
 * "release": one attempt to put one service into one environment. The tool keeps
 * the requested deployment vocabulary while calling the real `/releases` reads.
 */
export const deploymentsListTool: ToolDefinition = {
    name: 'deployments.list',
    title: 'List deployments',
    description:
        'List deployments (the BFF calls them releases), filtered by service, project, environment or status. Cursor or offset pagination.',
    inputSchema: {
        type: 'object',
        properties: {
            serviceId: {
                type: 'string',
                description: 'Only deployments of this service.',
                minLength: 1,
                maxLength: 128,
            },
            projectId: {
                type: 'string',
                description:
                    'Only deployments across this project. Defaults to DEPLOYER_PROJECT_ID when set and no serviceId is given.',
                minLength: 1,
                maxLength: 128,
            },
            environment: {
                type: 'string',
                description: 'Environment id, slug or name.',
                minLength: 1,
                maxLength: 128,
            },
            status: {
                type: 'string',
                description: 'Only deployments in this state.',
                enum: RELEASE_STATUSES,
            },
            cursor: {
                type: 'string',
                description:
                    'Opaque cursor from a previous response page. The BFF paginates by offset; the cursor encodes it.',
                minLength: 1,
                maxLength: 32,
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
                description: 'Rows to skip. Do not combine with cursor.',
                minimum: 0,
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
        const cursor = optionalId(args, 'cursor')
        if (cursor !== undefined && 'offset' in args) {
            throw new ToolInputError('Use either cursor or offset, not both.')
        }
        const limit = optionalInteger(args, 'limit', 20)
        const offset =
            cursor === undefined
                ? optionalInteger(args, 'offset', 0)
                : offsetFromCursor(cursor)

        const serviceId = optionalId(args, 'serviceId')
        const projectId =
            optionalId(args, 'projectId') ??
            (serviceId === undefined ? config.projectId : undefined)
        const environment = optionalString(args, 'environment')
        const status = optionalString(args, 'status')

        const query: Record<string, QueryValue> = { limit, offset }
        if (serviceId !== undefined) query.serviceId = serviceId
        if (projectId !== undefined) query.projectId = projectId
        if (environment !== undefined) query.environment = environment
        if (status !== undefined) query.status = status

        const page = requireRecord(
            await bff.getJson('/releases', query),
            'release list'
        )
        const deployments = requireArray(page.items, 'release list')
        const total = numberOr(page.total, deployments.length)
        return {
            deployments,
            total,
            limit,
            offset,
            nextCursor: pageCursor(offset, deployments.length, total),
            service: page.service ?? null,
            notChecked: optionalArray(page.notChecked),
            generatedAt: stringOrNull(page.generatedAt),
        }
    },
}

export const deploymentsGetTool: ToolDefinition = {
    name: 'deployments.get',
    title: 'Get a deployment',
    description:
        'Read one deployment (release) by id: status, phases, approval, rollback history and verification.',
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
    async handler(args, { bff }) {
        const id = optionalId(args, 'id')
        if (id === undefined) throw new ToolInputError('id is required.')
        return requireRecord(
            await bff.getJson(`/releases/run/${encodeSegment(id)}`),
            'release detail'
        )
    },
}

export const deploymentsLogsTool: ToolDefinition = {
    name: 'deployments.logs',
    title: 'Read deployment logs',
    description:
        'Read the bounded tail of one deployment (release) log. Credential-shaped values are redacted, line length is capped, and the BFF limits the window to 500 lines.',
    inputSchema: {
        type: 'object',
        properties: {
            id: {
                type: 'string',
                description: 'Deployment/release id.',
                minLength: 1,
                maxLength: 128,
            },
            limit: {
                type: 'integer',
                description: 'Number of trailing lines (1-500).',
                minimum: 1,
                maximum: 500,
                default: 200,
            },
            level: {
                type: 'string',
                description: 'Only lines at this level.',
                enum: LOG_LEVELS,
            },
            phase: {
                type: 'string',
                description: 'Only lines from this release phase.',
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
    async handler(args, { bff }) {
        const id = optionalId(args, 'id')
        if (id === undefined) throw new ToolInputError('id is required.')
        const limit = optionalInteger(args, 'limit', 200)
        const level = optionalString(args, 'level')
        const phase = optionalString(args, 'phase')

        const page = requireRecord(
            await bff.getJson(`/releases/run/${encodeSegment(id)}/logs`, {
                limit,
                ...(level === undefined ? {} : { level }),
                ...(phase === undefined ? {} : { phase }),
            }),
            'release log'
        )
        const rawLines = requireArray(page.lines, 'release log')

        let redacted = false
        let truncated = false
        const lines = rawLines.map((line) => {
            const record = requireRecord(line, 'release log line')
            const original = typeof record.text === 'string' ? record.text : ''
            const safe = redactSecrets(original)
            if (safe !== original) redacted = true
            const bounded =
                safe.length <= MAX_LINE_LENGTH
                    ? safe
                    : `${safe.slice(0, MAX_LINE_LENGTH)}…`
            if (bounded !== safe) truncated = true
            return {
                id: stringOrNull(record.id) ?? '',
                at: stringOrNull(record.at) ?? '',
                level: stringOrNull(record.level) ?? 'info',
                phase: stringOrNull(record.phase),
                step: stringOrNull(record.step),
                text: bounded,
            }
        })

        const phases = optionalArray(page.phases).filter(
            (value): value is string => typeof value === 'string'
        )
        return {
            lines,
            total: numberOr(page.total, lines.length),
            hasOlder: page.hasOlder === true,
            phases,
            generatedAt: stringOrNull(page.generatedAt),
            redacted,
            truncated,
        }
    },
}
