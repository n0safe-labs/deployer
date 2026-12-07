import type { IntegrationEvent } from '@deployer/bff-contracts'
import { EVENT_REGISTRY } from '@deployer/shared/core/modules/notifications/events.registry'

/**
 * What each event means, in the operator's words.
 *
 * The registry knows which events exist and whether anything emits them; it carries no
 * prose, so the words live here, keyed by the registry's own type. A type the registry
 * gains and this table lacks still lists, under its raw name, rather than disappearing.
 */
const WORDS: Readonly<Record<string, { label: string; description: string }>> =
    {
        'deployment.failed': {
            label: 'Release failed',
            description: 'A release did not reach a healthy state.',
        },
        'deployment.succeeded': {
            label: 'Release succeeded',
            description: 'A release finished and passed its health check.',
        },
        'deployment.recovered': {
            label: 'Release recovered',
            description:
                "A failed release's next run succeeded, which closes the incident the failure opened.",
        },
        'service.down': {
            label: 'Service down',
            description: 'A deployed service stopped answering.',
        },
        'service.up': {
            label: 'Service recovered',
            description: 'A deployed service answers again.',
        },
        'node.down': {
            label: 'Machine down',
            description: 'A machine left the cluster.',
        },
        'node.up': {
            label: 'Machine recovered',
            description:
                'A machine rejoined, which also closes a silence alert.',
        },
        'node.silent': {
            label: 'Machine silent',
            description: 'A machine has not reported for five minutes.',
        },
        'approval.requested': {
            label: 'Approval requested',
            description:
                'Someone asked for an approval only an authorised person can give.',
        },
        'approval.expiring': {
            label: 'Approval expiring',
            description: 'A pending approval is about to expire.',
        },
        'platform.health.down': {
            label: 'Platform dependency down',
            description:
                "The platform's own database or cache is unhealthy. This is not a deployed service.",
        },
        'platform.health.up': {
            label: 'Platform dependency recovered',
            description: "The platform's own dependency answers again.",
        },
    }

/** The vocabulary the screens render: every event, with whether it can be switched. */
export const EVENT_CATALOG: readonly IntegrationEvent[] = EVENT_REGISTRY.map(
    (event) => {
        const words = WORDS[event.type]
        return {
            type: event.type,
            label: words?.label ?? event.type,
            description: words?.description ?? '',
            switchable: event.producer === 'live',
        }
    }
)

/** The events a channel can be switched to: something emits each of them. */
export const SWITCHABLE_TYPES: readonly string[] = EVENT_CATALOG.filter(
    (event) => event.switchable
).map((event) => event.type)

const KNOWN_TYPES: ReadonlySet<string> = new Set(
    EVENT_CATALOG.map((event) => event.type)
)

/** The label of an event type, or null when it is unknown or there is none (a test). */
export function eventLabel(type: string | null): string | null {
    if (type === null) return null
    return EVENT_CATALOG.find((event) => event.type === type)?.label ?? type
}

/**
 * The switchable events a stored filter delivers.
 *
 * The API's rule: an EMPTY filter means every event. Reading `[]` as "nothing" would
 * show every new channel as muted.
 */
export function resolveReceives(storedTypes: readonly string[]): string[] {
    if (storedTypes.length === 0) return [...SWITCHABLE_TYPES]
    return SWITCHABLE_TYPES.filter((type) => storedTypes.includes(type))
}

/** Types in a stored filter that the vocabulary does not know at all. */
export function unknownTypes(storedTypes: readonly string[]): string[] {
    return storedTypes.filter((type) => !KNOWN_TYPES.has(type))
}

/**
 * The filter to store for a chosen set of events.
 *
 * Choosing every switchable event stores `[]`, the API's "all" form, so the channel
 * also receives events added later. Types nothing emits are dropped, so a stored filter
 * never names an event that looks governed and is not. An empty choice is refused by the
 * caller: `[]` would mean "everything", the opposite of what was asked.
 */
export function filterFor(chosen: readonly string[]): string[] {
    const kept = SWITCHABLE_TYPES.filter((type) => chosen.includes(type))
    return kept.length === SWITCHABLE_TYPES.length ? [] : kept
}
