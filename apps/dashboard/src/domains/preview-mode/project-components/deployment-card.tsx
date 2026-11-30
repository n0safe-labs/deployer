'use client'

import { AppLink } from '@/lib/app-link'

import { ActionMenu, Button, MonoId, type ActionMenuItem } from '@deployer/ui/dashboard'

import { DeploymentStatus, ExpiryText, ViolationList } from './parts'
import { extendBy, unpinWiring, type Apply, type DialogRequest } from './preview-dialogs'
import { WiringDiagram } from './wiring-diagram'
import { WiringTable } from './wiring-table'
import { deploymentTitle, envName, hostOf, serviceName } from './wiring-model'

import { violationsFor } from '../resolve'

import type { PreviewDeployment, PreviewState } from '../types'

/** The actions on one deployment, as a menu. Shared by the overview card and the detail page. */
export function deploymentActions(state: PreviewState, apply: Apply, deployment: PreviewDeployment, projectId: string, request: (request: DialogRequest) => void, includeDetails: boolean): ActionMenuItem[] {
    const extendable = state.services.find((service) => service.id === deployment.serviceId)?.preview?.lifecycle.extendable !== false
    return [
        ...(includeDetails ? [{ label: 'Open details', href: `/releases/previews/${deployment.id}` }] : []),
        { label: 'Re-evaluate wiring…', onSelect: () => request({ type: 'reevaluate', previewId: deployment.id }) },
        { label: 'Move to another baseline…', onSelect: () => request({ type: 'baseline', previewId: deployment.id }) },
        { label: 'Extend by 24 hours', disabled: !extendable, onSelect: () => extendBy(apply, deployment.id, 24) },
        { label: 'Extend by 7 days', disabled: !extendable, onSelect: () => extendBy(apply, deployment.id, 24 * 7) },
        { label: 'Destroy preview…', tone: 'danger', separatorBefore: true, onSelect: () => request({ type: 'destroy', previewId: deployment.id }) },
    ]
}

/**
 * One previewed service of one change: its status, address, baseline and expiry, the wiring table
 * with its actions, the small diagram, and anything worth a look.
 */
export function DeploymentCard({ state, apply, deployment, projectId, request }: { state: PreviewState; apply: Apply; deployment: PreviewDeployment; projectId: string; request: (request: DialogRequest) => void }) {
    const name = serviceName(state, deployment.serviceId)
    const host = hostOf(deployment.url)
    const violations = violationsFor(state, deployment).filter((violation) => violation.severity !== 'info')

    return (
        <article aria-label={`Preview of ${deploymentTitle(state, deployment)}`} className="border-border space-y-4 border-t px-4 py-4">
            <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h3 className="font-display text-lg leading-6 font-semibold">{name}</h3>
                        <DeploymentStatus status={deployment.status} />
                    </div>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                        {host === null ? null : <MonoId value={host} label={`address of the ${name} preview`} />}
                        <span>{`Cut from ${envName(state, deployment.baselineEnvironmentId)}`}</span>
                        <ExpiryText value={deployment.expiresAt} />
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <Button asChild size="sm" variant="secondary">
                        <AppLink href={`/releases/previews/${deployment.id}`}>Open details</AppLink>
                    </Button>
                    <ActionMenu label={`Actions for the ${name} preview`} link={AppLink} items={deploymentActions(state, apply, deployment, projectId, request, false)} />
                </div>
            </header>

            <WiringTable
                state={state}
                deployment={deployment}
                onRepoint={(wiring) => request({ type: 'repoint', previewId: deployment.id, dependencyId: wiring.dependencyId })}
                onUnpin={(wiring) => unpinWiring(state, apply, deployment.id, wiring.dependencyId)}
            />

            <details className="group">
                <summary className="cursor-pointer text-sm font-medium">Wiring diagram</summary>
                <div className="pt-3">
                    <WiringDiagram state={state} deployment={deployment} />
                </div>
            </details>

            {violations.length > 0 ? (
                <div className="border-border overflow-hidden rounded-lg border">
                    <ViolationList violations={violations} projectId={projectId} emptyText="" />
                </div>
            ) : null}
        </article>
    )
}
