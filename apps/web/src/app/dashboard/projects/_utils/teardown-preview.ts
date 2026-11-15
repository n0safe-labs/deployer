/**
 * Impact list for a service delete, built from data the page actually holds.
 *
 * The service API reports NO container, task or volume inventory for a service
 * (the delete contract is `DELETE /services/{id}` with no options and no
 * preview), so those rows say so instead of guessing. Routes come from the
 * service row's `customDomains`, environments from the enabled
 * `service_environments` links, previews from the `preview_environments` read
 * model.
 */

export const NOT_REPORTED = 'Not reported by the API'

export interface TeardownFactsInput {
    /** `service.customDomains` — the only route inventory on the service row. */
    domains?: readonly string[] | null
    /** Enabled environment names from the service's environment links. */
    environments?: readonly string[] | null
    /** Number of `preview_environments` rows, or null when not fetched/failed. */
    previews?: number | null
}

export type TeardownFactKey =
    'containers' | 'routes' | 'environments' | 'previews' | 'volumes'

export interface TeardownFact {
    key: TeardownFactKey
    label: string
    value: string
    reported: boolean
}

function listOrNone(
    values: readonly string[] | null | undefined,
    none: string
): string {
    const items = (values ?? []).map((v) => v.trim()).filter(Boolean)
    return items.length > 0 ? items.join(', ') : none
}

export function teardownFacts(input: TeardownFactsInput): TeardownFact[] {
    const previews = input.previews
    return [
        {
            key: 'containers',
            label: 'Containers and tasks',
            value: NOT_REPORTED,
            reported: false,
        },
        {
            key: 'routes',
            label: 'Routes and domains',
            value: listOrNone(input.domains, 'None recorded'),
            reported: true,
        },
        {
            key: 'environments',
            label: 'Environments',
            value: listOrNone(input.environments, 'None linked'),
            reported: true,
        },
        {
            key: 'previews',
            label: 'Preview environments',
            value:
                previews === null || previews === undefined
                    ? NOT_REPORTED
                    : String(previews),
            reported: previews !== null && previews !== undefined,
        },
        {
            key: 'volumes',
            label: 'Volumes',
            value: NOT_REPORTED,
            reported: false,
        },
    ]
}

/** Typed confirmation: the name must match exactly after trimming. */
export function deleteConfirmationMatches(
    typed: string,
    serviceName: string
): boolean {
    return typed.trim() === serviceName.trim() && serviceName.trim() !== ''
}
