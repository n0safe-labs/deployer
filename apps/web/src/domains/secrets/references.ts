/**
 * Which services point at which secret reference (WEB-054).
 *
 * `authSecretRef` is a free string on a service's provider config and nothing
 * resolves it yet (PROJ-023 has no project/environment secret store). What the
 * UI can do honestly is show the references that exist and who depends on each,
 * so rotating or introducing one later has a blast radius.
 */
export interface ReferencedService {
    readonly id: string
    readonly name: string
    readonly projectId: string
    readonly providerId: string
    readonly reference: string
}

export interface SecretReferenceGroup {
    readonly reference: string
    readonly services: readonly ReferencedService[]
}

interface ServiceLike {
    readonly id: string
    readonly name: string
    readonly projectId: string
    readonly providerId: string
    readonly providerConfig?: { readonly authSecretRef?: string | null } | null
}

/** The stored value is `default` when a service never chose one. */
export function referenceOf(service: ServiceLike): string {
    const value = service.providerConfig?.authSecretRef
    return value === undefined || value === null || value.trim() === ''
        ? 'default'
        : value
}

/** Group services by reference, references in stable (alphabetical) order. */
export function collectSecretReferences(
    services: readonly ServiceLike[]
): SecretReferenceGroup[] {
    const groups = new Map<string, ReferencedService[]>()
    for (const service of services) {
        const reference = referenceOf(service)
        const list = groups.get(reference) ?? []
        list.push({
            id: service.id,
            name: service.name,
            projectId: service.projectId,
            providerId: service.providerId,
            reference,
        })
        groups.set(reference, list)
    }
    return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reference, members]) => ({
            reference,
            services: members.sort((a, b) => a.name.localeCompare(b.name)),
        }))
}
