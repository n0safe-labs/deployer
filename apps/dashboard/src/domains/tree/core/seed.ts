import { ensureProduction } from '../environments/environments-defaults'
import { rootGroup } from './path'
import { EMPTY_TREE, ROOT_ID, type TreeState } from './types'

/**
 * A new tree: one company root that declares one environment, `production`. Nothing else is
 * preset; staging, qa and the rest are added by hand and named by the person.
 */
export function seedNewTree(name = 'Company', slug = 'company'): TreeState {
    const root = {
        id: ROOT_ID,
        parentId: null,
        slug,
        name,
        description: '',
        projectId: null,
        reserved: false,
    }
    return ensureProduction({ ...EMPTY_TREE, groups: [root] }, ROOT_ID)
}

/**
 * Give a tree that has a root but declares no environment anywhere its first environment. A tree
 * that already declares environments is returned unchanged: existing staging and development stay
 * as they are, treated as the `other` tier.
 */
export function seedProduction(state: TreeState): TreeState {
    const root = rootGroup(state)
    if (root === undefined || state.environments.length > 0) return state
    return ensureProduction(state, root.id)
}
