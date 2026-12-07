import type {
    OnCallEscalationEvent,
    OnCallEscalationState,
} from '@deployer/bff-contracts'

export const WEEKDAYS = [
    { value: 0, label: 'Sunday' },
    { value: 1, label: 'Monday' },
    { value: 2, label: 'Tuesday' },
    { value: 3, label: 'Wednesday' },
    { value: 4, label: 'Thursday' },
    { value: 5, label: 'Friday' },
    { value: 6, label: 'Saturday' },
] as const

export const weekdayLabel = (weekday: number): string =>
    WEEKDAYS.find((day) => day.value === weekday)?.label ??
    `Day ${String(weekday)}`

export const currentTone = (
    state: OnCallEscalationState['status']
): 'live' | 'fault' | 'idle' | 'motion' => {
    switch (state) {
        case 'active':
            return 'fault'
        case 'acknowledged':
            return 'motion'
        case 'resolved':
            return 'live'
        case 'exhausted':
            return 'motion'
        default:
            return 'idle'
    }
}

export const eventTone = (
    status: OnCallEscalationEvent['status']
): 'live' | 'fault' | 'idle' | 'motion' => {
    switch (status) {
        case 'delivered':
            return 'live'
        case 'partial':
        case 'failed':
        case 'no_target':
            return 'fault'
        case 'delivering':
            return 'motion'
        default:
            return 'idle'
    }
}

export const eventStatusWords = (
    status: OnCallEscalationEvent['status']
): string => {
    if (status === 'no_target') return 'No target'
    if (status === 'delivering') return 'Delivering'
    return status.charAt(0).toUpperCase() + status.slice(1)
}

export const coverageWords = (
    until: string | null,
    timezone: string
): string => {
    if (until === null) return 'No handoff scheduled'
    return `until ${new Date(until).toLocaleString(undefined, {
        timeZone: timezone,
    })} (${timezone})`
}

/** `datetime-local` value for an ISO instant, in the browser's zone. */
export function toDateTimeLocal(value: string | null): string {
    if (value === null) return ''
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return ''
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    return local.toISOString().slice(0, 16)
}

/** `datetime-local` value → ISO instant; null when the field is empty/invalid. */
export function fromDateTimeLocal(value: string): string | null {
    if (value.trim() === '') return null
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
}
