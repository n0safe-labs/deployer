import type { FleetNode } from '@deployer/bff-contracts'

/**
 * The node this console talks to.
 *
 * Settings and the node-local runtime reads answer for the node that served the call, so the
 * console can name it but never switch it: there is no selector here, only a fact read from the
 * fleet's `this-node` marker, with the settings file's node id as a fallback.
 */
export interface ConsoleNode {
    id: string
    name: string
    presence: FleetNode['presence']
}

export type ConsoleNodeResolution =
    { kind: 'known'; node: ConsoleNode } | { kind: 'unknown' }

/**
 * The node the console runs on, or an honest unknown.
 *
 * The fleet marks the node that served the call with `presence: 'this-node'`; that marker wins
 * over the configured id because it is the live answer. The settings file's `nodeId` may be a
 * registry id or the engine's id, so both are tried. Revoked nodes are records, not candidates.
 */
export function resolveConsoleNode(
    nodes: readonly FleetNode[],
    configNodeId: string | null | undefined
): ConsoleNodeResolution {
    const live = nodes.filter((node) => !node.revoked)
    const marked = live.find((node) => node.presence === 'this-node')
    const fromConfig =
        configNodeId === null ||
        configNodeId === undefined ||
        configNodeId === ''
            ? undefined
            : live.find(
                  (node) =>
                      node.id === configNodeId ||
                      node.swarmNodeId === configNodeId
              )
    const found = marked ?? fromConfig
    if (found === undefined) return { kind: 'unknown' }
    return {
        kind: 'known',
        node: {
            id: found.id,
            name: found.name,
            presence: found.presence,
        },
    }
}

/** A sentence fragment for a title or a page header. */
export function consoleNodePhrase(resolution: ConsoleNodeResolution): string {
    return resolution.kind === 'known'
        ? `This console runs on ${resolution.node.name}`
        : 'This console'
}

/** The same fact as a prepositional phrase: "on yard-a", "on this console node". */
export function onConsoleNode(resolution: ConsoleNodeResolution): string {
    return resolution.kind === 'known'
        ? `on ${resolution.node.name}`
        : 'on this console node'
}

/** Said when a node-scoped write is attempted before the console node is known. */
export const CONSOLE_NODE_UNKNOWN_MESSAGE =
    'The console node is not known yet. Wait for the fleet to load, then try again.'

/**
 * The id a node-scoped write must name. A write must never guess: the BFF rejects a mismatched
 * or unknown node with a typed 409, so an unresolved console node fails here, in words.
 */
export function requireConsoleNodeId(
    resolution: ConsoleNodeResolution
): string {
    if (resolution.kind === 'unknown') {
        throw new Error(CONSOLE_NODE_UNKNOWN_MESSAGE)
    }
    return resolution.node.id
}
