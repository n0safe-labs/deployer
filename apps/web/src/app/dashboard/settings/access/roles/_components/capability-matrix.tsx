'use client'

import { Fragment } from 'react'

import type { ManagedRole } from '@/domains/roles/hooks'
import { AuthDashboardSettingsAccess, AuthDashboardSettingsAccessRolesRoleId } from '@/routes'

import {
    PERMISSION_GROUPS,
    type PermissionGroup,
} from '../../_utils/permissions'


function holderCell(
    role: ManagedRole,
    count: number | undefined,
    canListPeople: boolean
) {
    if (!canListPeople || count === undefined) {
        return <span className="text-muted-foreground tabular-nums">—</span>
    }
    return (
        <AuthDashboardSettingsAccess.Link
            search={{ role: role.name }}
            className="text-muted-foreground hover:text-foreground tabular-nums underline underline-offset-4"
            title={`People holding ${role.label}`}
        >
            {String(count)}
        </AuthDashboardSettingsAccess.Link>
    )
}

function matches(group: PermissionGroup, query: string): PermissionGroup | null {
    const needle = query.trim().toLowerCase()
    if (needle === '') return group
    const rows = group.rows.filter(
        (row) =>
            row.key.toLowerCase().includes(needle) ||
            row.label.toLowerCase().includes(needle) ||
            row.description.toLowerCase().includes(needle)
    )
    return rows.length === 0 ? null : { ...group, rows }
}

/**
 * The permission matrix. Rows are `PERMISSIONS` grouped by resource; columns
 * are the catalogue's platform roles, strongest first. A granted cell is a 2 px
 * bar, an empty cell is empty space with a screen-reader word — never `×`.
 *
 * The first column and the header are pinned; there is no column budget because
 * a matrix's width is its role list, not a table's column preferences.
 */
export function CapabilityMatrix({
    roles,
    holderCounts,
    canListPeople,
    query,
}: {
    roles: readonly ManagedRole[]
    holderCounts: Readonly<Record<string, number | undefined>>
    canListPeople: boolean
    query: string
}) {
    const groups = PERMISSION_GROUPS.map((group) => matches(group, query)).filter(
        (group): group is PermissionGroup => group !== null
    )

    if (groups.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                No capability matches “{query}”.
            </p>
        )
    }

    return (
        <div
            role="region"
            aria-label="Platform capabilities by role (scrolls horizontally)"
            tabIndex={0}
            className="border-border/60 focus-visible:outline-ring max-h-[70dvh] overflow-auto rounded-xl border focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            <table className="w-full border-collapse text-sm">
                <caption className="sr-only">
                    Platform capabilities by role. A bar means the role grants
                    the capability; an empty cell means it does not.
                </caption>
                <thead className="bg-background sticky top-0 z-20">
                    <tr>
                        <th
                            scope="col"
                            className="border-border/60 bg-background sticky left-0 z-30 min-w-56 border-r border-b px-3 py-2 text-left font-medium"
                        >
                            Capability
                        </th>
                        {roles.map((role) => (
                            <th
                                key={role.id}
                                scope="col"
                                className="border-border/60 min-w-28 border-b px-2 py-2 text-left align-bottom font-medium"
                            >
                                <span className="block">
                                    <AuthDashboardSettingsAccessRolesRoleId.Link
                                        roleId={role.id}
                                        className="underline-offset-4 hover:underline"
                                    >
                                        {role.label}
                                    </AuthDashboardSettingsAccessRolesRoleId.Link>
                                </span>
                                <span className="text-muted-foreground block text-[11px] font-normal">
                                    {role.isSystem ? 'Built-in' : 'Custom'}
                                </span>
                                <span className="text-muted-foreground block text-[11px] font-normal tabular-nums">
                                    {holderCell(
                                        role,
                                        holderCounts[role.name],
                                        canListPeople
                                    )}{' '}
                                    {holderCounts[role.name] === 1
                                        ? 'person'
                                        : 'people'}
                                </span>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {groups.map((group) => (
                        <Fragment key={group.resource}>
                            <tr>
                                <th
                                    scope="colgroup"
                                    colSpan={roles.length + 1}
                                    className="border-border/60 bg-muted/40 border-b px-3 py-1.5 text-left text-[11px] font-medium tracking-[0.12em] uppercase"
                                >
                                    {group.label}
                                </th>
                            </tr>
                            {group.rows.map((row) => (
                                <tr key={row.key}>
                                    <th
                                        scope="row"
                                        className="border-border/60 bg-background sticky left-0 z-10 border-r border-b px-3 py-2 text-left font-normal"
                                    >
                                        <span className="block">
                                            {row.label}
                                        </span>
                                        <span className="text-muted-foreground block font-mono text-[11px]">
                                            {row.key}
                                        </span>
                                    </th>
                                    {roles.map((role) => {
                                        const granted = role.permissions.includes(
                                            row.key
                                        )
                                        return (
                                            <td
                                                key={role.id}
                                                className="border-border/60 border-b px-2 py-2 text-center"
                                            >
                                                <span
                                                    aria-hidden
                                                    className={
                                                        granted
                                                            ? 'bg-foreground mx-auto block h-0.5 w-5 rounded'
                                                            : 'mx-auto block h-0.5 w-5'
                                                    }
                                                />
                                                <span className="sr-only">
                                                    {granted
                                                        ? 'Granted'
                                                        : 'Not granted'}
                                                </span>
                                            </td>
                                        )
                                    })}
                                </tr>
                            ))}
                        </Fragment>
                    ))}
                </tbody>
            </table>
        </div>
    )
}
