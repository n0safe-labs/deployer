'use client'

import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

import { dockerEndpoints } from '@/domains/docker/endpoints'
import {
    useDockerRuntimeActivityDetail,
    useDockerRuntimeActivityList,
} from '@/domains/docker/hooks'

import {
    activityListInput,
    type ActivitySortDirection,
} from '../_utils/activity-query'
import { mergeActivities } from '../_utils/merge-activities'

/** Most live events kept in memory, and most buffered while paused. */
export const LIVE_BUFFER_CAP = 200
/** Most rows the merged window keeps; the pager is the way past it. */
export const DISPLAY_CAP = 500
const NO_DETAIL_ID = '00000000-0000-0000-0000-000000000000'

export type FeedConnection = 'connecting' | 'live' | 'error' | 'disconnected'

export interface ActivityFeedInput {
    page: number
    direction: ActivitySortDirection
}

/**
 * The feed is two real sources: the persisted ledger read (offset-paged) and the
 * engine's live stream. Live rows merge into the first page only, because pages
 * 2+ are ledger offsets and a live row has no offset yet.
 */
export function useActivityFeed({ page, direction }: ActivityFeedInput) {
    const input = useMemo(
        () => activityListInput(page, direction),
        [page, direction]
    )
    const history = useDockerRuntimeActivityList(input)
    const stream = useQuery(
        dockerEndpoints.runtime.activity.stream.experimental_liveObservableOptions(
            { input: { query: undefined } }
        )
    )

    const [live, setLive] = useState<DockerRuntimeActivityEntity[]>([])
    const [buffered, setBuffered] = useState<DockerRuntimeActivityEntity[]>([])
    const [paused, setPaused] = useState(false)
    // Read inside the stream effect without re-running it when the toggle flips.
    const pausedRef = useRef(false)

    useEffect(() => {
        const event = stream.data
        if (!event) return
        if (pausedRef.current) {
            setBuffered((previous) =>
                mergeActivities(previous, [event], LIVE_BUFFER_CAP)
            )
        } else {
            setLive((previous) =>
                mergeActivities(previous, [event], LIVE_BUFFER_CAP)
            )
        }
    }, [stream.data])

    function pause(): void {
        pausedRef.current = true
        setPaused(true)
    }

    function resume(): void {
        pausedRef.current = false
        setPaused(false)
        setLive((previous) =>
            mergeActivities(previous, buffered, LIVE_BUFFER_CAP)
        )
        setBuffered([])
    }

    const connection: FeedConnection = stream.isError
        ? 'error'
        : stream.data
          ? 'live'
          : stream.fetchStatus === 'fetching'
            ? 'connecting'
            : 'disconnected'

    const persisted = useMemo(
        () => history.data?.data ?? [],
        [history.data?.data]
    )
    const liveVisible = page === 1
    // Persisted rows win over the live copy of the same event.
    const activities = useMemo(
        () =>
            mergeActivities(
                liveVisible ? live : [],
                persisted,
                DISPLAY_CAP,
                direction
            ),
        [direction, live, liveVisible, persisted]
    )

    return {
        activities,
        /** `meta.total` from the API — the ledger's size, never `rows.length`. */
        total: history.data?.meta.total ?? 0,
        isLoading: history.isLoading && activities.length === 0,
        isFetching: history.isFetching,
        error: history.isError ? history.error : null,
        refetch: () => {
            void history.refetch()
        },
        updatedAt: history.dataUpdatedAt,
        connection,
        reconnect: () => {
            void stream.refetch()
        },
        paused,
        pause,
        resume,
        bufferedCount: buffered.length,
        liveCount: live.length,
    }
}

/**
 * Detail of the open row: a persisted event is re-read by id (so a deep link
 * works on any page); a live-only one is used as received.
 */
export function useSelectedActivity(
    selectedId: string | null,
    activities: readonly DockerRuntimeActivityEntity[]
) {
    const persistedId =
        selectedId !== null && !selectedId.startsWith('live:')
            ? selectedId
            : null
    const detail = useDockerRuntimeActivityDetail(
        { query: { id: persistedId ?? NO_DETAIL_ID } },
        { enabled: persistedId !== null }
    )

    const selected = useMemo<DockerRuntimeActivityEntity | null>(() => {
        const row =
            activities.find((activity) => activity.id === selectedId) ?? null
        if (persistedId === null) return row
        return detail.data ?? row
    }, [activities, detail.data, persistedId, selectedId])

    return {
        selected,
        isFetching: persistedId !== null && detail.isFetching,
        isError: persistedId !== null && detail.isError,
    }
}
