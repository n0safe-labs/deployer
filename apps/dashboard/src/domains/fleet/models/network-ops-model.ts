/**
 * Pure helpers for the Fleet → Networks operations: create-network form validation, alias parsing
 * and row action availability. No React, no network.
 */

export const DOCKER_NETWORK_DRIVERS = ['bridge', 'overlay'] as const
export type DockerNetworkDriver = (typeof DOCKER_NETWORK_DRIVERS)[number]

export const RESERVED_NETWORK_NAMES = [
    'bridge',
    'host',
    'none',
    'ingress',
] as const

export interface NetworkCreateDraft {
    readonly name: string
    readonly driver: DockerNetworkDriver
    readonly subnet: string
    readonly internal: boolean
    readonly attachable: boolean
}

export type NetworkCreateDraftErrors = Partial<
    Record<'name' | 'subnet', string>
>

const NETWORK_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u
const IPV4_BASE = /^(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[12][0-9]|3[0-2]))?$/u

export function networkNameProblem(
    name: string,
    existing: readonly string[] = []
): string | undefined {
    const trimmed = name.trim()
    if (trimmed === '') return 'Enter a name for the network'
    if (trimmed.length > 128) return 'Use 128 characters or fewer'
    if (!NETWORK_NAME.test(trimmed)) {
        return 'Use letters, digits, dot, dash or underscore, starting with a letter or digit'
    }
    if (
        RESERVED_NETWORK_NAMES.includes(
            trimmed.toLowerCase() as (typeof RESERVED_NETWORK_NAMES)[number]
        )
    ) {
        return `“${trimmed}” is a Docker built-in network name. Choose another name`
    }
    if (existing.some((entry) => entry === trimmed)) {
        return `A network named “${trimmed}” already exists`
    }
    return undefined
}

export function networkSubnetProblem(subnet: string): string | undefined {
    const trimmed = subnet.trim()
    if (trimmed === '') return undefined
    return IPV4_BASE.test(trimmed)
        ? undefined
        : 'Enter an IPv4 CIDR such as 172.30.0.0/24'
}

export function networkCreateDraftErrors(
    draft: NetworkCreateDraft,
    existing: readonly string[] = []
): NetworkCreateDraftErrors {
    const errors: NetworkCreateDraftErrors = {}
    const name = networkNameProblem(draft.name, existing)
    if (name !== undefined) errors.name = name
    const subnet = networkSubnetProblem(draft.subnet)
    if (subnet !== undefined) errors.subnet = subnet
    return errors
}

export function createNetworkInputFromDraft(draft: NetworkCreateDraft) {
    if (Object.keys(networkCreateDraftErrors(draft)).length > 0) return null
    const subnet = draft.subnet.trim()
    return {
        name: draft.name.trim(),
        driver: draft.driver,
        ...(subnet === '' ? {} : { subnet }),
        internal: draft.internal,
        attachable: draft.attachable,
    }
}

/** Aliases typed as comma- or whitespace-separated names; duplicates and blanks dropped. */
export function parseNetworkAliases(text: string): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of text.split(/[\s,]+/u)) {
        const alias = raw.trim()
        if (alias === '' || seen.has(alias)) continue
        seen.add(alias)
        out.push(alias)
    }
    return out
}

export type NetworkRowAction = 'inspect' | 'connect' | 'disconnect' | 'remove'

/** Built-in networks can only be inspected; user networks get connect/disconnect/remove. */
export function networkRowActions(network: {
    readonly builtin: boolean
}): NetworkRowAction[] {
    return network.builtin
        ? ['inspect']
        : ['inspect', 'connect', 'disconnect', 'remove']
}
