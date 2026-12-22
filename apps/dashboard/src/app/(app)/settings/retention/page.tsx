'use client'

import { PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { copy } from '@/domains/retention/copy'
import { RuntimeLogRetentionPanel } from '@/domains/retention/components/runtime-log-retention-panel'

export default function SettingsRetentionPage() {
    return (
        <PageFrame>
            <PageHeader
                title={copy.page.title}
                description={copy.page.description}
            />
            <RuntimeLogRetentionPanel />
        </PageFrame>
    )
}
