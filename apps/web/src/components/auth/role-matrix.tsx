'use client'

import { useRoles, type RoleScope } from '@/domains/role/hooks'
import {
    roleMatrixRows,
    roleSummary,
    type RoleLike,
} from '@/lib/access/role-matrix'
import { cn } from '@/lib/utils'

/**
 * What each role of a scope can do, read from the server's role catalogue
 * (`GET /roles`) and the `PERMISSIONS` descriptions the API enforces.
 *
 * Rendered as a description list, not a table: each row is one term (the role)
 * and its definition (what it grants), so there is no second column and no
 * column budget to spend (`wave-4/21-tables.md` §3).
 *
 * Two shapes:
 * - `RoleMatrix` — the whole list, for the team page and the invite dialog.
 * - `RoleDescription` — the one-line description of the role a picker currently
 *   holds, for the live "this person will be able to …" sentence.
 */
export function RoleMatrix({
    scope = 'project',
    highlight,
    className,
}: {
    scope?: RoleScope
    /** Row to emphasise (the role currently selected in the picker). */
    highlight?: string
    className?: string
}) {
    const query = useRoles(scope)
    const roles = query.data?.data ?? []
    if (query.isLoading) {
        return (
            <p className={cn('text-muted-foreground text-sm', className)}>
                Loading roles…
            </p>
        )
    }
    const rows = roleMatrixRows(roles)
    if (rows.length === 0) return null
    return (
        <div className={cn('rounded-lg border', className)}>
            <p className="text-muted-foreground px-3 pt-3 pb-2 text-left text-xs">
                What each {scope} role grants. The API enforces the same
                permissions — hiding a control is not the boundary.
            </p>
            <dl>
                {rows.map((row) => (
                    <div
                        key={row.name}
                        data-active={row.name === highlight || undefined}
                        className="border-t px-3 py-2 data-[active]:bg-muted/60"
                    >
                        <dt className="font-medium">{row.label}</dt>
                        <dd>
                            {row.description ? <p>{row.description}</p> : null}
                            {row.capabilities.length > 0 ? (
                                <details className="mt-1">
                                    <summary className="text-muted-foreground cursor-pointer text-xs">
                                        {row.capabilities.length}{' '}
                                        {row.capabilities.length === 1
                                            ? 'permission'
                                            : 'permissions'}
                                    </summary>
                                    <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4 text-xs">
                                        {row.capabilities.map((c) => (
                                            <li key={c}>{c}</li>
                                        ))}
                                    </ul>
                                </details>
                            ) : null}
                        </dd>
                    </div>
                ))}
            </dl>
        </div>
    )
}

/** The selected role's description, or nothing while the catalogue has no such role. */
export function RoleDescription({
    role,
    scope = 'project',
    className,
}: {
    role: string
    scope?: RoleScope
    className?: string
}) {
    const query = useRoles(scope)
    const match: RoleLike | undefined = query.data?.data.find(
        (r) => r.name === role
    )
    if (query.isLoading) {
        return (
            <p className={cn('text-muted-foreground text-sm', className)}>
                Loading role description…
            </p>
        )
    }
    const summary = roleSummary(match)
    if (!summary) return null
    return (
        <p className={cn('text-muted-foreground text-sm', className)}>
            {summary}
        </p>
    )
}
