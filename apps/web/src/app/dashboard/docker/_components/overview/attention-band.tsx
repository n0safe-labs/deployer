'use client'


import { Status } from '@/components/dashboard/status/Status'
import { cn } from '@/lib/utils'
import { AuthDashboardDockerContainers } from '@/routes'

import { Band } from './band'

import type { AttentionRow } from '../../_utils/overview'

const TONE_CLASS: Record<AttentionRow['tone'], string> = {
    err: 'text-status-danger',
    warn: 'text-status-pending',
}

/**
 * Band 3 — the containers that will page someone tonight, worst first, from
 * fields the contract already carries (health, status, restart count, owner).
 * Rows link to the filtered list; the detail route is the container page's own.
 */
export function AttentionBand({ rows }: { rows: readonly AttentionRow[] }) {
    return (
        <Band
            title="Needs attention"
            meta={
                rows.length === 0
                    ? 'Nothing flagged'
                    : `${String(rows.length)} flagged`
            }
            action={
                <AuthDashboardDockerContainers.Link className="font-medium underline underline-offset-4">
                    All containers
                </AuthDashboardDockerContainers.Link>
            }
        >
            {rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No container on this engine is dead, unhealthy, restarting
                    or stopped while owned by a deployment.
                </p>
            ) : (
                <ul className="divide-border/60 divide-y">
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
                        >
                            <Status
                                model="container"
                                value={row.status}
                                form="inline"
                                size="sm"
                                className="w-28 shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                                {row.name}
                            </span>
                            <span
                                className={cn(
                                    'text-xs',
                                    TONE_CLASS[row.tone]
                                )}
                            >
                                {row.reason}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Band>
    )
}
