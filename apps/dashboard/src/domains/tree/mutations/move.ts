import { KEYS } from '../core/catalog'
import {
    ancestorChain,
    canNestUnder,
    depthOf,
    descendantGroups,
    groupById,
    nameProblem,
    serviceById,
    subtreeHeight,
} from '../core/path'
import { resolveSetting, sameValue } from '../settings-previews/settings'
import { MAX_DEPTH, type SettingValue, type TreeState } from '../core/types'

export interface MoveChange {
    nodeId: string
    key: string
    before: SettingValue | null
    after: SettingValue | null
}

export interface MovePreview {
    problem: string | null
    changes: MoveChange[]
}

/** Moves return the state with the node under its new parent. Used by the preview and the reducer. */
export function applyMove(
    state: TreeState,
    nodeId: string,
    newParentId: string
): TreeState {
    if (serviceById(state, nodeId) !== undefined) {
        return {
            ...state,
            services: state.services.map((entry) =>
                entry.id === nodeId ? { ...entry, groupId: newParentId } : entry
            ),
        }
    }
    return {
        ...state,
        groups: state.groups.map((entry) =>
            entry.id === nodeId ? { ...entry, parentId: newParentId } : entry
        ),
    }
}

export function moveProblem(
    state: TreeState,
    nodeId: string,
    newParentId: string
): string | null {
    const target = groupById(state, newParentId)
    if (target === undefined) return 'Choose a group to move it to.'
    if (target.reserved) return 'Nothing can be moved into a reserved group.'
    const group = groupById(state, nodeId)
    const service = serviceById(state, nodeId)
    if (group === undefined && service === undefined) return 'Unknown node.'
    if (group === undefined) {
        if (service === undefined) return 'Unknown node.'
        if (service.groupId === newParentId) return 'It is already there.'
        if (!canNestUnder(state, newParentId, 0)) return 'Too deep.'
        return nameProblem(state, newParentId, service.slug, service.id)
    }
    if (group.parentId === null || group.reserved)
        return 'This group cannot be moved.'
    if (
        group.id === newParentId ||
        descendantGroups(state, group.id).some(
            (entry) => entry.id === newParentId
        )
    )
        return 'A group cannot move into itself or below itself.'
    if (
        depthOf(state, newParentId) + 1 + subtreeHeight(state, group.id) >
        MAX_DEPTH
    )
        return `The tree can be ${String(MAX_DEPTH)} levels deep at most.`
    if (group.parentId === newParentId) return 'It is already there.'
    return nameProblem(state, newParentId, group.slug, group.id)
}

/** What each affected node's effective settings would become, so the move can be reviewed first. */
export function previewMove(
    state: TreeState,
    nodeId: string,
    newParentId: string
): MovePreview {
    const problem = moveProblem(state, nodeId, newParentId)
    if (problem !== null) return { problem, changes: [] }
    const after = applyMove(state, nodeId, newParentId)
    const affected =
        serviceById(state, nodeId) !== undefined
            ? [nodeId]
            : [
                  nodeId,
                  ...descendantGroups(state, nodeId).map((entry) => entry.id),
                  ...state.services
                      .filter((entry) =>
                          [
                              nodeId,
                              ...descendantGroups(state, nodeId).map(
                                  (g) => g.id
                              ),
                          ].includes(entry.groupId)
                      )
                      .map((entry) => entry.id),
              ]
    const changes: MoveChange[] = []
    for (const id of affected) {
        for (const def of KEYS) {
            const was = resolveSetting(state, id, def.key)?.value ?? null
            const now = resolveSetting(after, id, def.key)?.value ?? null
            if (was === null && now === null) continue
            if (was !== null && now !== null && sameValue(was, now)) continue
            changes.push({ nodeId: id, key: def.key, before: was, after: now })
        }
    }
    return { problem: null, changes }
}

export function pathAfterMove(
    state: TreeState,
    nodeId: string,
    newParentId: string
): string {
    const slug =
        groupById(state, nodeId)?.slug ?? serviceById(state, nodeId)?.slug ?? ''
    const parent = ancestorChain(state, newParentId)
        .map((entry) => entry.slug)
        .join('/')
    return `${parent}/${slug}`
}
