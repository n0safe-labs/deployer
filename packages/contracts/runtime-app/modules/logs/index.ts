import z from 'zod/v4'

import { oc } from '@orpc/contract'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const runtimeLogStreamSchema = z.enum(['stdout', 'stderr'])
export const runtimeLogLevelSchema = z.enum(['info', 'warn', 'error'])

/**
 * One line of a live container tail.
 *
 * `at` is the engine's RFC 3339 stamp (or the read time when the engine did
 * not stamp the line), kept as a string so the instant crosses the socket
 * exactly as the engine reported it.
 */
export const runtimeLogLineSchema = z.object({
    id: z.string(),
    containerId: z.string(),
    containerName: z.string(),
    at: z.iso.datetime(),
    stream: runtimeLogStreamSchema,
    level: runtimeLogLevelSchema,
    text: z.string(),
})

export const runtimeLogsPageSchema = z.object({
    lines: z.array(runtimeLogLineSchema),
    truncated: z.boolean(),
})

export type RuntimeLogLine = z.infer<typeof runtimeLogLineSchema>
export type RuntimeLogsPage = z.infer<typeof runtimeLogsPageSchema>

export const runtimeLogsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(5_000).default(300),
    since: z.coerce.date().optional(),
})

export type RuntimeLogsQuery = z.infer<typeof runtimeLogsQuerySchema>

/**
 * The live tail served on the runtime socket.
 *
 * Deliberately separate from the runtime service's persisted
 * `observability.logs`: that contract reads a store (occurredAt/message rows
 * keyed by service), while this one reads the Docker engine for the caller's
 * own deployment on this node — no store, no deployment parameter. Reusing
 * one shape for both would force a store schema onto a live read.
 */
export const runtimeLogQueryContract = standard
    .zod(runtimeLogsPageSchema, 'runtimeLogs')
    .list()
    .path('/v1/logs')
    .input((b) => b.query(runtimeLogsQuerySchema))
    .output(runtimeLogsPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// The logs module as one router. Consumers compose this with the other
// modules themselves; the package deliberately has no combined root router.
export const runtimeLogsContract = oc.router({
    query: runtimeLogQueryContract,
})

export type RuntimeLogsContract = typeof runtimeLogsContract
