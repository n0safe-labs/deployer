/** The audit form's raw filter fields. */
export interface AuditFilterInput {
    action: string
    actorId: string
    targetId: string
}

/**
 * The one filter payload the list and the export share.
 *
 * Blank fields are omitted rather than sent as `""`: the API treats a present
 * value as an exact match, so `action=` would filter on the empty action
 * instead of meaning "every action".
 */
export function auditFilters({ action, actorId, targetId }: AuditFilterInput) {
    return {
        ...(action === '' ? {} : { action }),
        ...(actorId === '' ? {} : { actorId }),
        ...(targetId === '' ? {} : { targetId }),
    }
}
