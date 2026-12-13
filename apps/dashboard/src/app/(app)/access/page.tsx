'use client'

import {
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { useAccessOverview } from '@/domains/access/hooks'
import { AppLink } from '@/lib/nav/app-link'

import { StepUpNotice } from './_components/step-up'

import type { ReactNode } from 'react'
import { AccessInvitations, AccessRoles, AccessUsers } from '@/routes'

function Count({ value }: { value: number | null }): ReactNode {
    return value === null ? (
        <span className="text-muted-foreground">Not counted</span>
    ) : (
        <span className="tabular-nums">{String(value)}</span>
    )
}

export default function AccessOverviewPage() {
    const query = useAccessOverview()
    const data = query.data

    if (query.isPending) {
        return <SkeletonRows rows={4} />
    }
    if (query.isError && !data) {
        return (
            <Panel>
                <ReadError
                    what="the access overview"
                    onRetry={() => void query.refetch()}
                />
            </Panel>
        )
    }
    if (!data) return null

    const link = (href: string, label: ReactNode) => (
        <AppLink
            href={href}
            className="text-primary font-medium hover:underline"
        >
            {label}
        </AppLink>
    )

    return (
        <>
            <StepUpNotice />
            <Panel
                title="Review"
                description="Counts that tell you whether access is still what you think it is. A count that could not be read says so; it is not zero."
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'People',
                            value:
                                data.counts.accounts === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(AccessUsers(), data.counts.accounts)
                                ),
                        },
                        {
                            label: 'Super admins',
                            value:
                                data.counts.superAdmins === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(
                                        AccessUsers(undefined, {
                                            role: 'superAdmin',
                                        }),
                                        data.counts.superAdmins
                                    )
                                ),
                        },
                        {
                            label: 'Admins',
                            value:
                                data.counts.admins === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(
                                        AccessUsers(undefined, {
                                            role: 'admin',
                                        }),
                                        data.counts.admins
                                    )
                                ),
                        },
                        {
                            label: 'Suspended people',
                            value:
                                data.counts.suspended === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(
                                        AccessUsers(undefined, {
                                            status: 'suspended',
                                        }),
                                        data.counts.suspended
                                    )
                                ),
                        },
                        {
                            label: 'Pending invitations',
                            value:
                                data.counts.pendingInvitations === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(
                                        AccessInvitations(),
                                        data.counts.pendingInvitations
                                    )
                                ),
                        },
                        {
                            label: 'Platform roles',
                            value:
                                data.counts.platformRoles === null ? (
                                    <Count value={null} />
                                ) : (
                                    link(
                                        AccessRoles(),
                                        data.counts.platformRoles
                                    )
                                ),
                        },
                    ]}
                />
                <p className="text-muted-foreground mt-4 max-w-prose">
                    Project membership across the fleet is not shown: the
                    platform has no read that lists a person’s projects, and a
                    count built from the projects you share would understate it.
                </p>
            </Panel>
            <Panel title="Your access" padded>
                <KeyValueList
                    items={[
                        { label: 'Role', value: data.viewer.role ?? undefined },
                        {
                            label: 'Rank',
                            value:
                                data.viewer.rank === null
                                    ? 'Not checked'
                                    : String(data.viewer.rank),
                        },
                        {
                            label: 'Capabilities',
                            value: String(data.viewer.capabilities.length),
                        },
                    ]}
                />
            </Panel>
        </>
    )
}
