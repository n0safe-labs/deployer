import type { SelectOption } from '@deployer/ui/dashboard'

import { EXPOSURE_LABEL, EXPOSURES } from '../core/types'

import type { Exposure } from '../core/types'

/** Small option lists and guards the topology forms share. */

export const EXPOSURE_HELP: Record<Exposure, string> = {
    process: 'Only the process that opened it. Nothing else can connect.',
    service:
        'Every process of this service, such as helpers running beside it.',
    project: 'Every service of this project.',
    global: 'Services of other projects, once a binding grants them access.',
    public: 'Anyone on the internet, through a router. Add a router for it to be reachable.',
}

export const EXPOSURE_OPTIONS: readonly SelectOption[] = EXPOSURES.map(
    (value) => ({
        value,
        label: EXPOSURE_LABEL[value],
        description: EXPOSURE_HELP[value],
    })
)

/** Narrows a string from a control back to one of a closed list. */
export function pick<T extends string>(
    list: readonly T[],
    value: string,
    fallback: T
): T {
    return list.find((entry) => entry === value) ?? fallback
}

/** A whole number from a text field, or `null` when it is not one. */
export function wholeNumber(text: string): number | null {
    const trimmed = text.trim()
    if (!/^\d+$/.test(trimmed)) return null
    return Number(trimmed)
}

export const wholeNumberRule =
    (message: string) =>
    (value: string): string | undefined =>
        wholeNumber(value) === null ? message : undefined
