'use client'

import { ServicePreviewsTab } from '@/domains/previews/components/service-previews-tab'

import { ServiceFrame } from '../_components/service-frame'

/**
 * The service's Previews tab: the real preview deployments of this service, the effective preview
 * policy inherited from the groups above, and a dry-run simulator. The policy, trigger rules and
 * provides are edited on the owning group's Previews tab, where the `previews.*` rows live.
 */
export default function ServicePreviewsPage() {
    return (
        <ServiceFrame>
            {(service) => (
                <ServicePreviewsTab
                    projectId={service.projectId}
                    serviceId={service.id}
                    serviceName={service.name}
                />
            )}
        </ServiceFrame>
    )
}
