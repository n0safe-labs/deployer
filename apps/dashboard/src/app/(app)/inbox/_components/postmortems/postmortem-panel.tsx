'use client'

import { FileText, Plus } from 'lucide-react'

import type { InboxIncidentPostmortemSummary } from '@deployer/bff-contracts'
import {
    Button,
    EmptyState,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import {
    actionCountWords,
    postmortemPath,
    postmortemStatusMark,
} from './postmortem-model'

/**
 * The incident page's link to the postmortem.
 *
 * The detail read already carries the summary, so this panel renders without a
 * second request: whether a document exists, its state and its open follow-ups.
 * The document itself is one click away; the editor is deliberately not embedded
 * here, so the timeline and the document stay two readable surfaces.
 */
export function PostmortemPanel({
    incidentId,
    summary,
    notChecked,
}: {
    incidentId: string
    summary: InboxIncidentPostmortemSummary | null
    /** True when the detail read could not read the postmortem block. */
    notChecked: boolean
}) {
    if (notChecked) {
        return (
            <Panel title="Postmortem">
                <EmptyState
                    icon={FileText}
                    title="The postmortem could not be read"
                    hint="This is not the same as there being none. Retry the incident read before creating one."
                />
            </Panel>
        )
    }

    if (summary === null) {
        return (
            <Panel title="Postmortem">
                <EmptyState
                    icon={FileText}
                    title="No postmortem yet"
                    hint="Write the RCA, commit to action items, then approve and publish it."
                    action={
                        <Button asChild variant="secondary">
                            <AppLink href={postmortemPath(incidentId)}>
                                <Plus aria-hidden />
                                Create postmortem
                            </AppLink>
                        </Button>
                    }
                />
            </Panel>
        )
    }

    return (
        <Panel
            title="Postmortem"
            meta={<StatusMark {...postmortemStatusMark(summary.status)} />}
            padded
        >
            <div className="space-y-3">
                <p className="font-medium">{summary.title}</p>
                <p className="text-muted-foreground text-sm">
                    {actionCountWords(summary)}
                </p>
                <KeyValueList
                    items={[
                        {
                            label: 'Approved',
                            value:
                                summary.approvedAt === null ? (
                                    'Not yet'
                                ) : (
                                    <Time value={summary.approvedAt} />
                                ),
                        },
                        {
                            label: 'Published',
                            value:
                                summary.publishedAt === null ? (
                                    'Not yet'
                                ) : (
                                    <Time value={summary.publishedAt} />
                                ),
                        },
                        {
                            label: 'Updated',
                            value: <Time value={summary.updatedAt} />,
                        },
                    ]}
                />
                <Button asChild variant="secondary">
                    <AppLink href={postmortemPath(incidentId)}>
                        Open postmortem
                    </AppLink>
                </Button>
            </div>
        </Panel>
    )
}
