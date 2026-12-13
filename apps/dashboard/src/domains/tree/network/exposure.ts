import { chainOfNode, groupById, serviceById } from '../core/path'
import { resolveSetting } from '../settings-previews/settings'

import type { Exposure, GroupNode, TreeState } from '../core/types'

/**
 * Exposure is how far a port reaches, measured up the tree. A caller reaches the port when the
 * caller sits inside the distance the port declares.
 */

export const EXPOSURE_ORDER = [
    'process',
    'service',
    'group',
    'ancestor',
    'public',
] as const

export function exposureLabel(state: TreeState, exposure: Exposure): string {
    switch (exposure.kind) {
        case 'process':
            return 'Its own process only'
        case 'service':
            return 'Its service'
        case 'group':
            return 'Its group'
        case 'ancestor':
            return `Everything in ${groupById(state, exposure.groupId)?.name ?? 'an ancestor group'}`
        case 'public':
            return 'Public'
    }
}

/** Whether a service in `consumerId` may reach a port of `providerId` with this exposure. */
export function canReach(
    state: TreeState,
    providerId: string,
    consumerId: string,
    exposure: Exposure
): boolean {
    if (exposure.kind === 'public') return true
    if (providerId === consumerId) return true
    if (exposure.kind === 'process' || exposure.kind === 'service') return false
    const provider = serviceById(state, providerId)
    const consumer = serviceById(state, consumerId)
    if (provider === undefined || consumer === undefined) return false
    if (exposure.kind === 'group') return provider.groupId === consumer.groupId
    const consumerChain = chainOfNode(state, consumerId).map(
        (entry) => entry.id
    )
    const providerChain = chainOfNode(state, providerId).map(
        (entry) => entry.id
    )
    return (
        providerChain.includes(exposure.groupId) &&
        consumerChain.includes(exposure.groupId)
    )
}

/** The nearest group at or above a node that is flagged as a network boundary. */
export function boundaryOf(state: TreeState, nodeId: string): GroupNode | null {
    const resolved = resolveSetting(state, nodeId, 'network.boundary')
    if (resolved?.value !== true) return null
    // The boundary is the group that set it, not every group below that inherits it.
    return groupById(state, resolved.fromNodeId) ?? null
}

export interface Verdict {
    allowed: boolean
    reason: string
}

/** Whether a call between two services in different groups crosses a boundary, and what the stance says. */
export function callVerdict(
    state: TreeState,
    providerId: string,
    consumerId: string,
    exposure: Exposure
): Verdict {
    if (!canReach(state, providerId, consumerId, exposure))
        return { allowed: false, reason: 'The port does not reach that far.' }
    if (exposure.kind === 'public')
        return { allowed: true, reason: 'The port is public.' }
    const a = boundaryOf(state, providerId)
    const b = boundaryOf(state, consumerId)
    if (a?.id === b?.id)
        return { allowed: true, reason: 'Both sit inside the same boundary.' }
    const stance =
        a === null ? null : resolveSetting(state, a.id, 'network.stance')?.value
    return stance === 'deny-all'
        ? {
              allowed: false,
              reason: `${a?.name ?? 'The boundary'} denies traffic that crosses it by default.`,
          }
        : { allowed: true, reason: 'The boundary lets traffic in by default.' }
}
