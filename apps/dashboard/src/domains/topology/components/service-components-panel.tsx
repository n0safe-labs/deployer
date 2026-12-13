'use client'

import { useState } from 'react'

import { Button, EmptyState, InlineAlert, Panel } from '@deployer/ui/dashboard'

import { ChangeSourceSheet } from '@/domains/source/components/change-source-sheet'
import {
    describeSource,
    describeTrigger,
    imageRefOf,
    needsBuild,
} from '@/domains/source/model'
import { describeRunner } from '@/domains/source/models/runner'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceIdComponents } from '@/routes'

import { useProjectTopology } from '../core/store'
import { EXPOSURE_LABEL, primitiveInfo } from '../core/types'

import { PrimitiveBadge } from './atoms'

/**
 * What a service is made of, for its overview: every component with its primitive, where it comes
 * from, how it is built, how many copies run, and which ports leave it and how far. A service with
 * one component reads as a single row; a stack shows the web app, the tool and the database side
 * by side, each with its own source and ports.
 */
export function ServiceComponentsPanel({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const topology = useProjectTopology(projectId)
    const [settingUp, setSettingUp] = useState<string | null>(null)
    const service = topology.state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    if (service === undefined) return null
    // A service added by name only has components with nothing chosen yet: say so, and offer the next step.
    const unfinished = service.components.filter(
        (component) => component.source?.location.trim() === ''
    )

    const nameOf = (componentId: string) =>
        service.components.find((entry) => entry.id === componentId)?.name ??
        '—'
    const portsOf = (componentId: string) => {
        const processIds = new Set(
            service.processes
                .filter((entry) => entry.componentId === componentId)
                .map((entry) => entry.id)
        )
        return service.ports.filter((entry) => processIds.has(entry.processId))
    }

    return (
        <>
            {unfinished.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title={
                        unfinished.length === 1
                            ? 'Finish setting this service up'
                            : `Finish setting up ${String(unfinished.length)} components`
                    }
                >
                    <ul className="space-y-2">
                        {unfinished.map((component) => (
                            <li
                                key={component.id}
                                className="flex flex-wrap items-center justify-between gap-2"
                            >
                                <span>
                                    <span className="font-mono">
                                        {service.components.length > 1
                                            ? component.name
                                            : service.name}
                                    </span>{' '}
                                    does not say where it comes from yet. Choose
                                    a provider, then how it is built.
                                </span>
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        setSettingUp(component.id)
                                    }}
                                >
                                    Choose where it comes from
                                </Button>
                            </li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
            {settingUp !== null ? (
                <ChangeSourceSheet
                    projectId={projectId}
                    serviceId={serviceId}
                    componentId={settingUp}
                    open
                    onOpenChange={(next) => {
                        if (!next) setSettingUp(null)
                    }}
                />
            ) : null}
            <Panel
                title="Components"
                meta={String(service.components.length)}
                actions={
                    <Button asChild size="sm">
                        <AppLink
                            href={ServicesServiceIdComponents({ serviceId })}
                        >
                            Manage components
                        </AppLink>
                    </Button>
                }
            >
                {service.labels.tier !== undefined ||
                service.labels.owner !== undefined ? (
                    <p className="text-muted-foreground border-border border-b px-4 py-2 text-sm">
                        {service.labels.tier !== undefined
                            ? `Tier: ${service.labels.tier}.`
                            : ''}
                        {service.labels.tier !== undefined &&
                        service.labels.owner !== undefined
                            ? ' '
                            : ''}
                        {service.labels.owner !== undefined
                            ? `Owner: ${service.labels.owner}.`
                            : ''}
                    </p>
                ) : null}
                {service.components.length === 0 ? (
                    <EmptyState
                        title="No component yet"
                        hint="A service holds at least one component. Add one on the Components tab."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {service.components.map((component) => {
                            const info = primitiveInfo(component.primitive)
                            const ports = portsOf(component.id)
                            const links = (service.componentLinks ?? []).filter(
                                (link) => link.fromComponentId === component.id
                            )
                            const image =
                                component.source !== undefined
                                    ? imageRefOf(component.source)
                                    : component.image
                            return (
                                <li
                                    key={component.id}
                                    className="space-y-2 px-4 py-3"
                                >
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono text-sm font-medium">
                                            {component.name}
                                        </span>
                                        <PrimitiveBadge
                                            primitive={component.primitive}
                                        />
                                        <span className="text-muted-foreground text-sm">
                                            {info.processType === 'cron' ||
                                            info.processType === 'release'
                                                ? 'Runs when triggered'
                                                : `${String(component.placement.replicas)} ${component.placement.replicas === 1 ? 'copy' : 'copies'}`}
                                        </span>
                                    </div>
                                    <p className="text-muted-foreground text-sm">
                                        {component.source !== undefined
                                            ? describeSource(component.source)
                                            : (component.image ??
                                              'Built by the platform')}
                                        {component.source !== undefined
                                            ? `. ${describeTrigger(component.source)}.`
                                            : ''}
                                    </p>
                                    {component.runner !== undefined ? (
                                        <p className="text-muted-foreground text-xs">
                                            Runs as:{' '}
                                            {describeRunner(component.runner)}.
                                        </p>
                                    ) : null}
                                    {component.source !== undefined &&
                                    needsBuild(component.source) ? (
                                        <p className="text-muted-foreground text-xs">
                                            Built with{' '}
                                            {component.build?.builder ??
                                                'the detected builder'}
                                            .
                                        </p>
                                    ) : image !== null && image !== '' ? (
                                        <p className="text-muted-foreground text-xs">
                                            Runs{' '}
                                            <span className="font-mono">
                                                {image}
                                            </span>{' '}
                                            as it is.
                                        </p>
                                    ) : null}
                                    {ports.length > 0 ? (
                                        <p className="text-sm">
                                            {ports.map((port, index) => (
                                                <span key={port.id}>
                                                    {index > 0 ? '; ' : ''}
                                                    <span className="font-mono">
                                                        {port.name}{' '}
                                                        {String(port.number)}
                                                    </span>{' '}
                                                    <span className="text-muted-foreground">
                                                        to{' '}
                                                        {EXPOSURE_LABEL[
                                                            port.exposure
                                                        ].toLowerCase()}
                                                    </span>
                                                </span>
                                            ))}
                                        </p>
                                    ) : (
                                        <p className="text-muted-foreground text-sm">
                                            No ports.
                                        </p>
                                    )}
                                    {links.length > 0 ? (
                                        <p className="text-muted-foreground text-xs">
                                            Reaches{' '}
                                            {links
                                                .map(
                                                    (link) =>
                                                        `${nameOf(link.toComponentId)}${link.envVar !== null ? ` (${link.envVar})` : ''}`
                                                )
                                                .join(', ')}
                                            .
                                        </p>
                                    ) : null}
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>
        </>
    )
}
