import { createStore, nextId } from '@/mocks/store'

/**
 * Sample data for the public status page settings: whether it is on, its address, which
 * service and environment pairs it shows, a custom message and the incident history. The
 * backend for a public status page does not exist yet; everything lives in memory for the tab.
 */

export interface StatusComponent {
    id: string
    service: string
    environment: string
    shown: boolean
}

export interface StatusPageSettings {
    enabled: boolean
    slug: string
    title: string
    message: string
    showHistory: boolean
    components: StatusComponent[]
}

export const IMPACTS = ['minor', 'major', 'maintenance'] as const
export type Impact = (typeof IMPACTS)[number]

export const IMPACT_LABEL: Record<Impact, string> = {
    minor: 'Degraded performance',
    major: 'Outage',
    maintenance: 'Planned maintenance',
}

export const INCIDENT_STATES = ['investigating', 'identified', 'monitoring', 'resolved'] as const
export type IncidentState = (typeof INCIDENT_STATES)[number]

export const INCIDENT_STATE_LABEL: Record<IncidentState, string> = {
    investigating: 'Investigating',
    identified: 'Identified',
    monitoring: 'Monitoring',
    resolved: 'Resolved',
}

export interface StatusIncident {
    id: string
    title: string
    impact: Impact
    state: IncidentState
    startedAt: string
    resolvedAt: string | null
    /** The latest public update. */
    update: string
    componentIds: string[]
}

function seedSettings(): StatusPageSettings {
    return {
        enabled: true,
        slug: 'acme',
        title: 'Acme system status',
        message: '',
        showHistory: true,
        components: [
            { id: 'c1', service: 'api-gateway', environment: 'production', shown: true },
            { id: 'c2', service: 'web-app', environment: 'production', shown: true },
            { id: 'c3', service: 'worker', environment: 'production', shown: false },
            { id: 'c4', service: 'api-gateway', environment: 'staging', shown: false },
            { id: 'c5', service: 'web-app', environment: 'staging', shown: false },
        ],
    }
}

function seedIncidents(): StatusIncident[] {
    const day = 86_400_000
    const now = Date.now()
    const iso = (offset: number) => new Date(now - offset).toISOString()
    return [
        {
            id: 'inc-3',
            title: 'Slow responses from the API',
            impact: 'minor',
            state: 'resolved',
            startedAt: iso(2 * day + 3 * 3_600_000),
            resolvedAt: iso(2 * day + 2 * 3_600_000),
            update: 'A slow database query was removed. Response times are back to normal.',
            componentIds: ['c1'],
        },
        {
            id: 'inc-2',
            title: 'Scheduled database upgrade',
            impact: 'maintenance',
            state: 'resolved',
            startedAt: iso(9 * day),
            resolvedAt: iso(9 * day - 40 * 60_000),
            update: 'The upgrade finished with no data loss.',
            componentIds: ['c1', 'c2'],
        },
        {
            id: 'inc-1',
            title: 'Web app unreachable',
            impact: 'major',
            state: 'resolved',
            startedAt: iso(21 * day),
            resolvedAt: iso(21 * day - 25 * 60_000),
            update: 'A certificate renewal failed. A new certificate was issued and the app is reachable.',
            componentIds: ['c2'],
        },
    ]
}

export const settingsStore = createStore<StatusPageSettings>(seedSettings)
export const incidentsStore = createStore<StatusIncident[]>(seedIncidents)

export function readSettings(): StatusPageSettings {
    return settingsStore.get()
}

export function readIncidents(): StatusIncident[] {
    return incidentsStore.get()
}

export function saveSettings(next: StatusPageSettings): void {
    settingsStore.set(next)
}

export function addIncident(input: {
    title: string
    impact: Impact
    state: IncidentState
    update: string
}): StatusIncident {
    const incident: StatusIncident = {
        id: nextId('inc'),
        title: input.title,
        impact: input.impact,
        state: input.state,
        startedAt: new Date().toISOString(),
        resolvedAt: input.state === 'resolved' ? new Date().toISOString() : null,
        update: input.update,
        componentIds: [],
    }
    incidentsStore.update((all) => [incident, ...all])
    return incident
}

export function resolveIncident(id: string): void {
    incidentsStore.update((all) =>
        all.map((incident) =>
            incident.id === id
                ? {
                      ...incident,
                      state: 'resolved' as const,
                      resolvedAt: new Date().toISOString(),
                  }
                : incident
        )
    )
}

/** The public address for a slug. */
export function statusUrl(slug: string): string {
    return `https://status.example.com/${slug}`
}
