'use client'

import { ArrowLeft } from 'lucide-react'
import { useMemo, useState } from 'react'

import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import { ActionMenu, Button, EmptyState, KeyValueList, Panel, Time, type KeyValueItem } from '@deployer/ui/dashboard'

import { groupDeployments } from '../plan'
import { violationsFor } from '../resolve'
import { useProjectPreviewMode } from '../store'

import { deploymentActions } from './deployment-card'
import { DeploymentStatus, ExpiryText, ViolationList } from './parts'
import { PreviewDialogs, unpinWiring, type DialogRequest } from './preview-dialogs'
import { WiringDiagram } from './wiring-diagram'
import { WiringTable } from './wiring-table'
import { deriveHistory, envName, GROUP_BY_WORD, groupOf, hostOf, serviceName } from './wiring-model'

/**
 * One preview in full: every fact about it, every dependency with the reason it is wired the way
 * it is, the diagram, what is worth a look, the other previews of the same change, and a history
 * read from its own timestamps.
 */
export function DeploymentDetail({ projectId, previewId }: { projectId: string; previewId: string }) {
    const { state, apply, loadSample } = useProjectPreviewMode(projectId)
    const [request, setRequest] = useState<DialogRequest | null>(null)
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    const history = useMemo(() => (deployment ? deriveHistory(state, deployment) : []), [state, deployment])
    const back = `/releases/previews`

    const backLink = (
        <Button asChild size="sm" variant="quiet" className="-ml-2">
            <AppLink href={back}>
                <ArrowLeft aria-hidden className="mr-1 size-4" />
                All previews
            </AppLink>
        </Button>
    )

    if (!deployment) {
        return (
            <div className="space-y-4">
                {backLink}
                <EmptyState
                    title="That preview is gone"
                    hint="It was destroyed or expired, or this tab was reloaded: previews are sample data kept in this tab until the backend exists."
                    action={
                        <div className="flex flex-wrap items-center justify-center gap-2">
                            <Button asChild variant="primary">
                                <AppLink href={back}>Back to previews</AppLink>
                            </Button>
                            {state.deployments.length === 0 ? (
                                <Button type="button" variant="secondary" onClick={loadSample}>
                                    Load the sample company
                                </Button>
                            ) : null}
                        </div>
                    }
                />
            </div>
        )
    }

    const name = serviceName(state, deployment.serviceId)
    const group = groupOf(state, deployment)
    const host = hostOf(deployment.url)
    const violations = violationsFor(state, deployment)
    const siblings = groupDeployments(state, deployment.groupId).filter((entry) => entry.id !== deployment.id)
    const users = state.deployments.filter((entry) => entry.wiring.some((wiring) => wiring.resolved.kind === 'preview' && wiring.resolved.previewId === deployment.id))

    const facts: KeyValueItem[] = [
        { label: 'Service', value: name },
        { label: 'Change', value: group ? `${GROUP_BY_WORD[group.by]}: ${group.label}` : null },
        { label: 'Status', value: <DeploymentStatus status={deployment.status} /> },
        { label: 'Address', value: host, mono: true },
        { label: 'Cut from', value: envName(state, deployment.baselineEnvironmentId) },
        { label: 'Branch', value: deployment.ref.branch, mono: true },
        { label: 'Target branch', value: deployment.ref.baseBranch, mono: true, hidden: deployment.ref.baseBranch === null },
        { label: 'Commit', value: deployment.ref.commit.slice(0, 7), mono: true },
        { label: 'Author', value: deployment.ref.author },
        { label: 'Labels', value: deployment.ref.labels.join(', '), hidden: deployment.ref.labels.length === 0 },
        { label: 'Created', value: <Time value={deployment.createdAt} /> },
        { label: 'Last activity', value: <Time value={deployment.lastActivityAt} /> },
        { label: 'Expires', value: deployment.expiresAt === null ? 'No expiry' : <Time value={deployment.expiresAt} /> },
        { label: 'Slot', value: deployment.slot, mono: true, hidden: deployment.slot === null },
    ]

    return (
        <div className="space-y-6">
            <div className="space-y-3">
                {backLink}
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 space-y-1">
                        <h2 className="font-display text-2xl leading-8 font-semibold">{`${name} preview${deployment.ref.prNumber === null ? '' : ` for pull request ${String(deployment.ref.prNumber)}`}`}</h2>
                        <p className="text-muted-foreground">{deployment.ref.title}</p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                            <DeploymentStatus status={deployment.status} />
                            <ExpiryText value={deployment.expiresAt} className="text-muted-foreground" />
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={() => {
                                setRequest({ type: 'reevaluate', previewId: deployment.id })
                            }}
                        >
                            Re-evaluate wiring
                        </Button>
                        <ActionMenu label={`More actions for the ${name} preview`} link={AppLink} items={deploymentActions(state, apply, deployment, projectId, setRequest, false).filter((item) => item.label !== 'Re-evaluate wiring…')} />
                    </div>
                </div>
            </div>

            <PreviewNote what="Previews" />

            <Panel title="Wiring" description={`For each dependency of ${name}: what it is connected to, who chose that, and why.`}>
                <WiringTable
                    state={state}
                    deployment={deployment}
                    explain
                    onRepoint={(wiring) => {
                        setRequest({ type: 'repoint', previewId: deployment.id, dependencyId: wiring.dependencyId })
                    }}
                    onUnpin={(wiring) => {
                        unpinWiring(state, apply, deployment.id, wiring.dependencyId)
                    }}
                />
                <div className="border-border border-t p-4">
                    <WiringDiagram state={state} deployment={deployment} />
                </div>
            </Panel>

            <Panel title="Worth a look" meta={String(violations.length)}>
                <ViolationList violations={violations} projectId={projectId} emptyText="Nothing to flag for this preview." />
            </Panel>

            <Panel title="About this preview" padded>
                <KeyValueList items={facts} />
            </Panel>

            <Panel title="Other previews of this change" meta={String(siblings.length)} description="Previews of the same change can use each other when a dependency is wired to a peer.">
                {siblings.length === 0 && users.length === 0 ? (
                    <p className="text-muted-foreground px-4 py-3">This is the only preview of its change, and no other preview uses it.</p>
                ) : (
                    <ul className="divide-border divide-y">
                        {siblings.map((entry) => (
                            <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                                <AppLink href={`${back}/${entry.id}`} className="font-medium hover:underline">
                                    {serviceName(state, entry.serviceId)}
                                </AppLink>
                                <DeploymentStatus status={entry.status} />
                                {users.some((user) => user.id === entry.id) ? <span className="text-muted-foreground text-sm">Uses this preview</span> : null}
                            </li>
                        ))}
                        {users
                            .filter((user) => !siblings.some((entry) => entry.id === user.id))
                            .map((user) => (
                                <li key={user.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                                    <AppLink href={`${back}/${user.id}`} className="font-medium hover:underline">
                                        {serviceName(state, user.serviceId)}
                                    </AppLink>
                                    <span className="text-muted-foreground text-sm">Uses this preview from another change</span>
                                </li>
                            ))}
                    </ul>
                )}
            </Panel>

            <Panel title="History" description="Read from this preview’s own timestamps; a full event log needs the backend.">
                <ol className="divide-border divide-y">
                    {history.map((entry, index) => (
                        <li key={`${entry.at}-${String(index)}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3">
                            <Time value={entry.at} className="text-muted-foreground w-40 shrink-0 text-sm" />
                            <span className="min-w-0 flex-1">{entry.text}</span>
                        </li>
                    ))}
                </ol>
            </Panel>

            <PreviewDialogs
                state={state}
                apply={apply}
                request={request}
                onClose={() => {
                    setRequest(null)
                }}
            />
        </div>
    )
}
