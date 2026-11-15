'use client'

import {
    Table,
    TableBody,
    TableCaption,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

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
 * Two shapes:
 * - `RoleMatrix` — the whole table, for the team page and the invite dialog.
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
        <div className={cn('overflow-x-auto rounded-lg border', className)}>
            <Table>
                <TableCaption className="text-muted-foreground px-3 pb-3 text-left text-xs">
                    What each {scope} role grants. The API enforces the same
                    permissions — hiding a control is not the boundary.
                </TableCaption>
                <TableHeader>
                    <TableRow>
                        <TableHead scope="col">Role</TableHead>
                        <TableHead scope="col">Can do</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.map((row) => (
                        <TableRow
                            key={row.name}
                            data-active={row.name === highlight || undefined}
                            className="data-[active]:bg-muted/60"
                        >
                            <TableHead scope="row" className="align-top">
                                {row.label}
                            </TableHead>
                            <TableCell>
                                {row.description ? (
                                    <p>{row.description}</p>
                                ) : null}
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
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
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
