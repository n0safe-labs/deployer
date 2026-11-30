'use client'

import { useCallback, useEffect, useMemo } from 'react'

import { useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { createStore, useStore, type Store } from '@/mocks/store'
import { toast } from '@deployer/ui/dashboard'

import { popHistory, pushHistory } from './history'
import { treeId } from './state'
import { EMPTY_TREE, ROOT_ID, type TreeState } from './types'

import type { GroupApplyView, GroupTreeView } from '@deployer/bff-contracts'

/**
 * The tree of groups and services, stored by the project service and read through the BFF.
 *
 * The screens work on one pure `TreeState`; this hook maps it to the API and writes every change
 * back as one tree apply, so the browser and the database cannot disagree halfway through.
 * Nested groups were browser-only until now; the API is the source of truth.
 */

let store: Store<TreeState> | null = null

export function treeStore(): Store<TreeState> {
    if (store === null) store = createStore<TreeState>(() => EMPTY_TREE)
    return store
}

export const COMPANY_NAME = 'Company'

/**
 * The wire carries narrowings (`allows`) apart from setting values, so a group can narrow a key it
 * does not set. In `TreeState` an `allow` lives on a `SettingEntry`; a narrowing with no value beside
 * it is an ALLOW-ONLY entry whose value is `null` (the same convention as `setAllow`, so
 * `hasValue` skips it in resolution; a placeholder like `[]` would be read as a real value).
 * `toApply` writes no setting row for such an entry, only the `allow` row, under the entry's id.
 * Once the person gives it a value (`setSetting` fills the same entry) it is written as a setting too.
 */
const isAllowOnly = (entry: { value: unknown }): boolean => entry.value === null || entry.value === undefined

/**
 * Services that exist only in this browser (a draft saved in a group with no project behind it, which
 * has no row to store). The API knows nothing of them, so `toApply` leaves them out and a read puts
 * them back, as long as the group they sit in still exists.
 */
function localOnly(state: TreeState, view: GroupTreeView): { services: TreeState['services']; serviceEnvironments: TreeState['serviceEnvironments'] } {
    const known = new Set(view.services.map((service) => service.id))
    const groupIds = new Set(view.groups.map((group) => group.id))
    const services = state.services.filter((service) => service.projectId === null && !known.has(service.id) && groupIds.has(service.groupId))
    const serviceEnvironments: TreeState['serviceEnvironments'] = {}
    for (const service of services) {
        const chosen = state.serviceEnvironments[service.id]
        if (chosen !== undefined) serviceEnvironments[service.id] = chosen
    }
    return { services, serviceEnvironments }
}

export function fromView(view: GroupTreeView, previous: TreeState = EMPTY_TREE): TreeState {
    const local = localOnly(previous, view)
    // The API's root has a real uuid; a service with no group yet lands there.
    const rootId = view.groups.find((group) => group.parentId === null)?.id ?? ROOT_ID
    const settings: TreeState['settings'] = view.settings.map((setting) => ({
        id: setting.id,
        nodeId: setting.groupId,
        key: setting.key,
        value: setting.value,
        enforced: setting.enforced,
        // The API accepts any environment name now; this store's vocabulary still lists the four
        // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
        envKind: setting.envKind as TreeState['settings'][number]['envKind'],
    }))
    for (const allow of view.allows) {
        const match = settings.find((entry) => entry.nodeId === allow.groupId && entry.key === allow.key && entry.envKind === allow.envKind)
        if (match !== undefined) {
            match.allow = allow.allow
            continue
        }
        settings.push({ id: allow.id, nodeId: allow.groupId, key: allow.key, value: null as never, enforced: false, envKind: allow.envKind as TreeState['settings'][number]['envKind'], allow: allow.allow })
    }
    return {
        groups: view.groups.map((group) => ({
            id: group.id,
            parentId: group.parentId,
            slug: group.slug,
            name: group.name,
            description: group.description ?? '',
            projectId: group.projectId,
            reserved: group.reserved,
        })),
        services: [
            ...view.services.map((service) => ({
                id: service.id,
                groupId: service.groupId ?? rootId,
                slug: service.slug,
                name: service.name,
                projectId: service.projectId,
                type: service.type,
                providerId: service.providerId,
                port: service.port,
            })),
            ...local.services,
        ],
        settings,
        environments: view.environments.map((environment) => ({
            id: environment.id,
            nodeId: environment.groupId,
            name: environment.name,
            kind: environment.kind,
            order: environment.order,
            enforced: environment.enforced,
        })),
        serviceEnvironments: { ...Object.fromEntries(view.serviceEnvironments.map((entry) => [entry.serviceId, entry.environmentIds])), ...local.serviceEnvironments },
        blueprints: view.blueprints.map((blueprint) => ({
            nodeId: blueprint.groupId,
            stack: blueprint.stack,
            primitive: blueprint.primitive,
            builder: blueprint.builder,
            runnerKind: blueprint.runnerKind,
            tier: blueprint.tier,
            owner: blueprint.owner,
        })),
        ports: view.ports.map((port) => ({ ...port, exposure: port.exposure })),
        bindings: view.bindings.map((binding) => ({ ...binding })),
        policies: view.policies.map((policy) => ({ ...policy })),
    }
}

/** A service with no project behind it exists only in this browser: the API would refuse the whole save for it. */
const isStored = (service: { projectId: string | null }): boolean => service.projectId !== null

function toApply(state: TreeState): GroupApplyView {
    const stored = new Set(state.services.filter(isStored).map((service) => service.id))
    return {
        groups: state.groups.map((group) => ({
            id: group.id,
            parentId: group.parentId,
            name: group.name,
            slug: group.slug,
            description: group.description === '' ? null : group.description,
            projectId: group.projectId,
            reserved: group.reserved,
        })),
        services: state.services.filter(isStored).map((service) => ({ id: service.id, groupId: service.groupId })),
        settings: state.settings
            .filter((setting) => !isAllowOnly(setting))
            .map((setting) => ({
                id: setting.id,
                groupId: setting.nodeId,
                key: setting.key,
                value: setting.value,
                enforced: setting.enforced,
                // The API accepts any environment name now; this store's vocabulary still lists the four
        // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
        envKind: setting.envKind as TreeState['settings'][number]['envKind'],
            })),
        allows: state.settings.flatMap((setting) =>
            setting.allow === undefined || setting.allow === null
                ? []
                : [
                      {
                          // An allow-only entry keeps its own id; otherwise the entry id belongs to the setting row.
                          id: isAllowOnly(setting) ? setting.id : treeId('allow'),
                          groupId: setting.nodeId,
                          key: setting.key,
                          // The API accepts any environment name now; this store's vocabulary still lists the four
        // built-in kinds, so it narrows at the boundary instead of rejecting a custom name.
        envKind: setting.envKind as TreeState['settings'][number]['envKind'],
                          allow: setting.allow,
                      },
                  ]
        ),
        environments: state.environments.map((environment) => ({
            id: environment.id,
            groupId: environment.nodeId,
            name: environment.name,
            kind: environment.kind,
            order: environment.order,
            enforced: environment.enforced,
        })),
        serviceEnvironments: Object.entries(state.serviceEnvironments)
            .filter(([serviceId]) => stored.has(serviceId))
            .map(([serviceId, environmentIds]) => ({ serviceId, environmentIds })),
        blueprints: state.blueprints.map((blueprint) => ({
            groupId: blueprint.nodeId,
            stack: blueprint.stack,
            primitive: blueprint.primitive,
            builder: blueprint.builder,
            runnerKind: blueprint.runnerKind,
            tier: blueprint.tier,
            owner: blueprint.owner,
        })),
        ports: state.ports.map((port) => ({ ...port })),
        bindings: state.bindings.map((binding) => ({ ...binding })),
        policies: state.policies.map((policy) => ({ ...policy })),
    }
}

interface HistoryEntry {
    label: string
    /** The tree as it was BEFORE the change. */
    previous: TreeState
}

let history: Store<HistoryEntry[]> | null = null

function historyStore(): Store<HistoryEntry[]> {
    if (history === null) history = createStore<HistoryEntry[]>(() => [])
    return history
}

const UNDO_TOAST_MS = 8000

export function useTree() {
    const tree = treeStore()
    const state = useStore(tree)
    const undoable = useStore(historyStore())
    const queryClient = useQueryClient()
    const query = useQuery(orpc.groups.tree.queryOptions({ input: {} }))

    useEffect(() => {
        if (query.data !== undefined) tree.set(fromView(query.data, tree.get()))
    }, [query.data, tree])

    /** The one save path: show `next` now, write it, then adopt what the API stored. */
    const save = useCallback(
        (next: TreeState) => {
            tree.set(next)
            void orpcClient.groups
                .save(toApply(next))
                .then((saved) => {
                    // Keep the cache in step, or a screen mounted later would restore the old tree.
                    queryClient.setQueryData(orpc.groups.tree.queryOptions({ input: {} }).queryKey, saved)
                    tree.set(fromView(saved, tree.get()))
                })
                .catch(() => {
                    void queryClient.invalidateQueries({ queryKey: orpc.groups.tree.queryOptions({ input: {} }).queryKey })
                })
        },
        [tree, queryClient]
    )

    const undo = useCallback(() => {
        const popped = popHistory(historyStore().get())
        if (popped.entry === undefined) return
        historyStore().set(popped.stack)
        save(popped.entry.previous)
        toast(`Undone: ${popped.entry.label}`)
    }, [save])

    const apply = useCallback(
        (change: (current: TreeState) => TreeState, label?: string) => {
            const before = tree.get()
            const next = change(before)
            if (next === before) return
            if (label === undefined) {
                save(next)
                return
            }
            const entry: HistoryEntry = { label, previous: before }
            historyStore().set(pushHistory(historyStore().get(), entry))
            save(next)
            toast(label, {
                duration: UNDO_TOAST_MS,
                action: {
                    label: 'Undo',
                    onClick: () => {
                        // Only the newest change can be undone from its toast; older ones keep
                        // their place in the stack (Mod+Z walks back through them in order).
                        const stack = historyStore().get()
                        if (stack[stack.length - 1] === entry) undo()
                        else toast.info('Newer changes come first', { description: 'Undo them first, or press Ctrl+Z.' })
                    },
                },
            })
        },
        [tree, save, undo]
    )

    const ready = useMemo(() => state.groups.length > 0, [state.groups.length])
    return {
        state,
        ready,
        restored: query.data !== undefined,
        isError: query.isError,
        refetch: query.refetch,
        apply,
        undo,
        canUndo: undoable.length > 0,
    }
}

function isEditable(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false
    return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/**
 * Mod+Z (Ctrl+Z, or Cmd+Z on macOS) undoes the last labelled tree change, unless focus is in a
 * text field, where the browser's own undo must keep working. Call once from the app layout.
 */
export function useTreeUndoShortcut(): void {
    const { undo, canUndo } = useTree()
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
            if (event.key.toLowerCase() !== 'z' || event.defaultPrevented) return
            if (isEditable(event.target) || !canUndo) return
            event.preventDefault()
            undo()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
        }
    }, [undo, canUndo])
}
