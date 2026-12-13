import { pathOfGroup, rootGroup } from '../../../tree/core/path'
import { hasValue } from '../../../tree/settings-previews/settings'

import { DNS_PROVIDER_KEY } from './provider-usage'

import type { TreeState } from '../../../tree/core/types'

/**
 * Whether an account is the company default DNS provider: the value of `domains.dnsProvider` on the
 * ROOT group, which every group below inherits unless it chooses its own. Pure.
 */

export interface CompanyDefault {
    /** The root group, or null while the tree is not read. */
    rootId: string | null
    /** The account id set on the root group, or null when none is. */
    currentId: string | null
    /** The root's value is enforced, so no group below can choose another account. */
    enforced: boolean
    /** This account is the one set on the root. */
    isDefault: boolean
    /** Groups below that choose another account themselves, sorted by path. */
    overrides: { groupId: string; path: string; providerId: string }[]
}

export function companyDefault(
    state: TreeState,
    providerId: string
): CompanyDefault {
    const root = rootGroup(state)
    if (root === undefined)
        return {
            rootId: null,
            currentId: null,
            enforced: false,
            isDefault: false,
            overrides: [],
        }
    const own = state.settings.find(
        (entry) =>
            entry.nodeId === root.id &&
            entry.key === DNS_PROVIDER_KEY &&
            entry.envKind === null &&
            hasValue(entry)
    )
    const currentId = typeof own?.value === 'string' ? own.value : null

    const overrides: CompanyDefault['overrides'] = []
    for (const entry of state.settings) {
        if (
            entry.key !== DNS_PROVIDER_KEY ||
            entry.envKind !== null ||
            !hasValue(entry) ||
            entry.nodeId === root.id
        )
            continue
        if (typeof entry.value !== 'string' || entry.value === providerId)
            continue
        const group = state.groups.find(
            (candidate) => candidate.id === entry.nodeId
        )
        if (group === undefined || group.reserved) continue
        const path = pathOfGroup(state, group.id)
        if (path === '') continue
        overrides.push({ groupId: group.id, path, providerId: entry.value })
    }
    overrides.sort((a, b) => a.path.localeCompare(b.path))

    return {
        rootId: root.id,
        currentId,
        enforced: own?.enforced === true,
        isDefault: currentId === providerId && providerId !== '',
        overrides,
    }
}
