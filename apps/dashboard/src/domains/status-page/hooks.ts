'use client'

import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    addIncident,
    incidentsStore,
    readIncidents,
    readSettings,
    resolveIncident,
    saveSettings,
    settingsStore,
    type Impact,
    type IncidentState,
    type StatusIncident,
    type StatusPageSettings,
} from './mock-data'

/**
 * Hooks for the status page settings. PREVIEW: there is no status page procedure in the BFF, so
 * these read an in-memory store. Replace the bodies with the real procedures; the screen keeps
 * the same shapes.
 */

const SETTINGS_KEY = ['status-page', 'settings'] as const
const INCIDENTS_KEY = ['status-page', 'incidents'] as const

export function useStatusPageSettings() {
    const query = useMockQuery([...SETTINGS_KEY], () => readSettings())
    const live = useStore(settingsStore)
    const data: StatusPageSettings | undefined = query.data === undefined ? undefined : live
    return { data, isPending: data === undefined, isError: query.isError, refetch: query.refetch }
}

export function useSaveStatusPageSettings(done?: { onSuccess?: () => void }) {
    return useMockMutation<StatusPageSettings>({
        label: 'Save status page',
        success: 'Status page saved',
        run: (next) => {
            saveSettings(next)
        },
        invalidate: [SETTINGS_KEY],
        onSuccess: () => done?.onSuccess?.(),
    })
}

export function useStatusIncidents() {
    const query = useMockQuery([...INCIDENTS_KEY], () => readIncidents())
    const live = useStore(incidentsStore)
    const data: StatusIncident[] | undefined = query.data === undefined ? undefined : live
    return { data, isPending: data === undefined, isError: query.isError, refetch: query.refetch }
}

export function usePostIncident(done?: { onSuccess?: () => void }) {
    return useMockMutation<
        { title: string; impact: Impact; state: IncidentState; update: string },
        StatusIncident
    >({
        label: 'Post incident',
        success: 'Incident posted',
        run: (input) => addIncident(input),
        invalidate: [INCIDENTS_KEY],
        onSuccess: () => done?.onSuccess?.(),
    })
}

export function useResolveIncident() {
    return useMockMutation<StatusIncident>({
        label: 'Resolve incident',
        success: 'Incident resolved',
        latency: 150,
        run: (incident) => {
            resolveIncident(incident.id)
        },
        invalidate: [INCIDENTS_KEY],
    })
}
