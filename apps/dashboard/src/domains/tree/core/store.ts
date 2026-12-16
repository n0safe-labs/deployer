'use client'

import { useHotkey } from '@tanstack/react-hotkeys'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'

import { notify, toast } from '@deployer/ui/dashboard'

import { useQuery } from '@/lib/query'
import { createStore, useStore, type Store } from '@/lib/state/store'

import { treeEndpoints } from '../endpoints'
import { popHistory, pushHistory } from './history'
import { isTreeVersionConflict } from './tree-version'
import { EMPTY_TREE, type TreeState } from './types'
import { fromView, toApply } from './wire'

export { fromView, toApply } from './wire'

/**
 * The tree of groups and services, stored by the project service and read through the BFF.
 *
 * The screens work on one pure `TreeState`; this hook maps it to the API and writes every change
 * back as one tree apply, so the browser and the database cannot disagree halfway through.
 * Nested groups were browser-only until now; the API is the source of truth.
 */

let store: Store<TreeState> | null = null

export function treeStore(): Store<TreeState> {
    store ??= createStore<TreeState>(() => EMPTY_TREE)
    return store
}

export const COMPANY_NAME = 'Company'

interface HistoryEntry {
    label: string
    /** The tree as it was BEFORE the change. */
    previous: TreeState
}

let history: Store<HistoryEntry[]> | null = null

function historyStore(): Store<HistoryEntry[]> {
    history ??= createStore<HistoryEntry[]>(() => [])
    return history
}

const UNDO_TOAST_MS = 8000

export function useTree() {
    const tree = treeStore()
    const state = useStore(tree)
    const undoable = useStore(historyStore())
    const queryClient = useQueryClient()
    const query = useQuery({
        ...treeEndpoints.groupsTree.queryOptions({ input: {} }),
    })

    useEffect(() => {
        if (query.data !== undefined) tree.set(fromView(query.data, tree.get()))
    }, [query.data, tree])

    /**
     * Write `next`, then adopt what the API stored. On failure the browser goes back to `before`
     * and the promise rejects: a screen that owns a dialog or an inline error can say what broke,
     * and nobody is left reading a tree the server refused.
     *
     * This is an imperative write, not a TanStack mutation (`apply` /
     * `applyPersisted` are fire-and-forget and awaited saves, not mutation
     * hooks), so it calls `groupsSave` directly: success adopts the saved
     * tree into the cache instead of invalidating it, and failure keeps the
     * manual tree invalidation below. The declared `groupsSave` entry in
     * `treeInvalidations` is for cross-domain callers.
     */
    const commit = useCallback(
        async (next: TreeState, before: TreeState) => {
            tree.set(next)
            try {
                const saved = await treeEndpoints.groupsSave.call(toApply(next))
                // Keep the cache in step, or a screen mounted later would restore the old tree.
                queryClient.setQueryData(
                    treeEndpoints.groupsTree.queryOptions({ input: {} })
                        .queryKey,
                    saved
                )
                tree.set(fromView(saved, tree.get()))
            } catch (error) {
                tree.set(before)
                const queryKey = treeEndpoints.groupsTree.queryOptions({
                    input: {},
                }).queryKey
                void queryClient.invalidateQueries({ queryKey })
                // A stale version means another writer won; refetch instead of
                // ever retrying the old tree over theirs.
                if (isTreeVersionConflict(error))
                    void queryClient.refetchQueries({ queryKey })
                throw error
            }
        },
        [tree, queryClient]
    )

    /** The one fire-and-forget save path: show `next` now, write it, then adopt what the API stored. */
    const save = useCallback(
        (next: TreeState) => {
            const before = tree.get()
            void commit(next, before).catch((error: unknown) => {
                // The tree has already been restored; say why the stored tree kept its old shape.
                notify.failure('Save the tree', error)
            })
        },
        [commit, tree]
    )

    const undo = useCallback(() => {
        const popped = popHistory(historyStore().get())
        if (popped.entry === undefined) return
        historyStore().set(popped.stack)
        save(popped.entry.previous)
        toast(`Undone: ${popped.entry.label}`)
    }, [save])

    /**
     * The save path for an action that must wait: same history entry and undo toast as `apply`,
     * but a failed write rejects so the caller can keep its dialog open and name the reason.
     */
    const applyPersisted = useCallback(
        async (change: (current: TreeState) => TreeState, label?: string) => {
            const before = tree.get()
            const next = change(before)
            if (next === before)
                throw new Error('That change would not alter the tree.')
            await commit(next, before)
            if (label === undefined) return
            const entry: HistoryEntry = { label, previous: before }
            historyStore().set(pushHistory(historyStore().get(), entry))
            toast(label, {
                duration: UNDO_TOAST_MS,
                action: {
                    label: 'Undo',
                    onClick: () => {
                        const stack = historyStore().get()
                        if (stack[stack.length - 1] === entry) undo()
                        else
                            toast.info('Newer changes come first', {
                                description:
                                    'Undo them first, or press Ctrl+Z.',
                            })
                    },
                },
            })
        },
        [tree, commit, undo]
    )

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
                        else
                            toast.info('Newer changes come first', {
                                description:
                                    'Undo them first, or press Ctrl+Z.',
                            })
                    },
                },
            })
        },
        [tree, save, undo]
    )

    // Ready means the first read was adopted, not just resolved: `fromView` always returns a
    // fresh object (even for an empty tree), while the pre-adoption value is EMPTY_TREE.
    const ready = query.data !== undefined && state !== EMPTY_TREE
    return {
        state,
        ready,
        restored: query.data !== undefined,
        isError: query.isError,
        refetch: query.refetch,
        apply,
        applyPersisted,
        undo,
        canUndo: undoable.length > 0,
    }
}

/**
 * Mod+Z (Ctrl+Z, or Cmd+Z on macOS) undoes the last labelled tree change, unless focus is in a
 * text field, where the browser's own undo must keep working. Call once from the app layout.
 * TanStack Hotkeys owns the listener and its `ignoreInputs: auto` policy keeps browser undo.
 */
export function useTreeUndoShortcut(): void {
    const { undo, canUndo } = useTree()
    useHotkey(
        'Mod+Z',
        () => {
            undo()
        },
        { enabled: canUndo }
    )
}
