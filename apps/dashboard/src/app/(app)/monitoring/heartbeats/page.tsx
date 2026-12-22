'use client'

import { InlineAlert, PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { heartbeatCopy } from '@/domains/monitoring/copy'
import { HeartbeatMonitorsPanel } from '@/domains/monitoring/heartbeat-monitors-panel'

export default function MonitoringHeartbeatsPage() {
    const canRead = useCan('registry:write')

    return (
        <PageFrame>
            <PageHeader
                title={heartbeatCopy.panelTitle}
                description={heartbeatCopy.panelDescription}
            />
            {canRead ? (
                <HeartbeatMonitorsPanel />
            ) : (
                <InlineAlert tone="info" title={heartbeatCopy.noReadTitle}>
                    {heartbeatCopy.noReadHint}
                </InlineAlert>
            )}
        </PageFrame>
    )
}
