'use client'

import { PaneHeader } from '@/components/dashboard/panes'
import { Status } from '@/components/dashboard/status/Status'
import { Timeline } from '@/components/dashboard/timeline'
import { useNow } from '@/components/dashboard/use-now'
import { useDeployment } from '@/domains/deployment/hooks'
import { formatAbsolute, formatDuration } from '@/lib/format/time'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { AuthDashboardDeploymentsDeploymentId } from '@/routes'

import {
    deploymentDurationMs,
    deploymentStartedAt,
} from '../../../projects/_utils/workload'
import { runTimeline, shortRunId } from '../_utils/run'

/**
 * The secondary run (`?pane=deployment:<id>`).
 *
 * It reads its own row, so a pasted pane link does not depend on the primary
 * page having loaded the same list. The pane states one verdict and the phases
 * the run recorded, then links to the full record — it never restates the whole
 * run page inside half a screen.
 */
export function RunPane({ id, onClose }: { id: string; onClose: () => void }) {
    const query = useDeployment(id)
    const now = useNow()
    const run = query.data ?? null
    const status = run === null ? 'pending' : run.status

    return (
        <section
            aria-label={`Second run ${shortRunId(id)}`}
            className="space-y-3"
        >
            <PaneHeader
                title={
                    <span className="font-mono text-xs">{shortRunId(id)}</span>
                }
                onClose={onClose}
            />
            {query.isError ? (
                <p className="text-muted-foreground text-sm">
                    This run could not be loaded. {getErrorMessage(query.error)}
                </p>
            ) : run === null ? (
                <p className="text-muted-foreground text-sm">
                    {query.isPending
                        ? 'Loading this run…'
                        : 'No run with this id is available to you.'}
                </p>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Status model="deployment" value={status} />
                        <span className="text-muted-foreground text-xs tabular-nums">
                            {formatDuration(
                                deploymentDurationMs(run, status, now)
                            )}{' '}
                            · started {formatAbsolute(deploymentStartedAt(run))}
                        </span>
                    </div>
                    <Timeline
                        entries={runTimeline(run)}
                        label="Phases the second run recorded"
                    />
                    <AuthDashboardDeploymentsDeploymentId.Link
                        deploymentId={run.id}
                        className="focus-visible:ring-ring text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
                    >
                        Open this run
                    </AuthDashboardDeploymentsDeploymentId.Link>
                </>
            )}
        </section>
    )
}
