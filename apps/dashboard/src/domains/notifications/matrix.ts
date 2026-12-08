import type {
    IntegrationChannel,
    IntegrationEvent,
    IntegrationSeverity,
} from '@deployer/bff-contracts'

/**
 * The event matrix is the product of two server-owned facts: the event
 * catalogue (what exists, what something emits) and each channel's stored
 * rules. This module keeps the cell arithmetic pure so the table cannot invent
 * a state the API did not report.
 */

export interface MatrixRule {
    enabled: boolean
    minSeverity: IntegrationSeverity | null
}

/** The wire shape the update accepts: a map keyed by event type. */
export type MatrixRules = Record<string, MatrixRule>

export type CellState = 'on' | 'off' | 'unavailable' | 'not-configured'

export function ruleFor(
    channel: IntegrationChannel,
    type: string
): MatrixRule | null {
    const rule = channel.eventRules.find((entry) => entry.type === type)
    if (rule === undefined) return null
    return { enabled: rule.enabled, minSeverity: rule.minSeverity }
}

/**
 * A cell is on when the channel's stored allow-list contains the event.
 *
 * An explicit rule wins, which is how the API applies the matrix too: a rule
 * can turn one event on while the channel is narrowed, or mute it while the
 * channel is "every event".
 */
export function cellState(
    channel: IntegrationChannel,
    event: IntegrationEvent
): CellState {
    if (!event.switchable) return 'unavailable'
    if (!channel.configured) return 'not-configured'
    const rule = ruleFor(channel, event.type)
    if (rule !== null) return rule.enabled ? 'on' : 'off'
    return channel.allEvents || channel.receives.includes(event.type)
        ? 'on'
        : 'off'
}

/** The effective threshold: the event's own rule, else the channel default. */
export function thresholdFor(
    channel: IntegrationChannel,
    type: string
): IntegrationSeverity | null {
    return ruleFor(channel, type)?.minSeverity ?? channel.severityThreshold
}

function existingRules(channel: IntegrationChannel): MatrixRules {
    return Object.fromEntries(
        channel.eventRules.map((rule) => [
            rule.type,
            { enabled: rule.enabled, minSeverity: rule.minSeverity },
        ])
    )
}

/** The full map after one switch is flipped. The API replaces the map. */
export function withEvent(
    channel: IntegrationChannel,
    type: string,
    enabled: boolean
): MatrixRules {
    return {
        ...existingRules(channel),
        [type]: {
            enabled,
            // Keep only the event's OWN override. Writing the channel default here
            // would pin the event when the operator later changes the default.
            minSeverity: ruleFor(channel, type)?.minSeverity ?? null,
        },
    }
}

/** The full map after one event's severity floor changes. */
export function withThreshold(
    channel: IntegrationChannel,
    type: string,
    minSeverity: IntegrationSeverity | null
): MatrixRules {
    const state = cellState(channel, {
        type,
        label: type,
        description: '',
        switchable: true,
    })
    return {
        ...existingRules(channel),
        [type]: {
            enabled: state === 'on',
            minSeverity,
        },
    }
}

/** A channel that cannot attempt a send is not a matrix choice. */
export function channelCanReceive(channel: IntegrationChannel): boolean {
    return channel.configured && channel.enabled
}

export function channelStateWord(channel: IntegrationChannel): string {
    if (!channel.configured)
        return channel.notConfiguredReason ?? 'Not configured'
    return channel.enabled ? 'On' : 'Switched off'
}

export interface MatrixRow {
    readonly event: IntegrationEvent
    readonly cells: readonly {
        readonly channelId: string
        readonly state: CellState
    }[]
}

export function matrixRows(
    events: readonly IntegrationEvent[],
    channels: readonly IntegrationChannel[]
): MatrixRow[] {
    return events.map((event) => ({
        event,
        cells: channels.map((channel) => ({
            channelId: channel.id,
            state: cellState(channel, event),
        })),
    }))
}

export const SEVERITY_OPTIONS: readonly {
    value: IntegrationSeverity | ''
    label: string
}[] = [
    { value: '', label: 'Any severity' },
    { value: 'info', label: 'Info and up' },
    { value: 'warning', label: 'Warning and up' },
    { value: 'critical', label: 'Critical only' },
]

export function parseSeverity(value: string): IntegrationSeverity | null {
    return value === '' ||
        (value !== 'info' &&
            value !== 'warning' &&
            value !== 'critical' &&
            value !== 'resolved')
        ? null
        : value
}
