/**
 * PROJ-040: a stored config field that no consumer reads is refused at the
 * write boundary instead of being kept for a deploy that ignores it.
 *
 * Two service fields have no reader anywhere:
 *  - `resourceLimits.storage` is a per-service override no runner reads. Storage
 *    policies mount paths and enforce no size; the project's `defaultStorageLimit`
 *    is the service quota the storage preflight enforces (C07).
 *  - `traefikConfig` has neither a reader nor an editor. Routes are derived
 *    from `customDomains`; the per-service dynamic document was never wired.
 *
 * A stored value echoed back unchanged is tolerated: a form may still render
 * the field while it saves the rest of the page. Only a NEW or CHANGED value
 * is refused, so nothing new can be stored for a consumer that does not exist.
 */
export type RefusableServiceConfig = {
    readonly resourceLimits?: { readonly storage?: string | null } | null
    readonly traefikConfig?: unknown
    /** Sub-services are real rows written by the same create/update. */
    readonly children?: readonly RefusableServiceConfig[]
}

export function refusedServiceConfigFields(
    input: RefusableServiceConfig,
    /** The stored values an update is compared against; omit for a create. */
    stored: RefusableServiceConfig = {}
): string[] {
    const refused: string[] = []

    const storage = input.resourceLimits?.storage?.trim() ?? ''
    const storedStorage = stored.resourceLimits?.storage?.trim() ?? ''
    if (storage.length > 0 && storage !== storedStorage) {
        refused.push(
            'resourceLimits.storage: per-service storage overrides are not read; the project defaultStorageLimit is the enforced service quota (persistent volumes are PROJ-044); remove the value'
        )
    }

    if (input.traefikConfig !== undefined && input.traefikConfig !== null) {
        refused.push(
            'traefikConfig: no consumer reads it and no editor writes it; routes come from custom domains; remove the field'
        )
    }

    for (const child of input.children ?? []) {
        refused.push(...refusedServiceConfigFields(child))
    }

    return refused
}
