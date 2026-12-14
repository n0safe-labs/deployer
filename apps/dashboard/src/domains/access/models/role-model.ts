/**
 * Pure view-model rules for the role editor and the assignment panel (`FEAT-112`).
 *
 * No React and no server call, so the scope labels, the matrix rows and the refusal wording are
 * unit-tested without a browser. The SERVER stays the authority: a permission's `scopes` and
 * `grantable` fields arrive from the BFF and this module only renders them.
 */

export type RoleScope = 'global' | 'project' | 'group' | 'environment' | 'node'

/**
 * The scopes the editor's picker offers. It mirrors the server's `/access/roles/scope-options`,
 * which lists projects, environments and nodes only: a `group` role is managed from the group's
 * Access tab, not here, so the picker does not offer it.
 */
export const ROLE_SCOPES: readonly RoleScope[] = [
    'global',
    'project',
    'environment',
    'node',
]

export const ROLE_SCOPE_LABELS: Readonly<Record<RoleScope, string>> = {
    global: 'Global',
    project: 'Project',
    group: 'Group',
    environment: 'Environment',
    node: 'Node',
}

/**
 * Where a role started from, in past-tense provenance words.
 *
 * `template` is the slug recorded at creation; the role's permissions are the resolved set and
 * are never re-derived from it. `null` (or blank) for a role nobody started from a template.
 */
export function roleTemplateLabel(template: string | null): string | null {
    if (template === null || template.trim() === '') return null
    return `Started from ${template}`
}

export function roleScopeLabel(scope: string): string {
    switch (scope) {
        case 'global':
        case 'project':
        case 'group':
        case 'environment':
        case 'node':
            return ROLE_SCOPE_LABELS[scope]
        default:
            return scope
    }
}

/** Global roles apply everywhere; every resource scope, group included, needs one resource. */
export function scopeNeedsResource(scope: RoleScope): boolean {
    return scope !== 'global'
}

export interface ScopeOption {
    id: string
    label: string
    scope: 'project' | 'environment' | 'node'
    parentId: string | null
}

/** The choices a scope picker may offer. Global has none. */
export function optionsForScope(
    scope: RoleScope,
    options: readonly ScopeOption[]
): ScopeOption[] {
    return scope === 'global'
        ? []
        : options.filter((option) => option.scope === scope)
}

/** "project: Acme" for a table cell; the id when the option was not read. */
export function describeScope(
    scope: string,
    scopeId: string | null,
    options: readonly ScopeOption[]
): string {
    const label = roleScopeLabel(scope)
    if (scope === 'global' || scopeId === null) return label
    const option = options.find((entry) => entry.id === scopeId)
    return `${label}: ${option?.label ?? scopeId}`
}

/**
 * Why a role cannot be assigned at a scope, or `null` when it can.
 *
 * The server re-checks this; the editor uses it to disable "Assign" with a sentence rather than
 * sending a request that will be refused.
 */
export function assignmentMismatch(input: {
    roleScope: string
    roleResourceId: string | null
    scope: RoleScope
    scopeId: string | null
}): string | null {
    if (input.roleScope !== input.scope) {
        return `This role is ${roleScopeLabel(input.roleScope).toLowerCase()}-scoped; choose a ${roleScopeLabel(input.roleScope).toLowerCase()} resource.`
    }
    if (scopeNeedsResource(input.scope) && input.scopeId === null) {
        return `Choose the ${roleScopeLabel(input.scope).toLowerCase()} this grant applies to.`
    }
    if (
        input.roleResourceId !== null &&
        input.roleResourceId !== input.scopeId
    ) {
        return 'This role is bound to one resource; choose that one.'
    }
    return null
}

/** A permission entry as the catalogue ships it. */
export interface PermissionEntry {
    key: string
    label: string
    description: string
    grantable: boolean
    scopes: readonly string[]
    risk: string
}

export interface PermissionGroup {
    resource: string
    label: string
    permissions: readonly PermissionEntry[]
}

export interface MatrixRow {
    key: string
    label: string
    group: string
    description: string
    risk: string
    grantable: boolean
    scopes: readonly string[]
}

/** The permission matrix, flattened and filtered, in catalogue order. */
export function matrixRows(
    catalog: readonly PermissionGroup[],
    query = ''
): MatrixRow[] {
    const needle = query.trim().toLowerCase()
    return catalog
        .flatMap((group) =>
            group.permissions.map((entry) => ({
                key: entry.key,
                label: entry.label,
                group: group.label,
                description: entry.description,
                risk: entry.risk,
                grantable: entry.grantable,
                scopes: entry.scopes,
            }))
        )
        .filter(
            (row) =>
                needle === '' ||
                row.key.toLowerCase().includes(needle) ||
                row.label.toLowerCase().includes(needle) ||
                row.description.toLowerCase().includes(needle)
        )
}

/** Whether a permission may be put on a role at this scope. */
export function permissionAllowedAtScope(
    row: Pick<MatrixRow, 'scopes'>,
    scope: RoleScope
): boolean {
    return row.scopes.includes(scope)
}

/**
 * A permission that was selected before the scope changed may now be illegal. The editor keeps
 * the selection visible (so the operator sees what changed) and submits every key; the server
 * refuses. This returns the ones to explain before that request.
 */
export function illegalSelection(
    catalog: readonly PermissionGroup[],
    selected: ReadonlySet<string>,
    scope: RoleScope
): MatrixRow[] {
    return matrixRows(catalog).filter(
        (row) => selected.has(row.key) && !permissionAllowedAtScope(row, scope)
    )
}

/** The effective set split the preview renders: built-in, custom, denied. */
export function effectiveBuckets(input: {
    builtIn: readonly string[]
    custom: readonly string[]
    denied: readonly string[]
}): {
    builtIn: string[]
    custom: string[]
    denied: string[]
    total: number
} {
    return {
        builtIn: [...input.builtIn].sort(),
        custom: [...input.custom].sort(),
        denied: [...input.denied].sort(),
        total: new Set([...input.builtIn, ...input.custom]).size,
    }
}

/**
 * The one sentence a refusal shows. The server's domain errors carry a public message; an
 * unknown shape falls back to a neutral sentence rather than "[object Object]".
 */
export function refusalExplanation(error: unknown): string {
    if (error === null || error === undefined) return ''
    if (typeof error === 'string') return error
    if (typeof error === 'object') {
        const message: unknown = Reflect.get(error, 'message')
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
        const data: unknown = Reflect.get(error, 'data')
        if (data !== null && typeof data === 'object') {
            const detail: unknown = Reflect.get(data, 'message')
            if (typeof detail === 'string') return detail
        }
    }
    return 'The server refused this change.'
}

/** Same set, order-free: what "did anything change?" compares. */
export function samePermissionSet(
    left: ReadonlySet<string>,
    right: readonly string[]
): boolean {
    return left.size === right.length && right.every((key) => left.has(key))
}
