import { eventIterator, oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Container logs, from the node that owns the container.
 *
 * The call is a node-mesh procedure: a service asks ITS agent, which serves the node it runs on or forwards the same call
 * to the agent named by `node`. The agent that answers selects the container from its own Docker engine and streams its
 * output, so a platform service replicated across nodes can be read from every node without the caller mounting any
 * other node's engine.
 */
export const nodeLogSelectorSchema = z
    .object({
        /** Engine service name (a Swarm service or a compose service): the agent picks the container itself. */
        service: z.string().min(1).max(256).optional(),
        /** Exact container id or name. Takes precedence over `service`, and is what a Swarm task names. */
        container: z.string().min(1).max(256).optional(),
    })
    .refine(
        (selector) =>
            selector.service !== undefined || selector.container !== undefined,
        'name a service or a container'
    )

export type NodeLogSelector = z.output<typeof nodeLogSelectorSchema>

export const nodeLogInputSchema = nodeLogSelectorSchema.extend({
    /**
     * The agent node id to read from. Omitted (or this node's own id) means this node; anything else is forwarded by the
     * local agent to that node's agent, which never leaves its own node.
     */
    node: z.string().min(1).max(256).optional(),
    /** Bounded replay window. `0` reads nothing before following, like `docker logs --tail 0 -f`. */
    tail: z.number().int().min(0).max(5000).default(200),
    /** Keep the stream open after the replay window. */
    follow: z.boolean().default(false),
    /** Docker's `since`: a duration (`15m`, `1h`) or an ISO timestamp. */
    since: z.string().min(1).max(64).optional(),
})

export type NodeLogInput = z.output<typeof nodeLogInputSchema>

export const nodeLogEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('line'),
        /** The container the line came from. A service selector may resolve to more than one over its lifetime. */
        container: z.string().min(1),
        stream: z.enum(['stdout', 'stderr']),
        line: z.string(),
    }),
    z.object({
        type: z.literal('ended'),
        /** Why the stream ended early (no container, the engine refused); absent on a normal end. */
        reason: z.string().optional(),
    }),
])

export type NodeLogEvent = z.output<typeof nodeLogEventSchema>

const nodeLogOps = standard.zod(nodeLogInputSchema, 'nodeLog')

export const nodeLogStreamContract = nodeLogOps
    .create()
    .path('/stream')
    .input((b) => b.body(nodeLogInputSchema))
    // An iterator, not an observable: a log stream is pulled by its reader, so a slow reader applies backpressure to the
    // engine instead of filling an agent-side buffer.
    .output(eventIterator(nodeLogEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Container logs, read from the node that owns them. */
export const meshLogsContract = oc
    .meta(openapi({ tags: ['Mesh logs'], prefix: '/mesh/logs' }))
    .router({
        stream: nodeLogStreamContract,
    })

export type MeshLogsContract = typeof meshLogsContract
