import { eventIterator } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Which stream the line came from. A merged tail is unusable without it: an
 * `error` on stdout and one on stderr are different sources, not different
 * severities.
 */
export const runtimeLogStreamSchema = z.enum(['stdout', 'stderr'])

/**
 * The severity the runtime inferred for a line.
 *
 * Closed to the levels the BFF already renders, so a line from the runtime and a
 * line from the BFF are styled by the same screen.
 */
export const runtimeLogLevelSchema = z.enum(['info', 'warn', 'error'])

/**
 * One line attributed to the container that wrote it.
 *
 * The field set mirrors the BFF's log line vocabulary: the console merges both
 * sources into one view, so a line from either must be renderable as-is.
 */
export const runtimeLogLineSchema = z.object({
    /** `${containerId}:${runtime log id}` — unique across the deployment's containers. */
    id: z.string(),
    containerId: z.string(),
    containerName: z.string(),
    /** ISO 8601 timestamp, as Docker reports it. A string keeps the page plain JSON. */
    at: z.string(),
    stream: runtimeLogStreamSchema,
    level: runtimeLogLevelSchema,
    text: z.string(),
})

/**
 * The read takes no container or deployment parameter on purpose: the deployment
 * IS the caller's principal, read from the workload token, so a token can never
 * ask for another deployment's lines.
 *
 * `since` only narrows the window Docker still holds; `limit` caps the merged
 * tail, so one page is bounded no matter how many replicas wrote.
 */
export const runtimeLogsQuerySchema = z.object({
    /** Start of the Docker log window; absent means whatever Docker retains. */
    since: z.coerce.date().optional(),
    /** Merged tail size across containers. */
    limit: z.coerce.number().int().min(1).max(2_000).default(300),
})

/**
 * One merged tail, newest last, plus whether older lines were dropped to fit.
 *
 * The lines are wrapped in an object rather than returned as a bare array so the
 * page can grow a field without breaking a consumer that already destructures it.
 */
export const runtimeLogsPageSchema = z.object({
    lines: z.array(runtimeLogLineSchema),
    truncated: z.boolean(),
})
export type RuntimeLogsPage = z.output<typeof runtimeLogsPageSchema>

// The workload token identifies the deployment, so the path carries no id: a
// read cannot be pointed at another deployment by editing the request.
export const runtimeLogsQueryContract = standard
    .zod(runtimeLogsPageSchema, 'runtimeLogsPage')
    .list()
    .path('/v1/logs')
    .input((b) => b.query(runtimeLogsQuerySchema))
    .output(runtimeLogsPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The stream takes no deployment or container parameter for the same reason the
 * read does not: the workload token's deployment IS the principal.
 *
 * `tail` is bounded so a first read cannot dump an unbounded backlog before the
 * follow starts; `0` reads nothing, like `docker logs --tail 0 -f`.
 */
export const runtimeLogsStreamQuerySchema = z.object({
    /** Start of the Docker log window; absent means whatever Docker retains. */
    since: z.coerce.date().optional(),
    /** Bounded replay before following. */
    tail: z.coerce.number().int().min(0).max(2_000).default(200),
})
export type RuntimeLogsStreamQuery = z.output<
    typeof runtimeLogsStreamQuerySchema
>

// GET: following is still a read, so the knobs travel in the query and the
// response is an iterator. `list()` is the builder's GET entry point and carries
// no request body, which `create()` would have left behind as the stream input.
// The iterator, not a pushed observable, lets a slow reader backpressure the
// engine instead of buffering lines on the node.
export const runtimeLogsStreamContract = standard
    .zod(runtimeLogsStreamQuerySchema, 'runtimeLogStream')
    .list()
    .path('/v1/logs/stream')
    .summary("Follow this deployment's log stream")
    .description(
        'Server-sent lines from every container of the caller deployment on this node'
    )
    .input((b) => b.query(runtimeLogsStreamQuerySchema))
    .output(eventIterator(runtimeLogLineSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
