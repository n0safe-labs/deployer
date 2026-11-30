'use client'

import { useServiceRoute } from '../_components/params'

import { ServicePreviewsTab } from '@/domains/preview-mode/components/service-previews-tab'

import { ServiceFrame } from '../_components/service-frame'

/**
 * The service's Previews tab. A preview is a mode of the service, not an environment: this page
 * edits how the service behaves when previewed, what it allows other previews to do with it,
 * lets you try a pull request against the policies, and lists the previews that exist.
 */
export default function ServicePreviewsPage() {
    const { projectId, serviceId } = useServiceRoute()
    return <ServiceFrame>{(service) => <ServicePreviewsTab projectId={projectId} serviceId={serviceId} serviceName={service.name} />}</ServiceFrame>
}
