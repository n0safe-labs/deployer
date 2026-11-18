'use client'

import { ScrollText, Shield } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import {
    DockerFlowTabGroup,
    type DockerFlowTabItem,
} from './docker-flow-tab-group'

/** A scan has two observable stages: what the scanners printed, what they found. */
export type DockerImageSecurityFlowStage = 'logs' | 'results'

interface DockerImageSecurityFlowProps {
    activeStage: DockerImageSecurityFlowStage
    onStageChange: (stage: DockerImageSecurityFlowStage) => void
    logsCount: number
    resultsCount: number
    logsContent: ReactNode
    resultsContent: ReactNode
}

/**
 * The scan's two panes. There is no "pulling" stage: the scanner images are
 * pulled server-side and the stream only reports log lines, so a progress bar
 * here would be invented. Those lines are in the log pane, in order.
 */
export function DockerImageSecurityFlow({
    activeStage,
    onStageChange,
    logsCount,
    resultsCount,
    logsContent,
    resultsContent,
}: DockerImageSecurityFlowProps) {
    const tabs = useMemo<
        readonly DockerFlowTabItem<DockerImageSecurityFlowStage>[]
    >(
        () => [
            {
                value: 'logs',
                label: 'Logs',
                icon: ScrollText,
                badge: (
                    <Badge variant="outline" className="h-5 px-1 text-xs">
                        {logsCount}
                    </Badge>
                ),
            },
            {
                value: 'results',
                label: 'Results',
                icon: Shield,
                badge: (
                    <Badge variant="outline" className="h-5 px-1 text-xs">
                        {resultsCount}
                    </Badge>
                ),
            },
        ],
        [logsCount, resultsCount]
    )

    return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DockerFlowTabGroup
                tabs={tabs}
                activeTab={activeStage}
                onTabChange={onStageChange}
            />

            <div className="min-h-0 flex-1 overflow-hidden pt-2">
                <div
                    className={`h-full ${activeStage === 'logs' ? 'block' : 'hidden'}`}
                >
                    {logsContent}
                </div>
                <div
                    className={`h-full ${activeStage === 'results' ? 'block' : 'hidden'}`}
                >
                    {resultsContent}
                </div>
            </div>
        </div>
    )
}
