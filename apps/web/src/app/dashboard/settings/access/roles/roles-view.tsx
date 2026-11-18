'use client'

import { Search } from 'lucide-react'
import { useMemo } from 'react'
import { z } from 'zod'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { useRoleHolderCounts } from '@/domains/role/hooks'
import {
    useManagedRoles,
} from '@/domains/roles/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    AuthDashboardSettingsAccess,
    AuthDashboardSettingsAccessRolesNew,
} from '@/routes'

import { platformRoles } from '../_utils/roles'

import { CapabilityMatrix } from './_components/capability-matrix'

/** The capability matrix's name filter: view state in the URL, not in React. */
const rolesQuerySchema = z.object({ q: z.string().default('') })

function RolesContent() {
    const canWrite = useCan('role:write')
    const canListPeople = useCan('user:list')
    const managed = useManagedRoles()
    const [{ q: search }, setSearch] = useSafeQueryParamStatesFromZod(
        rolesQuerySchema,
        { history: 'replace' }
    )

    const roles = useMemo(
        () => platformRoles(managed.data?.data),
        [managed.data]
    )
    const names = useMemo(() => roles.map((role) => role.name), [roles])
    const { counts } = useRoleHolderCounts(names, {
        enabled: canListPeople,
    })

    return (
        <PageFrame
            template="list"
            eyebrow="Settings · Access"
            title="Roles"
            description="One matrix: every capability the platform declares, against every platform role the catalogue holds. A bar means the role grants it."
            actions={
                <div className="flex items-center gap-3">
                    <AuthDashboardSettingsAccess.Link className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4">
                        People
                    </AuthDashboardSettingsAccess.Link>
                    {canWrite ? (
                        <Button asChild>
                            <AuthDashboardSettingsAccessRolesNew.Link>
                                New role
                            </AuthDashboardSettingsAccessRolesNew.Link>
                        </Button>
                    ) : null}
                </div>
            }
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-sm tabular-nums">
                        {managed.data === undefined
                            ? 'Roles are loading.'
                            : `${String(roles.filter((role) => role.isSystem).length)} built-in · ${String(
                                  roles.filter((role) => !role.isSystem).length
                              )} custom`}
                    </p>
                    <div className="relative">
                        <Search
                            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
                            aria-hidden
                        />
                        <Input
                            type="search"
                            aria-label="Filter capabilities"
                            placeholder="Filter capabilities"
                            value={search}
                            className="h-8 w-56 pl-8"
                            onChange={(event) => {
                                setSearch({ q: event.target.value })
                            }}
                        />
                    </div>
                </div>

                {managed.isPending ? (
                    <DeferredLoading busy shape="table" rows={8} />
                ) : managed.isError ? (
                    <PageError
                        title="Could not load the role catalogue"
                        onRetry={() => {
                            void managed.refetch()
                        }}
                    />
                ) : roles.length === 0 ? (
                    <EmptyState
                        title="No platform roles"
                        reason="The catalogue answered no platform role, so there is no matrix to draw. Roles are seeded with the install; a custom role can be created here."
                        action={{
                            label: 'Create a role',
                            href: AuthDashboardSettingsAccessRolesNew(),
                            can: canWrite,
                        }}
                        docs="access"
                    />
                ) : (
                    <CapabilityMatrix
                        roles={roles}
                        holderCounts={counts}
                        canListPeople={canListPeople}
                        query={search}
                    />
                )}
            </div>
        </PageFrame>
    )
}

/**
 * Settings → Access → Roles.
 *
 * `role:read` is what the catalogue API checks. `New role` appears only with
 * `role:write`; the matrix itself is read-only and never gates by role name.
 */
export function RolesView() {
    const canRead = useCan('role:read')

    if (!canRead) {
        return (
            <PageFrame
                template="list"
                eyebrow="Settings · Access"
                title="Roles"
                description="Every capability the platform declares, against the roles it ships and the roles this deployment added."
            >
                <EmptyState
                    variant="denied"
                    capability="role:read"
                    reason="Reading the role catalogue is a platform-administration read."
                    action={{
                        label: 'Back to people',
                        href: AuthDashboardSettingsAccess(),
                    }}
                />
            </PageFrame>
        )
    }

    return <RolesContent />
}
