'use client'

import { ChevronRight, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import { Badge, Button, cn, EmptyState, Panel, StatusMark, Time } from '@deployer/ui/dashboard'

import { allViolations } from '../resolve'
import { useProjectPreviewMode } from '../store'

import { BulkRepointPanel } from './bulk-panel'
import { CreateFromPrDialog } from './create-from-pr-dialog'
import { DeploymentCard } from './deployment-card'
import { ExpiryText, ViolationList } from './parts'
import { PreviewDialogs, type DialogRequest } from './preview-dialogs'
import { GROUP_BY_WORD, SEVERITY_MARK, summarizeGroups, type GroupSummary } from './wiring-model'

import type { PreviewState } from '../types'

/**
 * The project's Previews screen.
 *
 * A preview is not an environment: it is a mode a service turns on. So this screen is organised by
 * CHANGE (one row per pull request, branch, label or linked set), and each change opens into the
 * previews of the services it touches and how each one is wired.
 */
export function PreviewsOverview({ projectId }: { projectId: string }) {
    const { state, apply, loadSample, reset, isSample } = useProjectPreviewMode(projectId)
    const [request, setRequest] = useState<DialogRequest | null>(null)
    const [creating, setCreating] = useState(false)
    const [opened, setOpened] = useState<Record<string, boolean>>({})

    const groups = useMemo(() => summarizeGroups(state), [state])
    const violations = useMemo(() => allViolations(state), [state])
    const firstService = state.services[0]
    const servicesHref = firstService ? `/groups/services/${firstService.id}/previews` : `/groups`

    const note = (
        <PreviewNote what="Previews">
            <p>
                Previews belong to services, and their policies are sample data: what you change here lives in this tab until the backend exists. The planner, the wiring rules and every action on this screen are the real ones.
            </p>
        </PreviewNote>
    )

    if (state.deployments.length === 0) {
        return (
            <div className="space-y-6">
                {note}
                <EmptyState
                    title="No previews yet"
                    hint="A preview is a mode a service turns on: when a change needs one, that service runs one extra deployment of itself, cut from an environment you choose. Turn preview mode on for a service, or look around with the sample company."
                    action={
                        <div className="flex flex-wrap items-center justify-center gap-2">
                            <Button type="button" variant="primary" onClick={loadSample}>
                                Load the sample company
                            </Button>
                            <Button asChild variant="secondary">
                                <AppLink href={servicesHref}>Turn on preview mode on a service</AppLink>
                            </Button>
                            <Button
                                type="button"
                                variant="quiet"
                                onClick={() => {
                                    setCreating(true)
                                }}
                            >
                                Create from a pull request
                            </Button>
                        </div>
                    }
                />
                <CreateFromPrDialog open={creating} onOpenChange={setCreating} projectId={projectId} state={state} apply={apply} />
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {note}

            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    variant="primary"
                    iconStart={<Plus aria-hidden />}
                    onClick={() => {
                        setCreating(true)
                    }}
                >
                    Create from a pull request
                </Button>
                {isSample ? (
                    <Button type="button" variant="quiet" onClick={reset}>
                        Clear the sample company
                    </Button>
                ) : null}
            </div>

            <Panel title="Changes" meta={String(groups.length)} description="One row per change. Open one to see the preview of each service it touches and how each is wired.">
                <ul className="divide-border divide-y">
                    {groups.map((summary, index) => {
                        const isOpen = opened[summary.group.id] ?? index === 0
                        return (
                            <GroupRow
                                key={summary.group.id}
                                summary={summary}
                                open={isOpen}
                                onToggle={() => {
                                    setOpened((current) => ({ ...current, [summary.group.id]: !(current[summary.group.id] ?? index === 0) }))
                                }}
                                state={state}
                                apply={apply}
                                projectId={projectId}
                                request={setRequest}
                            />
                        )
                    })}
                </ul>
            </Panel>

            <Panel title="Worth a look" meta={String(violations.length)} description="Previews that reach production, change shared data, or cannot reach something they need.">
                <ViolationList violations={violations} projectId={projectId} emptyText="Nothing to flag: no preview reaches production or breaks a rule." />
            </Panel>

            <BulkRepointPanel state={state} apply={apply} />

            <PreviewDialogs
                state={state}
                apply={apply}
                request={request}
                onClose={() => {
                    setRequest(null)
                }}
            />
            <CreateFromPrDialog open={creating} onOpenChange={setCreating} projectId={projectId} state={state} apply={apply} />
        </div>
    )
}

function GroupRow({
    summary,
    open,
    onToggle,
    state,
    apply,
    projectId,
    request,
}: {
    summary: GroupSummary
    open: boolean
    onToggle: () => void
    state: PreviewState
    apply: (change: (current: PreviewState) => PreviewState) => void
    projectId: string
    request: (request: DialogRequest) => void
}) {
    const { group, deployments } = summary
    const regionId = `group-${group.id}`
    return (
        <li>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                <button type="button" aria-expanded={open} aria-controls={regionId} onClick={onToggle} className="flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-lg text-left font-medium hover:underline">
                    <ChevronRight aria-hidden className={cn('size-4 shrink-0', open && 'rotate-90')} />
                    <span className="truncate">{group.label}</span>
                </button>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <Badge>{GROUP_BY_WORD[group.by]}</Badge>
                    <span>{summary.author}</span>
                    <span>
                        Opened <Time value={summary.createdAt} />
                    </span>
                    <ExpiryText value={summary.expiresAt} />
                    <span>{`${String(deployments.length)} ${deployments.length === 1 ? 'service' : 'services'}`}</span>
                    {summary.worst === null ? null : <StatusMark tone={SEVERITY_MARK[summary.worst].tone} word={`${String(summary.flagged)} to look at`} />}
                </div>
            </div>
            {open ? (
                <div id={regionId}>
                    {deployments.map((deployment) => (
                        <DeploymentCard key={deployment.id} state={state} apply={apply} deployment={deployment} projectId={projectId} request={request} />
                    ))}
                </div>
            ) : null}
        </li>
    )
}
