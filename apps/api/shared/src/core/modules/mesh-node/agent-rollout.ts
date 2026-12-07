/**
 * The rules of a rolling agent upgrade (NET-047), as pure functions.
 *
 * Every node's API runs the same reconcile against the same facts — `agent.image` in the replicated rosters, and each
 * member's labels — so the plan needs no coordinator and cannot disagree with itself: members are ordered by platform
 * node id, only the first one still on another build is touched, and a member that recorded a failed upgrade to the
 * desired image halts the rollout where it stands. The executor (a node's own API) may only act when the plan names
 * ITSELF, which is what makes the upgrade one member at a time.
 */

import { z } from 'zod'

import {
    AGENT_UPGRADE_FAILED_LABEL,
    agentVersionOf,
    isAgentDraining,
    NODE_ID_LABEL,
    type NodeDoorAgent,
    type NodeDoorStatus,
    type NodeDoorView,
} from '@deployer/mesh-client'

/** The replicated setting an operator writes to change the agent build the whole mesh should run. */
export const AGENT_IMAGE_SETTING = 'agent.image'

/** The stored setting is one image reference; a blank value is not a build and reads as unset. */
export const agentImageSettingSchema = z.string().trim().min(1)

/** What one member says about its agent: its platform id, the build it runs, and how far it is through a replacement. */
export type AgentMember = {
    /** The platform node id (`cluster_nodes.node_id`), from the member's `deployer.node-id` label. */
    readonly nodeId: string
    /** The agent's own mesh id. */
    readonly agentId: string
    /** The build its agent reports; empty when it predates version reporting. */
    readonly version: string
    /** Whether it is draining for a replacement right now. */
    readonly draining: boolean
    /** The image whose upgrade failed on it; empty when none did. */
    readonly failedImage: string
}

/**
 * The members of a roster view that the platform can identify.
 *
 * A member with no `deployer.node-id` label has not been seen by any API yet; it cannot be ordered or verified, so it is
 * left out rather than guessed at. An older agent that reports no version counts as stale, which is what makes the first
 * rollout upgrade it too.
 */
export function agentMembersOf(view: NodeDoorView): readonly AgentMember[] {
    return [view.self, ...view.agents].flatMap((agent) => {
        const nodeId = agent.labels[NODE_ID_LABEL]
        if (nodeId === undefined || nodeId === '') return []
        return [agentMemberOf(nodeId, agent)]
    })
}

function agentMemberOf(nodeId: string, agent: NodeDoorAgent): AgentMember {
    return {
        nodeId,
        agentId: agent.nodeId,
        version: agentVersionOf(agent.labels),
        draining: isAgentDraining(agent.labels),
        failedImage: agent.labels[AGENT_UPGRADE_FAILED_LABEL] ?? '',
    }
}

export type AgentRolloutDecision =
    /** Nothing to do: no image is declared, or every member already reports it. */
    | { readonly kind: 'idle'; readonly reason: string }
    /** A member recorded a failed upgrade to this image: nothing else is touched until the operator picks another one. */
    | {
          readonly kind: 'halted'
          readonly nodeId: string
          readonly image: string
      }
    /** This node is the next member to replace. */
    | { readonly kind: 'upgrade-self'; readonly image: string }
    /** The next member is another node: wait for it to report the new build before considering this one. */
    | {
          readonly kind: 'waiting'
          readonly nodeId: string
          readonly image: string
      }

/** The order the members are replaced in: by platform node id, so every node computes the same sequence. */
export function agentUpgradeOrder(
    members: readonly AgentMember[]
): readonly AgentMember[] {
    return [...members].sort((left, right) =>
        left.nodeId.localeCompare(right.nodeId)
    )
}

/**
 * What this node should do now, given the desired image and the facts every member publishes.
 *
 * `selfNodeId` is the platform id of the node asking. Only that node executes the `upgrade-self` step, so two nodes
 * cannot replace their agents at the same time: the second sees `waiting` until the first reports the new version.
 */
export function planAgentRollout(input: {
    readonly desiredImage: string
    readonly members: readonly AgentMember[]
    readonly selfNodeId: string
}): AgentRolloutDecision {
    const desired = input.desiredImage.trim()
    if (desired === '')
        return { kind: 'idle', reason: 'no agent image declared' }

    const ordered = agentUpgradeOrder(input.members)
    const failed = ordered.find((member) => member.failedImage === desired)
    if (failed !== undefined)
        return { kind: 'halted', nodeId: failed.nodeId, image: desired }

    const next = ordered.find((member) => member.version !== desired)
    if (next === undefined)
        return {
            kind: 'idle',
            reason: `every member runs ${desired}`,
        }
    return next.nodeId === input.selfNodeId
        ? { kind: 'upgrade-self', image: desired }
        : { kind: 'waiting', nodeId: next.nodeId, image: desired }
}

/** Whether a replaced agent has become ready: the door answers, the interface is up, and the build it names is ours. */
export function agentUpgradeVerdict(input: {
    readonly status: NodeDoorStatus | null
    readonly desiredImage: string
}):
    | { readonly ready: true }
    | { readonly ready: false; readonly reason: string } {
    const { status, desiredImage } = input
    if (status === null)
        return { ready: false, reason: 'the node door did not answer' }
    if (!status.interfaceUp)
        return { ready: false, reason: 'the mesh interface is down' }
    // An agent that predates version reporting says nothing; the interface answering is all it can prove.
    const version = status.version ?? ''
    if (version !== '' && version !== desiredImage)
        return {
            ready: false,
            reason: `the agent reports ${version}, not ${desiredImage}`,
        }
    return { ready: true }
}

/** Whether the agent has nothing in flight: the drain phase waits for this before it lets go of the process. */
export function agentDrained(status: NodeDoorStatus | null): boolean {
    return status !== null && status.load.openStreams === 0
}
