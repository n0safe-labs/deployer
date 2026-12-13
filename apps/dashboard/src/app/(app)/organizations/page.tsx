'use client'

import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'

import type { OrganizationSummary } from '@deployer/bff-contracts/modules/organizations'
import {
    Button,
    DataTable,
    EmptyState,
    ReadError,
    StatusMark,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { organizationRoleLabel } from '@/domains/organizations/format'
import {
    useOrganizationsContext,
    useSwitchOrganization,
} from '@/domains/organizations/hooks'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { CreateOrganizationSheet } from './_components/create-organization-sheet'

const OVERVIEW = { create: param.bool(false) }

function memberCount(value: number | null) {
    return value === null ? (
        <span className="text-muted-foreground">Not counted</span>
    ) : (
        <span className="tabular-nums">{value}</span>
    )
}

export default function OrganizationsOverviewPage() {
    const router = useRouter()
    const { state, set } = useUrlState(OVERVIEW)
    const query = useOrganizationsContext()
    const data = query.data
    const switching = useSwitchOrganization(() => {
        // The cache and cookie moved in the hook; re-render the route under the new tenant.
        router.refresh()
    })

    const activeId = data?.activeOrganizationId ?? null
    const rows = data?.organizations ?? []

    const createButton = (
        <Button
            variant="primary"
            iconStart={<Plus aria-hidden />}
            onClick={() => {
                set({ create: true })
            }}
        >
            Create organization
        </Button>
    )

    function actionsFor(row: OrganizationSummary): readonly ActionMenuItem[] {
        if (row.id === activeId || switching.pending) return []
        return [
            {
                label: 'Switch to this organization',
                onSelect: () => {
                    switching.mutate({
                        params: { organizationId: row.id },
                        query: undefined,
                        body: undefined,
                        headers: undefined,
                    })
                },
            },
        ]
    }

    return (
        <>
            <DataTable
                caption="Your organizations"
                rows={rows}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Organization',
                        primary: true,
                        cell: (row) => row.name,
                    },
                    {
                        id: 'slug',
                        header: 'Slug',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="text-muted-foreground font-mono text-xs">
                                {row.slug}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Your role',
                        cell: (row) =>
                            row.roleLabel || organizationRoleLabel(row.role),
                    },
                    {
                        id: 'members',
                        header: 'Members',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => memberCount(row.memberCount),
                    },
                    {
                        id: 'active',
                        header: 'This session',
                        hideBelow: 'sm',
                        cell: (row) =>
                            row.id === activeId ? (
                                <StatusMark tone="live" word="Active" />
                            ) : (
                                <span className="text-muted-foreground">—</span>
                            ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        {createButton}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && data === undefined ? (
                        <ReadError
                            what="your organizations"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No organizations yet"
                        hint="An organization holds projects, members and invitations. Creating one makes you its owner."
                        action={createButton}
                    />
                }
                rowActions={actionsFor}
                rowActionsLabel={(row) => `Actions for ${row.name}`}
                footer={
                    rows.length > 0 ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            Switching changes the tenant every screen reads
                            from. Data cached from the previous organization is
                            discarded.
                        </p>
                    ) : undefined
                }
            />
            <CreateOrganizationSheet
                open={state.create}
                onClose={() => {
                    set({ create: false })
                }}
            />
        </>
    )
}
