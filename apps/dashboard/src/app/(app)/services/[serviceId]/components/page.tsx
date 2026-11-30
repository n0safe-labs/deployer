'use client'

import { ComponentsPanel, SplitSection } from '@/domains/topology/components/components-view'
import { ServiceTopologyFrame } from '@/domains/topology/components/service-topology-frame'
import { PreviewNote } from '@/mocks/preview-note'

/** The service as a composition: its components, where they run and how they roll out. */
export default function ServiceComponentsPage() {
    return (
        <ServiceTopologyFrame>
            {({ service, projectId, apply }) => (
                <>
                    <PreviewNote what="The components, placement and rollout settings" />
                    <ComponentsPanel service={service} apply={apply} />
                    <SplitSection service={service} projectId={projectId} apply={apply} />
                </>
            )}
        </ServiceTopologyFrame>
    )
}
