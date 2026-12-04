import type { ConfigPlan, PlanEntry, PlanField } from './plan'

function formatValue(value: unknown): string {
    if (value === null || value === undefined) return '(unset)'
    if (typeof value === 'string') {
        const rendered = JSON.stringify(value)
        return rendered.length > 160 ? `${rendered.slice(0, 157)}...` : rendered
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    const rendered = JSON.stringify(value)
    return rendered.length > 160 ? `${rendered.slice(0, 157)}...` : rendered
}

function formatField(field: PlanField): string {
    const marker = field.secret === true ? ' (secret, value redacted)' : ''
    return `    ${field.path}: ${formatValue(field.from)} -> ${formatValue(field.to)}${marker}`
}

function label(entry: PlanEntry): string {
    switch (entry.action) {
        case 'create':
            return `CREATE ${entry.path} ${entry.name}`
        case 'update':
            return `UPDATE ${entry.path} ${entry.name}`
        case 'no-op':
            return `NO-OP ${entry.path} ${entry.name}`
        case 'delete-candidate':
            return `DELETE-CANDIDATE ${entry.path} ${entry.name}`
    }
}

/**
 * Human-readable plan. Values are already redacted by `planConfig`, so this
 * function can never re-introduce a secret from the file or the API.
 */
export function renderPlan(plan: ConfigPlan): string {
    const lines: string[] = [
        `Plan for ${plan.metadataName}${plan.environment === null ? '' : ` (environment ${plan.environment})`}`,
        `${String(plan.summary.create)} to create, ${String(plan.summary.update)} to update, ${String(plan.summary.noOp)} unchanged, ${String(plan.summary.deleteCandidate)} delete candidate(s), ${String(plan.summary.blocked)} blocked`,
    ]
    if (plan.entries.length === 0) {
        lines.push('No entities in the file.')
        return lines.join('\n')
    }
    for (const entry of plan.entries) {
        lines.push(label(entry))
        for (const field of entry.fields) lines.push(formatField(field))
        for (const reason of entry.blocked) lines.push(`    blocked: ${reason}`)
    }
    return lines.join('\n')
}

export function planHasChanges(plan: ConfigPlan): boolean {
    return plan.summary.create > 0 || plan.summary.update > 0
}
