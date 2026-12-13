import { nodeAgentLink } from '../service-link/service-link'

import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * Container logs through the node's own agent.
 *
 * A service holds one link: the unix socket to the agent of the node it runs on. This door adds the one procedure that
 * reads container output across nodes: the call names `node` (an agent node id), and the local agent serves its own
 * Docker engine or forwards to that node's agent. The caller never mounts another node's engine and never holds the
 * mesh credential.
 */

/** One streamed log event, as the agent's `logs.stream` procedure declares it. */
export type NodeLogEvent =
    | {
          readonly type: 'line'
          readonly container: string
          readonly stream: 'stdout' | 'stderr'
          readonly line: string
      }
    | { readonly type: 'ended'; readonly reason?: string }

/** A member of the agent roster, reduced to what a log caller needs: its agent id and the facts it publishes. */
export type NodeLogAgent = {
    readonly nodeId: string
    readonly labels?: Readonly<Record<string, string>>
}

/** What the calling node's agent knows about the mesh: itself and every peer it has learned. */
export type NodeLogRoster = {
    readonly self: NodeLogAgent
    readonly agents: readonly NodeLogAgent[]
}

/** One container-log request. `node` is an AGENT node id (a roster id), not a Swarm engine id. */
export type NodeLogRequest = {
    readonly node: string
    readonly service?: string
    readonly container?: string
    readonly tail?: number
    readonly follow?: boolean
    readonly since?: string
}

export type NodeLogDoor = {
    /** The mesh as this node's agent sees it; rejects when the agent does not answer. */
    readonly roster: () => Promise<NodeLogRoster>
    /** Open one node's stream. The iterator is the caller's to close; it releases the link and the engine stream. */
    readonly stream: (
        input: NodeLogRequest
    ) => Promise<AsyncIterable<NodeLogEvent>>
}

const CALL = { context: {} } as const
const ROSTER_PATH = ['roster', 'view']
const STREAM_PATH = ['logs', 'stream']

/** The door over an already-open link to this node's agent: a spec injects a link, production opens the socket. */
export function nodeLogDoor(link: ClientLink<ClientContext>): NodeLogDoor {
    return {
        roster: async () =>
            (await link.call(ROSTER_PATH, {}, CALL)) as NodeLogRoster,
        stream: async (input) =>
            (await link.call(
                STREAM_PATH,
                input,
                CALL
            )) as AsyncIterable<NodeLogEvent>,
    }
}

/**
 * The door to this node's agent, or `undefined` when the node has none (a dev run, a node that was not given the
 * agent's socket). Without an agent the caller keeps its local-container path.
 */
export function nodeLogDoorFromEnv(
    env: Readonly<Record<string, string | undefined>> = process.env
): NodeLogDoor | undefined {
    const link = nodeAgentLink(env)
    return link === undefined ? undefined : nodeLogDoor(link)
}
