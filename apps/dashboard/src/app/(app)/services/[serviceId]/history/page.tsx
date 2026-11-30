'use client'

import { useServiceRoute } from '../_components/params'

import { ServiceFrame } from '../_components/service-frame'

import { HistoryView } from './_components/history-view'

export default function ServiceHistoryPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => <HistoryView serviceId={serviceId} />}
        </ServiceFrame>
    )
}
