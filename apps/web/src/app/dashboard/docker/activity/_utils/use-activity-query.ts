'use client'

import { useCallback } from 'react'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import {
    ACTIVITY_QUERY_SCHEMA,
    activitySortParam,
    type ActivityQuery,
    type ActivitySortDirection,
} from './activity-query'

import type { ActivityFilters } from './activity-filters'

export interface ActivityQueryControls {
    params: ActivityQuery
    /** Filters replace the entry and return to page 1. */
    setFilters: (patch: Partial<ActivityFilters>) => void
    /** Column-header sort, written as the grammar's `?sort=` value. */
    setSort: (direction: ActivitySortDirection) => void
    /** Opening a sheet is a navigation the Back button walks. */
    openEvent: (id: string) => void
    /** Closing replaces, so Back does not re-open the sheet. */
    closeEvent: () => void
    setPage: (page: number) => void
    clearFilters: () => void
}

const EMPTY_FILTERS: ActivityFilters = {
    q: '',
    kind: '',
    severity: '',
    status: '',
}

/**
 * The URL is the store: filters, sort, page and the open event all survive a
 * reload, and no `useState` mirrors them (defect 11).
 */
export function useActivityQuery(): ActivityQueryControls {
    const [params, setReplace] = useSafeQueryParamStatesFromZod(
        ACTIVITY_QUERY_SCHEMA
    )
    // Same parsers, history `push`: a page or sheet change is a navigation.
    const [, setPush] = useSafeQueryParamStatesFromZod(ACTIVITY_QUERY_SCHEMA, {
        history: 'push',
    })

    const setFilters = useCallback(
        (patch: Partial<ActivityFilters>) => {
            setReplace({ ...patch, page: 1 })
        },
        [setReplace]
    )

    const setSort = useCallback(
        (direction: ActivitySortDirection) => {
            setReplace({ sort: activitySortParam(direction) })
        },
        [setReplace]
    )

    const openEvent = useCallback(
        (id: string) => {
            setPush({ event: id })
        },
        [setPush]
    )

    const closeEvent = useCallback(() => {
        setReplace({ event: '' })
    }, [setReplace])

    const setPage = useCallback(
        (page: number) => {
            setPush({ page })
        },
        [setPush]
    )

    const clearFilters = useCallback(() => {
        setReplace({ ...EMPTY_FILTERS, page: 1 })
    }, [setReplace])

    return {
        params,
        setFilters,
        setSort,
        openEvent,
        closeEvent,
        setPage,
        clearFilters,
    }
}
