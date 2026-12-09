import type { RegistryKind, RegistryRow } from '@deployer/bff-contracts'

/**
 * Pure mappers from fleet's registry view to what the registries screen renders.
 *
 * Inputs are structural and dates accept `Date | string` for the settings mappers' reason: the
 * contract types a date as an ISO string, but a direct in-process call still hands over a `Date`.
 */
type DateLike = Date | string

function iso(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

/** The well-known image hosts, under fleet's normalized spelling. */
const KIND_BY_HOST: Readonly<Record<string, RegistryKind>> = {
    'docker.io': 'dockerhub',
    'ghcr.io': 'ghcr',
    'registry.gitlab.com': 'gitlab',
    'quay.io': 'quay',
}

/**
 * The screen's type for a credential, from the host fleet stores.
 *
 * Fleet keeps no type column and adding one would let the two disagree; the alias set is the
 * same one the source form already uses (`dockerhub`, `ghcr`, `gitlab`, `quay`, `custom`).
 */
export function kindOfHost(host: string): RegistryKind {
    return KIND_BY_HOST[host.trim().toLowerCase()] ?? 'custom'
}

export type RegistryLike = {
    id: string
    name: string
    host: string
    username: string
    isActive: boolean
    /** Forwarded when the credential read carries it; absent means unknown. */
    hasPassword?: boolean | undefined
    createdAt: DateLike
    updatedAt: DateLike
}

export function toRegistryRow(view: RegistryLike): RegistryRow {
    return {
        id: view.id,
        name: view.name,
        host: view.host,
        username: view.username,
        isActive: view.isActive,
        ...(view.hasPassword === undefined
            ? {}
            : { hasPassword: view.hasPassword }),
        kind: kindOfHost(view.host),
        createdAt: iso(view.createdAt),
        updatedAt: iso(view.updatedAt),
    }
}
