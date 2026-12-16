'use client'

import { EnvironmentClonePanel } from '@/domains/environments/clone/components/environment-clone-panel'
import { EnvironmentDiffPanel } from '@/domains/environments/diff/components/environment-diff-panel'
import { ServiceSettingsForm } from '@/domains/service-settings/components/settings-form'
import { ServicePlacementPanel } from '@/domains/tree/components/service-placement-panel'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'
import { ReleasePolicySettingsPanel } from './_components/release-policy-settings-panel'

/**
 * A service's settings, generated from the server registry (`20b-settings-ux.md`).
 *
 * The old editor was a browser-only tree: its saves did not persist. This page reads one server
 * model (values + provenance + etag), writes only the paths the operator edited, and shows why a
 * field is locked or unavailable.
 */
export default function ServiceSettingsPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {(service) => (
                <div className="space-y-4">
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Values start from the groups above, and the closest one
                        wins. A value changed here applies to {service.name}{' '}
                        only; locked values come from a group and cannot be
                        changed below it.
                    </p>
                    <ServiceSettingsForm serviceId={serviceId} />
                    <ReleasePolicySettingsPanel
                        projectId={service.projectId}
                        serviceId={serviceId}
                    />
                    <div id="environments" className="scroll-mt-4">
                        <ServicePlacementPanel serviceId={serviceId} />
                    </div>
                    <div className="space-y-4">
                        <EnvironmentClonePanel
                            projectId={service.projectId}
                            serviceId={serviceId}
                        />
                        <EnvironmentDiffPanel
                            projectId={service.projectId}
                            serviceId={serviceId}
                        />
                    </div>
                </div>
            )}
        </ServiceFrame>
    )
}
