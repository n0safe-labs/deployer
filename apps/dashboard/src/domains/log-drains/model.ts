import type {
    LogDrainDeliveryStatus,
    LogDrainKind,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

export const LOG_DRAIN_KINDS: readonly {
    value: LogDrainKind
    label: string
    hint: string
}[] = [
    {
        value: 'webhook',
        label: 'HTTP webhook (JSON)',
        hint: 'One JSON POST per batch: { source, event, drain, records[] }.',
    },
    {
        value: 'loki',
        label: 'Loki push API',
        hint: 'POST the saved Loki push URL. Lines are grouped by service/environment/level labels.',
    },
    {
        value: 'otlp',
        label: 'OTLP/HTTP JSON',
        hint: 'POST OTLP logs to the saved endpoint, usually .../v1/logs.',
    },
]

export function kindLabel(kind: LogDrainKind): string {
    return LOG_DRAIN_KINDS.find((entry) => entry.value === kind)?.label ?? kind
}

export function kindHint(kind: LogDrainKind): string {
    return LOG_DRAIN_KINDS.find((entry) => entry.value === kind)?.hint ?? ''
}

export function hostOfUrl(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

export const DELIVERY_STATUS: Record<
    LogDrainDeliveryStatus,
    { tone: Tone; word: string }
> = {
    delivered: { tone: 'live', word: 'Delivered' },
    retrying: { tone: 'motion', word: 'Retrying' },
    failed: { tone: 'fault', word: 'Test failed' },
    'dead-letter': { tone: 'fault', word: 'Dead-lettered' },
}

/** A one-line description of the saved filter, for the list. */
export function filterSummary(
    filters: {
        projectId: string | null
        serviceId: string | null
        environment: string | null
        minLevel: string
        textPattern: string | null
    },
    choices?: {
        projects?: ReadonlyMap<string, string>
        services?: ReadonlyMap<string, string>
    }
): string {
    const parts: string[] = []
    if (filters.projectId !== null)
        parts.push(
            `project ${choices?.projects?.get(filters.projectId) ?? filters.projectId.slice(0, 8)}`
        )
    if (filters.serviceId !== null)
        parts.push(
            `service ${choices?.services?.get(filters.serviceId) ?? filters.serviceId.slice(0, 8)}`
        )
    if (filters.environment !== null)
        parts.push(`environment ${filters.environment}`)
    parts.push(`≥ ${filters.minLevel}`)
    if (filters.textPattern !== null)
        parts.push(`contains “${filters.textPattern}”`)
    return parts.join(' · ')
}

/** `Name: value` per line, `#` comments and blank lines ignored. */
export function parseHeadersText(text: string): Record<string, string> {
    const headers: Record<string, string> = {}
    for (const raw of text.split('\n')) {
        const line = raw.trim()
        if (line === '' || line.startsWith('#')) continue
        const separator = line.indexOf(':')
        if (separator <= 0)
            throw new Error(`Expected "Name: value", got "${line}"`)
        const name = line.slice(0, separator).trim()
        const value = line.slice(separator + 1).trim()
        if (name === '') throw new Error('A header name cannot be empty')
        headers[name] = value
    }
    return headers
}

export function headersToText(
    headers: Readonly<Record<string, string>>
): string {
    return Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n')
}
