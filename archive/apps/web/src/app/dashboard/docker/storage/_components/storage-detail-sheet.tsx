'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetFooter,
    SheetHeader,
    SheetTitle,
} from '@n0safe-labs/ui/components/shadcn/sheet'

import type { DockerNetwork, DockerVolume } from '@deployer/contracts-entities'


import { Time } from '@/components/dashboard/relative-time'
import { formatBytes, formatNumber } from '@/lib/format'

import { isBuiltInNetwork } from '../_utils/networks'
import { isVolumeInUse } from '../_utils/volumes'

import type { ReactNode } from 'react'

function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="grid grid-cols-[7rem_1fr] items-baseline gap-2">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="min-w-0 text-sm">{children}</dd>
        </div>
    )
}

function Attached({ ids }: { ids: readonly string[] }) {
    if (ids.length === 0)
        return <span className="text-muted-foreground">None.</span>
    return (
        <ul className="space-y-0.5 font-mono text-xs break-all">
            {ids.map((id) => (
                <li key={id}>{id}</li>
            ))}
        </ul>
    )
}

function Labels({ labels }: { labels: Record<string, string> }) {
    const entries = Object.entries(labels)
    if (entries.length === 0)
        return <span className="text-muted-foreground">No labels.</span>
    return (
        <ul className="space-y-0.5 text-xs">
            {entries.map(([key, value]) => (
                <li key={key} className="font-mono break-all">
                    {key}={value}
                </li>
            ))}
        </ul>
    )
}

/**
 * The storage panel: a right-hand sheet keyed `?volume=<id>` / `?network=<id>`,
 * so a selection survives reload and Back closes it.
 *
 * Nothing here mutates. The lists expose no remove endpoint, so `Remove` is a
 * disabled control whose stated reason is the precondition that would block it
 * (attached containers, a built-in network) or the missing contract — never a
 * button that pretends to work.
 */
export function StorageDetailSheet({
    kind,
    volume,
    network,
    open,
    onOpenChange,
}: {
    kind: 'volume' | 'network'
    /** The selected object, or `null` when the URL names one this node no longer reports. */
    volume: DockerVolume | null
    network: DockerNetwork | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const object = kind === 'volume' ? volume : network
    const attached = volume?.usedByContainerIds ?? network?.containerIds ?? []
    const builtIn = network !== null && isBuiltInNetwork(network.name)

    const removeReason = builtIn
        ? 'Docker creates this network and does not allow removing it.'
        : attached.length > 0
          ? `Still attached to ${formatNumber(attached.length)} container${attached.length === 1 ? '' : 's'}. Detach them first.`
          : kind === 'volume'
            ? 'Removing a volume needs the docker.volumes.remove contract, which the API does not expose.'
            : 'Removing a network needs the docker.networks.remove contract, which the API does not expose.'

    const reasonId = 'storage-remove-reason'

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
                side="right"
                className="flex flex-col data-[side=right]:w-full data-[side=right]:sm:w-[30rem] data-[side=right]:sm:max-w-[30rem]"
            >
                <SheetHeader className="border-b pr-12">
                    <SheetTitle className="flex flex-wrap items-center gap-2">
                        {kind === 'volume' ? 'Volume' : 'Network'}
                        {object ? (
                            <code className="font-mono break-all">
                                {object.name}
                            </code>
                        ) : null}
                    </SheetTitle>
                    <SheetDescription>
                        Facts the engine reports for this {kind}. Nothing on
                        this panel changes it.
                    </SheetDescription>
                </SheetHeader>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
                    {object === null ? (
                        <p className="text-sm">
                            This node no longer reports this {kind}. It may have
                            been removed since the link was made.
                        </p>
                    ) : kind === 'volume' && volume !== null ? (
                        <dl className="space-y-3">
                            <Fact label="ID">
                                <span className="font-mono text-xs break-all">
                                    {volume.id}
                                </span>
                            </Fact>
                            <Fact label="Driver">
                                <span className="font-mono">
                                    {volume.driver}
                                </span>
                            </Fact>
                            <Fact label="Mountpoint">
                                <span className="font-mono text-xs break-all">
                                    {volume.mountpoint ?? '—'}
                                </span>
                            </Fact>
                            <Fact label="Size">
                                <span className="tabular-nums">
                                    {formatBytes(volume.sizeBytes)}
                                </span>
                                {volume.sizeBytes === null ? (
                                    <span className="text-muted-foreground">
                                        {' '}
                                        (the engine did not report one)
                                    </span>
                                ) : null}
                            </Fact>
                            <Fact label="Used by">
                                {isVolumeInUse(volume) ? (
                                    <Attached
                                        ids={volume.usedByContainerIds}
                                    />
                                ) : (
                                    <span className="text-muted-foreground">
                                        No container mounts this volume.
                                    </span>
                                )}
                            </Fact>
                            <Fact label="Labels">
                                <Labels labels={volume.labels} />
                            </Fact>
                            <Fact label="Created">
                                <Time iso={volume.createdAt} />
                            </Fact>
                            <Fact label="Updated">
                                <Time iso={volume.updatedAt} />
                            </Fact>
                        </dl>
                    ) : network !== null ? (
                        <dl className="space-y-3">
                            <Fact label="ID">
                                <span className="font-mono text-xs break-all">
                                    {network.id}
                                </span>
                            </Fact>
                            <Fact label="Driver">
                                <span className="font-mono">
                                    {network.driver}
                                </span>
                                <span className="text-muted-foreground">
                                    {' '}
                                    · {network.scope}
                                </span>
                            </Fact>
                            <Fact label="Subnet">
                                <span className="font-mono text-xs">
                                    {network.subnet ?? '—'}
                                </span>
                            </Fact>
                            <Fact label="Gateway">
                                <span className="font-mono text-xs">
                                    {network.gateway ?? '—'}
                                </span>
                            </Fact>
                            <Fact label="Attached">
                                <Attached ids={network.containerIds} />
                            </Fact>
                            <Fact label="Internal">
                                {network.internal ? 'Yes' : 'No'}
                            </Fact>
                            <Fact label="Attachable">
                                {network.attachable ? 'Yes' : 'No'}
                            </Fact>
                            <Fact label="Labels">
                                <Labels labels={network.labels} />
                            </Fact>
                            <Fact label="Created">
                                <Time iso={network.createdAt} />
                            </Fact>
                            <Fact label="Updated">
                                <Time iso={network.updatedAt} />
                            </Fact>
                        </dl>
                    ) : null}
                </div>

                <SheetFooter className="border-t">
                    <p
                        id={reasonId}
                        className="text-muted-foreground text-xs"
                    >
                        {removeReason}
                    </p>
                    <Button
                        variant="destructive"
                        disabled
                        aria-describedby={reasonId}
                    >
                        Remove {kind}
                    </Button>
                </SheetFooter>
            </SheetContent>
        </Sheet>
    )
}
