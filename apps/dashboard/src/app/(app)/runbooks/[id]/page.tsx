'use client'

import { useParams } from 'next/navigation'

import { RunbookDetailScreen } from '../_components/runbook-detail'
import { RunbookCreateScreen } from '../_components/runbook-editor'

export default function RunbookDetailPage() {
    const params = useParams<{ id: string }>()
    const id = params.id
    if (id === 'new') return <RunbookCreateScreen />
    return <RunbookDetailScreen id={id} />
}
