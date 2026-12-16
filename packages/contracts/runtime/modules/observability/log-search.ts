import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** Local copies keep this file free of a circular import with `./index`. */
const logSearchLevelSchema = z.enum(['info', 'warn', 'error'])
const logSearchStreamSchema = z.enum(['stdout', 'stderr'])

const logSearchLineSchema = z.object({
    id: z.uuid(),
    containerId: z.string(),
    containerName: z.string(),
    nodeId: z.string().nullable(),
    serviceId: z.uuid().nullable(),
    deploymentId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    environment: z.string().nullable(),
    occurredAt: z.string(),
    stream: logSearchStreamSchema,
    level: logSearchLevelSchema,
    message: z.string(),
})

/**
 * Log-search scaled read (G09).
 *
 * Uses the generated `message_tsv` column + GIN/trigram indexes added by
 * migration 0312. Every user input is bound as a parameter; malformed query
 * syntax is a typed validation refusal, never silently reinterpreted.
 */
export const logSearchQuerySchema = z.object({
    organizationId: z.string().trim().min(1).max(200),
    serviceId: z.uuid().optional(),
    projectId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    levels: z.array(logSearchLevelSchema).min(1).max(3).optional(),
    streams: z.array(logSearchStreamSchema).min(1).max(2).optional(),
    search: z.string().min(1).max(512),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
    before: z.coerce.date().optional(),
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(1_000).default(300),
})
export type LogSearchQuery = z.output<typeof logSearchQuerySchema>

export const logSearchPageSchema = z.object({
    lines: z.array(logSearchLineSchema),
    nextCursor: z.string().nullable(),
    nextCursorId: z.uuid().nullable(),
    truncated: z.boolean(),
    retentionFrom: z.string(),
    generatedAt: z.string(),
})
export type LogSearchPage = z.output<typeof logSearchPageSchema>

const searchOps = standard.zod(logSearchPageSchema, 'logSearchPage')

export const logSearchContract = searchOps
    .list()
    .path('/observability/log-search')
    .summary('Search persisted logs with FTS and trigram fallback')
    .input((b) => b.query(logSearchQuerySchema))
    .output(logSearchPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const logSearchRouter = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({ search: logSearchContract })

export type LogSearchContract = typeof logSearchRouter
