import { createStore } from '@/mocks/store'

/**
 * Sample data for the notification preferences screen: which events reach the person, through
 * which route. Channels themselves (Slack, Discord, webhooks, push) are real and live under
 * Settings, Integrations; only the per-person routing is sample, kept in memory for the tab.
 */

export const ROUTES = ['inbox', 'email', 'push'] as const
export type Route = (typeof ROUTES)[number]

export const ROUTE_LABEL: Record<Route, string> = {
    inbox: 'Inbox',
    email: 'Email',
    push: 'Push',
}

export interface NotificationEvent {
    id: string
    label: string
    description: string
    routes: Record<Route, boolean>
}

export const DIGESTS = ['off', 'daily', 'weekly'] as const
export type Digest = (typeof DIGESTS)[number]

export const DIGEST_LABEL: Record<Digest, string> = {
    off: 'No digest',
    daily: 'Every morning',
    weekly: 'Every Monday morning',
}

export interface NotificationPrefs {
    events: NotificationEvent[]
    digest: Digest
    quietHours: { enabled: boolean; from: string; to: string }
}

export function seedPrefs(): NotificationPrefs {
    return {
        events: [
            {
                id: 'deploy-failed',
                label: 'A deployment failed',
                description: 'A release you started, or one on a service you own, did not go live.',
                routes: { inbox: true, email: true, push: true },
            },
            {
                id: 'deploy-live',
                label: 'A deployment went live',
                description: 'A release on a service you own finished and passed its health check.',
                routes: { inbox: true, email: false, push: false },
            },
            {
                id: 'approval',
                label: 'An approval is waiting for you',
                description: 'A release into an environment that requires approval needs your decision.',
                routes: { inbox: true, email: true, push: true },
            },
            {
                id: 'certificate',
                label: 'A certificate is about to expire',
                description: 'A certificate expires within 14 days and has not renewed.',
                routes: { inbox: true, email: true, push: false },
            },
            {
                id: 'node-offline',
                label: 'A node went offline',
                description: 'A node stopped reporting to the mesh for more than two minutes.',
                routes: { inbox: true, email: false, push: true },
            },
            {
                id: 'disk',
                label: 'A disk is almost full',
                description: 'A volume or node disk is above 90% used.',
                routes: { inbox: true, email: false, push: false },
            },
            {
                id: 'invite',
                label: 'Someone joined a project you own',
                description: 'An invitation to one of your projects was accepted.',
                routes: { inbox: true, email: false, push: false },
            },
        ],
        digest: 'daily',
        quietHours: { enabled: false, from: '22:00', to: '07:00' },
    }
}

export const prefsStore = createStore<NotificationPrefs>(seedPrefs)

export function setRoute(eventId: string, route: Route, on: boolean): void {
    prefsStore.update((current) => ({
        ...current,
        events: current.events.map((event) =>
            event.id === eventId ? { ...event, routes: { ...event.routes, [route]: on } } : event
        ),
    }))
}

export function setDigest(digest: Digest): void {
    prefsStore.update((current) => ({ ...current, digest }))
}

export function setQuietHours(patch: Partial<NotificationPrefs['quietHours']>): void {
    prefsStore.update((current) => ({
        ...current,
        quietHours: { ...current.quietHours, ...patch },
    }))
}

/** Whether `HH:MM` is a time the browser's time input can produce. */
export function isTime(value: string): boolean {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}
