'use client'

import { RefreshCw } from 'lucide-react'

import {
    Button,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonCard,
    Stack,
} from '@deployer/ui/dashboard'

import { ScopeChip } from '@/domains/fleet/components/scope-chip'
import { useNetworkOverview } from '@/domains/network/hooks'
import {
    ExposurePanel,
    DoorsPanel,
    DnsSummary,
    HostnameCheckPanel,
    JoinPathsPanel,
    MeshPanel,
} from '@/domains/network/lanes/lane-panels'
import { LaneRegister } from '@/domains/network/lanes/lane-register'

/**
 * Network, the lanes: every way into the stack. One always-on loopback lane, one opt-in mesh lane
 * and one optional public edge that no node opens a port for.
 */
export default function NetworkPage() {
    const query = useNetworkOverview()
    const overview = query.data

    return (
        <PageFrame>
            <PageHeader
                title="Network"
                description="Every way into the stack: one always-on loopback lane, one opt-in mesh lane, and one optional public edge that no node opens a port for."
                meta={<ScopeChip />}
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={() => void query.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            {overview === undefined ? (
                query.isError ? (
                    <ReadError
                        what="the lanes"
                        onRetry={() => void query.refetch()}
                    />
                ) : (
                    <Stack gap={4}>
                        <SkeletonCard lines={4} />
                        <SkeletonCard lines={3} />
                    </Stack>
                )
            ) : overview.notChecked.includes('ingress') ? (
                <>
                    <NotChecked
                        sources={['the lanes']}
                        onRetry={() => void query.refetch()}
                    >
                        The lanes could not be read, so their state, the
                        exposure and the doors are not shown. Nothing below is a
                        statement that a lane is off.
                    </NotChecked>
                    <HostnameCheckPanel />
                </>
            ) : (
                <>
                    {query.isError ? (
                        <NotChecked
                            sources={['the latest lanes']}
                            onRetry={() => void query.refetch()}
                        >
                            The last refresh failed. What is shown may be out of
                            date.
                        </NotChecked>
                    ) : null}
                    <LaneRegister overview={overview} />
                    <ExposurePanel overview={overview} />
                    <DoorsPanel overview={overview} />
                    <MeshPanel overview={overview} />
                    <DnsSummary overview={overview} />
                    <JoinPathsPanel overview={overview} />
                    <HostnameCheckPanel />
                </>
            )}
        </PageFrame>
    )
}
