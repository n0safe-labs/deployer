'use client'

import { ArrowLeft, FileText } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import {
    Breadcrumbs,
    Button,
    EmptyState,
    InlineAlert,
    errorMessage,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import { useIncident } from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { Inbox, InboxIncidents, InboxIncidentsIncidentId } from '@/routes'

import { CreatePostmortemSheet } from '../../../_components/postmortems/create-postmortem-sheet'
import { IncidentReportButton } from '../../../_components/incident-report-button'
import { PostmortemActions } from '../../../_components/postmortems/postmortem-actions'
import { PostmortemDocument } from '../../../_components/postmortems/postmortem-document'
import { usePostmortem } from '../../../_components/postmortems/postmortem-hooks'

/**
 * One incident's postmortem.
 *
 * A separate route, not a sheet, because the document is long-lived evidence: it is
 * linkable, printable and the place the approval and the action items live. The
 * incident page stays the operational view; this page is the after-action view.
 */
export default function PostmortemPage() {
    const params = useParams<{ incidentId: string }>()
    // The id contains `:` and `@`; the router hands it back percent-encoded.
    const incidentId = decodeURIComponent(params.incidentId)

    const incident = useIncident(incidentId)
    const query = usePostmortem(incidentId)
    const [createOpen, setCreateOpen] = useState(false)

    const document = query.data ?? null
    const incidentTitle = incident.data?.incident.title
    const title = document?.title ?? incidentTitle ?? 'Postmortem'

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Inbox', href: Inbox() },
                { label: 'Incidents', href: InboxIncidents() },
                {
                    label: incidentTitle ?? 'Incident',
                    href: InboxIncidentsIncidentId({ incidentId }),
                },
                { label: 'Postmortem' },
            ]}
        />
    )

    const headerActions = (
        <>
            <Button asChild variant="secondary">
                <AppLink href={InboxIncidentsIncidentId({ incidentId })}>
                    <ArrowLeft aria-hidden />
                    Back to incident
                </AppLink>
            </Button>
            <IncidentReportButton />
        </>
    )

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader
                    title="Postmortem"
                    breadcrumbs={crumbs}
                    actions={headerActions}
                />
                <SkeletonCard lines={6} />
            </PageFrame>
        )
    }

    if (query.isError) {
        return (
            <PageFrame>
                <PageHeader
                    title="Postmortem"
                    breadcrumbs={crumbs}
                    actions={headerActions}
                />
                <div className="space-y-3">
                    <ReadError
                        what="this postmortem"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                    <InlineAlert tone="danger" title="What the API said">
                        {errorMessage(query.error)}
                    </InlineAlert>
                </div>
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title={title}
                breadcrumbs={crumbs}
                actions={headerActions}
            />

            {document === null ? (
                <Panel title="Postmortem">
                    <EmptyState
                        icon={FileText}
                        title="No postmortem yet"
                        hint="Write what happened, why, and what changes. A draft stays editable until it is approved."
                        action={
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setCreateOpen(true)
                                }}
                            >
                                Create postmortem
                            </Button>
                        }
                    />
                </Panel>
            ) : (
                <div className="space-y-6">
                    <PostmortemDocument
                        incidentId={incidentId}
                        document={document}
                    />
                    <PostmortemActions
                        incidentId={incidentId}
                        document={document}
                    />
                </div>
            )}

            <CreatePostmortemSheet
                incidentId={incidentId}
                open={createOpen}
                onOpenChange={setCreateOpen}
            />
        </PageFrame>
    )
}
