'use client'

import { useEffect, useMemo, useState } from 'react'

import {
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    StatusMark,
} from '@deployer/ui/dashboard'

import type { StatusPageDraft } from '@deployer/bff-contracts'

import {
    EMPTY_STATUS_PAGE_DRAFT,
    readStatusPageDraft,
} from '@/domains/status-page/model'
import { rootGroup } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'

import { ChecksPanel } from './_components/checks-panel'
import { DomainsPanel } from '@/domains/status-domains/components/domains-panel'
import { IncidentsPanel } from './_components/incidents-panel'
import { PreviewPanel } from './_components/preview-panel'
import { SubscribersPanel } from './_components/subscribers-panel'
import { PublishingPanel } from './_components/publishing-panel'

/**
 * Status page: publish the public page and preview exactly what it will show.
 *
 * The publishing panel writes the root group's real `statusPage.*` settings; the
 * preview is the BFF's visitor projection, not a browser derivation. The public page
 * (`/status/<slug>`) reads the same projection through the anonymous procedure, so
 * the preview and the published answer cannot disagree about what "operational" means.
 */
export default function StatusPagePreview() {
    const { state, ready, isError, refetch } = useTree()
    const root = useMemo(
        () => (ready ? rootGroup(state) : undefined),
        [ready, state]
    )
    const rootId = root?.id

    const configured = useMemo(
        () =>
            rootId === undefined
                ? EMPTY_STATUS_PAGE_DRAFT
                : readStatusPageDraft(state, rootId),
        [state, rootId]
    )
    const [draft, setDraft] = useState<StatusPageDraft>(configured)

    // The tree is the source of truth. A save (or an Undo) replaces it; adopt the
    // stored values instead of leaving the form showing an edit that is no longer
    // what is published.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the tree read is the source of truth; adopt it when a save or undo replaces it
        setDraft(configured)
    }, [configured])

    const storedServices = state.services.filter(
        (service) => service.projectId !== null
    )

    return (
        <PageFrame>
            <PageHeader
                title="Status page"
                description="Publish a public page built from your real services and the incident ledger, and preview what a visitor sees."
                meta={<StatusMark tone="idle" word="Live preview" />}
            />

            {rootId === undefined && isError ? (
                <Panel title="Status page">
                    <ReadError
                        what="the services tree"
                        onRetry={() => {
                            void refetch()
                        }}
                    />
                </Panel>
            ) : (
                <>
                    <PublishingPanel
                        rootId={rootId}
                        configured={configured}
                        draft={draft}
                        onChange={setDraft}
                    />

                    <PreviewPanel
                        rootId={rootId}
                        configured={configured}
                        draft={draft}
                    />

                    <ChecksPanel
                        services={storedServices.map((service) => ({
                            id: service.id,
                            name: service.name,
                        }))}
                    />

                    <IncidentsPanel rootId={rootId} />

                    <DomainsPanel rootId={rootId} />

                    <SubscribersPanel />
                </>
            )}
        </PageFrame>
    )
}
