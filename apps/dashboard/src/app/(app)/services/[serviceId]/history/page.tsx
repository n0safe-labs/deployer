'use client'

import { useServiceRoute } from '../_components/params'

import { PreviewNote } from '@/mocks/preview-note'

import { ServiceFrame } from '../_components/service-frame'

import { HistoryView } from './_components/history-view'

export default function ServiceHistoryPage() {
    const { projectId, serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => (
                <>
                    <PreviewNote what="The revisions, manifest, drift and deploy hook">
                        <p>Saving the Build or Runtime tab adds a revision; revisions are sample data.</p>
                    </PreviewNote>
                    <HistoryView projectId={projectId} serviceId={serviceId} />
                </>
            )}
        </ServiceFrame>
    )
}
