'use client'

import { useEffect, useState } from 'react'

import type { StatusPageDraft } from '@deployer/bff-contracts'
import {
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useStatusPagePreview } from '@/domains/status-page/hooks'
import { StatusPageVisitorView } from '@/domains/status-page/visitor-view'

/** Typing a title should not become one incident/check read per keystroke. */
const PREVIEW_DEBOUNCE_MS = 300

/**
 * Settings → Status page → Preview.
 *
 * This is not a second derivation: the BFF composes the SAME `StatusPageView` the
 * public procedure answers, with the unsaved draft applied to the title, message,
 * address and publishing flag. The checks, the incident scope and the overall word
 * come from the server, so the preview cannot promise a page the visitor would not
 * get.
 */
export function PreviewPanel({
    rootId,
    configured,
    draft,
}: {
    rootId: string | undefined
    configured: StatusPageDraft
    draft: StatusPageDraft
}) {
    const [settled, setSettled] = useState<StatusPageDraft>(draft)

    useEffect(() => {
        const timer = setTimeout(() => {
            setSettled(draft)
        }, PREVIEW_DEBOUNCE_MS)
        return () => {
            clearTimeout(timer)
        }
    }, [draft])

    const query = useStatusPagePreview({
        rootId,
        draft: settled,
        enabled: rootId !== undefined,
    })

    const data = query.data

    return (
        <Panel
            title="Preview"
            description="What a visitor sees at the address, composed by the same procedure the public page reads."
            actions={
                data === undefined ? undefined : data.enabled ? (
                    <StatusMark
                        tone={data.dirty ? 'motion' : 'live'}
                        word={data.dirty ? 'Unsaved draft' : 'Published'}
                    />
                ) : (
                    <StatusMark tone="idle" word="Not published" />
                )
            }
            padded
        >
            {data === undefined ? (
                query.isError && !query.isFetching ? (
                    <ReadError
                        what="the status page preview"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : (
                    <div className="space-y-3" aria-busy="true">
                        <Skeleton className="h-6 w-56" />
                        <Skeleton className="h-40 w-full" />
                        <Skeleton className="h-32 w-full" />
                    </div>
                )
            ) : (
                <div className="space-y-4">
                    {data.enabled ? null : (
                        <InlineAlert
                            tone="warn"
                            title="This page is not published"
                        >
                            Visitors get a 404 until publishing is turned on and
                            the address is saved. The preview below is the page
                            that would be served.
                        </InlineAlert>
                    )}
                    {data.dirty ? (
                        <p className="text-muted-foreground text-sm">
                            The form differs from the stored page. The preview
                            includes those unsaved title, message and address
                            changes
                            {configured.enabled !== draft.enabled
                                ? ' and the publishing switch'
                                : ''}
                            ; the stored page is unchanged until you save.
                        </p>
                    ) : null}
                    <StatusPageVisitorView view={data.view} />
                </div>
            )}
        </Panel>
    )
}
