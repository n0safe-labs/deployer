import { Panel, StatusMark } from '@deployer/ui/dashboard'

import {
    regionTone,
    type RegionCoverageGroup,
} from '@/domains/fleet/models/regions-model'

/**
 * Region coverage, as data. The caller passes the groups it derived from the
 * fleet read; this component never fetches and never holds state.
 *
 * `unassigned` is a visible row, not a hidden remainder: a node with no region
 * cannot receive a region-pinned workload, and that fact belongs on the screen.
 */
export function RegionCoveragePanel({
    coverage,
}: {
    coverage: readonly RegionCoverageGroup[]
}) {
    return (
        <Panel
            title="Region coverage"
            description="Nodes grouped by their `deployer.region` label, with health and scheduling."
            padded
        >
            {coverage.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No nodes were read, so no region coverage is known.
                </p>
            ) : (
                <ul className="space-y-3">
                    {coverage.map((group) => (
                        <li
                            key={group.region}
                            className="flex flex-wrap items-center justify-between gap-2"
                        >
                            <div className="flex min-w-0 items-center gap-2">
                                <StatusMark
                                    tone={regionTone(group.region)}
                                    word={
                                        group.unassigned
                                            ? 'Unassigned'
                                            : group.region
                                    }
                                />
                                <span className="text-muted-foreground text-xs">
                                    {group.total}{' '}
                                    {group.total === 1 ? 'node' : 'nodes'}
                                </span>
                            </div>
                            <span className="text-muted-foreground text-xs">
                                {group.healthy} healthy · {group.schedulable}{' '}
                                schedulable
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}
