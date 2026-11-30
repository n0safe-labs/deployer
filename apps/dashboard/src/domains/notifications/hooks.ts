'use client'

import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    prefsStore,
    ROUTE_LABEL,
    setDigest,
    setQuietHours,
    setRoute,
    seedPrefs,
    type Digest,
    type NotificationPrefs,
    type Route,
} from './mock-data'

/**
 * Hooks for the notification preferences screen. PREVIEW: no procedure carries per-person
 * routing yet, so these read and write an in-memory store; replace the bodies with the real
 * procedures and the screen does not change.
 */

const KEY = ['notification-prefs'] as const

export function useNotificationPrefs() {
    const query = useMockQuery([...KEY], () => seedPrefs(), { latency: 200 })
    const live = useStore(prefsStore)
    const data: NotificationPrefs | undefined = query.data === undefined ? undefined : live
    return { data, isPending: data === undefined, isError: query.isError, refetch: query.refetch }
}

export function useSetRoute() {
    return useMockMutation<{ eventId: string; route: Route; on: boolean }>({
        label: 'Change notification',
        success: (_, v) => `${ROUTE_LABEL[v.route]} ${v.on ? 'on' : 'off'}`,
        latency: 120,
        run: ({ eventId, route, on }) => {
            setRoute(eventId, route, on)
        },
        invalidate: [KEY],
    })
}

export function useSetDigest() {
    return useMockMutation<Digest>({
        label: 'Change digest',
        success: 'Digest changed',
        latency: 120,
        run: (digest) => {
            setDigest(digest)
        },
        invalidate: [KEY],
    })
}

export function useSetQuietHours() {
    return useMockMutation<Partial<NotificationPrefs['quietHours']>>({
        label: 'Change quiet hours',
        success: 'Quiet hours changed',
        latency: 120,
        run: (patch) => {
            setQuietHours(patch)
        },
        invalidate: [KEY],
    })
}
