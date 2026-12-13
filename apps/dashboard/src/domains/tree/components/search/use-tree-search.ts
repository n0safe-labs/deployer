'use client'

import { useMemo } from 'react'

import { useTree } from '../../core/store'

import { searchTree, type TreeMatch } from './tree-search'

export { rankMatch, searchTree, type TreeMatch } from './tree-search'

export function useTreeSearch(query: string, limit = 8): TreeMatch[] {
    const { state } = useTree()
    return useMemo(() => searchTree(state, query, limit), [state, query, limit])
}
