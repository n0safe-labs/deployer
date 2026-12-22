'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    InlineAlert,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { compactCopy } from '@/domains/on-call/copy'
import { useOnCallOverview } from '@/domains/on-call/hooks'
import { compactOnCallView } from '@/domains/on-call/models/compact-model'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsOnCall } from '@/routes'

import { CompactOnCallSections } from './_components/compact-sections'

/**
 * Compact mobile-first on-call answer: who is on call now, current overrides,
 * the next handoff and the latest escalation attempts. One explicit refresh,
 * never a polling loop; the full editor stays on Settings → On-call.
 */
export default function OnCallCompactPage() {
    const query = useOnCallOverview()
    const [refreshing, setRefreshing] = useState(false)
    const data = query.data
    const view = data === undefined ? null : compactOnCallView(data)

    const refresh = async () => {
        setRefreshing(true)
        try {
            await query.refetch()
        } finally {
            setRefreshing(false)
        }
    }

    return (
        <PageFrame>
            <PageHeader
                title={compactCopy.page.title}
                description={compactCopy.page.description}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={refreshing}
                            onClick={() => void refresh()}
                        >
                            <RefreshCw aria-hidden />
                            {compactCopy.page.refresh}
                        </Button>
                        <Button asChild variant="secondary">
                            <AppLink href={SettingsOnCall()}>
                                {compactCopy.page.fullSettings}
                            </AppLink>
                        </Button>
                    </>
                }
            />

            {query.isError && data === undefined ? (
                isNotFound(query.error) ? (
                    <Missing
                        what={compactCopy.reads.notFoundWhat}
                        hint={compactCopy.reads.notFoundHint}
                        action={{
                            label: compactCopy.reads.backToSettings,
                            href: SettingsOnCall(),
                        }}
                    />
                ) : isForbiddenError(query.error) ? (
                    <InlineAlert
                        tone="warn"
                        title={compactCopy.reads.forbiddenTitle}
                    >
                        {compactCopy.reads.forbiddenHint}
                    </InlineAlert>
                ) : (
                    <ReadError
                        what={compactCopy.reads.what}
                        onRetry={() => void refresh()}
                    />
                )
            ) : query.isPending && data === undefined ? (
                <SkeletonRows rows={6} />
            ) : data === undefined || view === null ? null : (
                <>
                    {query.isError ? (
                        <InlineAlert
                            tone="warn"
                            title={compactCopy.reads.staleTitle}
                        >
                            {compactCopy.reads.staleMessage}
                        </InlineAlert>
                    ) : null}
                    <CompactOnCallSections view={view} />
                </>
            )}
        </PageFrame>
    )
}
