'use client'

import { InlineAlert, PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { ConnectorsPanel } from '@/domains/connectors/connectors-panel'
import { CONNECTORS_COPY } from '@/domains/connectors/copy'

export default function ConnectorsPage() {
    const canRead = useCan('registry:write')

    return (
        <PageFrame>
            <PageHeader
                title={CONNECTORS_COPY.panelTitle}
                description={CONNECTORS_COPY.panelDescription}
            />
            {canRead ? (
                <ConnectorsPanel />
            ) : (
                <InlineAlert tone="info" title={CONNECTORS_COPY.noReadTitle}>
                    {CONNECTORS_COPY.noReadHint}
                </InlineAlert>
            )}
        </PageFrame>
    )
}
