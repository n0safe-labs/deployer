'use client'

import { permissionsByResource } from './use-access-data'

import type { PermissionInfo } from './use-access-data'

/** The permissions of a role as a readable list, one short block per resource. */
export function PermissionList({
    permissions,
    info,
    empty = 'This role holds no permissions.',
}: {
    permissions: readonly string[]
    info: PermissionInfo
    empty?: string
}) {
    const groups = permissionsByResource(permissions)
    if (groups.length === 0)
        return <p className="text-muted-foreground text-sm">{empty}</p>
    return (
        <div className="space-y-3">
            {groups.map((group) => (
                <section
                    key={group.resource}
                    aria-label={info.resourceLabel(group.resource)}
                >
                    <h4 className="text-sm font-semibold">
                        {info.resourceLabel(group.resource)}
                    </h4>
                    <ul className="text-muted-foreground mt-1 space-y-0.5 text-sm">
                        {group.permissions.map((permission) => (
                            <li
                                key={permission}
                                title={
                                    info.description(permission) ?? undefined
                                }
                            >
                                {info.label(permission)}
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    )
}
