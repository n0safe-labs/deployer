import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'


import { resolveResourceName, resolveSwarmTaskErrors } from './activity-fields'
import {
    ACTIVITY_KIND_LABELS,
    activityKind,
    describeActivity,
} from './describe-activity'

import type { ActivityQuery } from './activity-query'

export type ActivityFilters = Pick<
    ActivityQuery,
    'q' | 'kind' | 'severity' | 'status'
>

export const ACTIVITY_KIND_OPTIONS = [
    { value: '', label: 'All resources' },
    { value: 'container', label: ACTIVITY_KIND_LABELS.container },
    { value: 'image', label: ACTIVITY_KIND_LABELS.image },
    { value: 'network', label: ACTIVITY_KIND_LABELS.network },
    { value: 'volume', label: ACTIVITY_KIND_LABELS.volume },
    { value: 'swarm', label: ACTIVITY_KIND_LABELS.swarm },
    { value: 'other', label: ACTIVITY_KIND_LABELS.other },
] as const

/**
 * One control, two contract fields. `severity` is how bad the event was;
 * `status` is where it got to. They used to be two selects whose `error` value
 * matched in one and not the other (defect 12), so the toolbar offers the union
 * and writes whichever axis the chosen word belongs to.
 */
export const ACTIVITY_STATE_OPTIONS = [
    { value: '', label: 'All states' },
    { value: 'severity:error', label: 'Error' },
    { value: 'severity:warning', label: 'Warning' },
    { value: 'severity:info', label: 'Info' },
    { value: 'status:queued', label: 'Queued' },
    { value: 'status:running', label: 'Running' },
    { value: 'status:completed', label: 'Completed' },
] as const

export type ActivityStateValue = (typeof ACTIVITY_STATE_OPTIONS)[number]['value']

const STATE_PATCHES: Record<
    ActivityStateValue,
    Pick<ActivityFilters, 'severity' | 'status'>
> = {
    '': { severity: '', status: '' },
    'severity:error': { severity: 'error', status: '' },
    'severity:warning': { severity: 'warning', status: '' },
    'severity:info': { severity: 'info', status: '' },
    'status:queued': { severity: '', status: 'queued' },
    'status:running': { severity: '', status: 'running' },
    'status:completed': { severity: '', status: 'completed' },
}

export function activityStatePatch(
    value: ActivityStateValue
): Pick<ActivityFilters, 'severity' | 'status'> {
    return STATE_PATCHES[value]
}

/** The option the current URL describes; severity wins when a link set both. */
export function activityStateValue(
    filters: ActivityFilters
): ActivityStateValue {
    const candidates =
        filters.severity !== ''
            ? ACTIVITY_STATE_OPTIONS.filter(
                  (option) =>
                      STATE_PATCHES[option.value].severity === filters.severity
              )
            : filters.status !== ''
              ? ACTIVITY_STATE_OPTIONS.filter(
                    (option) =>
                        STATE_PATCHES[option.value].status === filters.status
                )
              : []
    return candidates[0]?.value ?? ''
}

export function hasActiveFilters(filters: ActivityFilters): boolean {
    return (
        filters.q.trim() !== '' ||
        filters.kind !== '' ||
        filters.severity !== '' ||
        filters.status !== ''
    )
}

/**
 * Filters the window the page has loaded: the persisted page plus the live
 * rows merged into it. History is paged by offset and `q` has no server field
 * yet, so this is the only place a filter is applied — and the count line says
 * so instead of implying a fleet-wide match.
 */
export function filterActivities(
    activities: readonly DockerRuntimeActivityEntity[],
    filters: ActivityFilters
): DockerRuntimeActivityEntity[] {
    const needle = filters.q.trim().toLowerCase()
    return activities.filter((activity) => {
        if (
            filters.kind !== '' &&
            activityKind(activity.source) !== filters.kind
        )
            return false
        if (filters.severity !== '' && activity.severity !== filters.severity)
            return false
        if (filters.status !== '' && activity.status !== filters.status)
            return false
        if (!needle) return true
        const resourceName = resolveResourceName(activity)
        const haystack = [
            describeActivity({
                source: activity.source,
                action: activity.action,
                resourceName,
            }),
            activity.source,
            activity.action,
            resourceName,
            activity.stage,
            activity.scanner,
            activity.message,
            activity.swarmService?.serviceName,
            ...resolveSwarmTaskErrors(activity),
        ]
        return haystack.some(
            (value) =>
                typeof value === 'string' &&
                value.toLowerCase().includes(needle)
        )
    })
}
