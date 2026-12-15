'use client'

import { useParams } from 'next/navigation'

import { RunbookRunDetailScreen } from '../../../_components/runbook-run-detail'

export default function RunbookRunDetailPage() {
    const params = useParams<{ id: string; runId: string }>()
    return <RunbookRunDetailScreen id={params.id} runId={params.runId} />
}
