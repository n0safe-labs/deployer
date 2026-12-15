import z from 'zod/v4'

import { eventIterator, oc } from '@orpc/contract'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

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

export const runtimeLogStreamQuerySchema = z.object({
    level: runtimeLogLevelSchema.optional(),
    stream: runtimeLogStreamSchema.optional(),
    after: z.string().min(1).max(256).optional(),
    tail: z.coerce.number().int().min(0).max(5000).default(200),
    follow: z.coerce.boolean().default(true),
})

export type RuntimeLogStreamQuery = z.infer<typeof runtimeLogStreamQuerySchema>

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
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** The SSE follow stream; `after` resumes after an opaque line cursor. */
export const runtimeLogStreamContract = standard
    .zod(runtimeLogLineSchema, 'runtimeLogStream')
    .list()
    .path('/v1/logs/stream')
    .input((b) => b.query(runtimeLogStreamQuerySchema))
    .output(eventIterator(runtimeLogLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

// The logs module as one router. Consumers compose this with the other
// modules themselves; the package deliberately has no combined root router.
export const runtimeLogsContract = oc.router({
    query: runtimeLogQueryContract,
    stream: runtimeLogStreamContract,
})

export type RuntimeLogsContract = typeof runtimeLogsContract
