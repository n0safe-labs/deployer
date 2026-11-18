'use client'

import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { EmptyState } from '@/components/dashboard'
import type { ManagedRole } from '@/domains/roles/hooks'

import {
    PERMISSION_GROUPS,
    RISK,
    type PermissionGroup,
} from '../_utils/permissions'
import { roleBySlug, roleLabel } from '../_utils/roles'


function Group({
    group,
    granted,
}: {
    group: PermissionGroup
    granted: ReadonlySet<string>
}) {
    const rows = group.rows.filter((row) => granted.has(row.key))
    if (rows.length === 0) return null
    return (
        <div className="space-y-1">
            <h3 className="text-muted-foreground text-[11px] font-medium tracking-[0.14em] uppercase">
                {group.label}
            </h3>
            <ul className="border-border/60 divide-border/60 divide-y border-t">
                {rows.map((row) => {
                    const risk = RISK[row.risk]
                    return (
                        <li
                            key={row.key}
                            className="flex items-start justify-between gap-4 py-2"
                        >
                            <div className="min-w-0">
                                <p className="text-sm">{row.label}</p>
                                <p className="text-muted-foreground max-w-prose text-sm">
                                    {row.description}
                                </p>
                            </div>
                            <span className="flex shrink-0 items-center gap-1.5 text-xs">
                                <span
                                    aria-hidden
                                    className={`size-1.5 rounded-full ${risk.dot}`}
                                />
                                <span className="text-muted-foreground">
                                    {risk.word}
                                </span>
                            </span>
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}

/**
 * What this person's platform role grants, by resource.
 *
 * The set is the catalogue row's `permissions` — the same list the API's gate
 * reads — not `capabilitiesOfRole(name)`. A custom role therefore resolves to
 * its real grants, which is the defect this page exists to close.
 */
export function PlatformAccess({
    roleSlug,
    roles,
    canReadRoles,
    loading,
}: {
    roleSlug: string | undefined
    roles: readonly ManagedRole[] | undefined
    canReadRoles: boolean
    loading: boolean
}) {
    const role = roleBySlug(roles, roleSlug)
    const granted = new Set(role?.permissions ?? [])

    return (
        <section aria-labelledby="platform-access" className="space-y-3">
            <div>
                <h2 id="platform-access" className="text-lg font-semibold">
                    Platform access
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {role === undefined
                        ? roleLabel(roles, roleSlug)
                        : `${role.label} — ${role.description ?? 'no description in the catalogue.'}`}
                </p>
            </div>

            {!canReadRoles ? (
                <p className="text-muted-foreground max-w-prose text-sm">
                    The role catalogue needs the <code>role:read</code>{' '}
                    capability. Without it the role name is shown, but its
                    grants cannot be resolved here.
                </p>
            ) : loading ? (
                <div className="space-y-2">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-16 w-full" />
                </div>
            ) : roleSlug === undefined || roleSlug === '' ? (
                <EmptyState
                    title="No platform role"
                    reason="This account holds no platform grant. It can still hold project access."
                    compact
                />
            ) : role === undefined ? (
                <p className="text-muted-foreground max-w-prose text-sm">
                    The role <code className="font-mono">{roleSlug}</code> is
                    not in the catalogue this account can read. Its grants
                    cannot be shown.
                </p>
            ) : granted.size === 0 ? (
                <p className="text-muted-foreground text-sm">
                    This role grants no capability.
                </p>
            ) : (
                <div className="space-y-5">
                    {PERMISSION_GROUPS.map((group) => (
                        <Group
                            key={group.resource}
                            group={group}
                            granted={granted}
                        />
                    ))}
                </div>
            )}
        </section>
    )
}
