'use client'

import { createStore, useStore } from '@/mocks/store'

import { EMPTY_EDITS, type GraphEditsState } from './edits'

/**
 * The graph's in-tab edits. One store for the whole app, so the map, the inspector and a page
 * that links back to `?focus=` all see the same rename, stop or removal.
 */
export const infraEditStore = createStore<GraphEditsState>(() => ({ ...EMPTY_EDITS }))

export function useInfraEdits(): GraphEditsState {
    return useStore(infraEditStore)
}
