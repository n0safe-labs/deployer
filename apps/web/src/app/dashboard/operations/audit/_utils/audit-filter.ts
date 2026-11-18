/** The audit toolbar's fields, before blanks are dropped. */
export interface AuditFilterInput {
    readonly q?: string
    readonly action?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly from?: string
    readonly to?: string
}

/**
 * The one filter payload the list and the export share.
 *
 * Blank fields are omitted rather than sent as `": ""`: the contract treats a
 * present value as an exact match, so `action=` would filter on the empty
 * action instead of meaning "every action".
 *
 * The toolbar's date inputs are `YYYY-MM-DD`; the contract's range is inclusive
 * instants, so the day is widened to its bounds in UTC. `from`/`to` already
 * carrying a time are passed through untouched.
 */
export interface AuditQueryFilters {
    readonly q?: string
    readonly action?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly from?: string
    readonly to?: string
}

function dayBound(value: string, bound: 'start' | 'end'): string {
    if (value === '' || value.includes('T')) return value
    return `${value}T${bound === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`
}

function present(value: string | undefined): string | undefined {
    return value === undefined || value.trim() === '' ? undefined : value.trim()
}

export function auditFilters(input: AuditFilterInput): AuditQueryFilters {
    const q = present(input.q)
    const action = present(input.action)
    const actorId = present(input.actorId)
    const targetId = present(input.targetId)
    const from = present(input.from)
    const to = present(input.to)
    return {
        ...(q === undefined ? {} : { q }),
        ...(action === undefined ? {} : { action }),
        ...(actorId === undefined ? {} : { actorId }),
        ...(targetId === undefined ? {} : { targetId }),
        ...(from === undefined ? {} : { from: dayBound(from, 'start') }),
        ...(to === undefined ? {} : { to: dayBound(to, 'end') }),
    }
}
