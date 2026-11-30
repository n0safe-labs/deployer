'use client'

import { RefreshCw } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { RedeployReport } from '../../_utils/redeploy-needed'

/**
 * "Redeploy needed" chip. Renders nothing when the report has no evidence —
 * an absent badge is the honest answer, not a grey one.
 */
export function RedeployNeededBadge({ report }: { report: RedeployReport }) {
    if (!report.needed) return null
    return (
        <Badge
            variant="outline"
            className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
            title={report.reason}
        >
            <RefreshCw aria-hidden className="size-4" />
            Redeploy needed
        </Badge>
    )
}
