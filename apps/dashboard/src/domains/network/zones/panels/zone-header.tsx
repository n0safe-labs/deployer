'use client'

import { useState } from 'react'

import type {
    NetworkDnsZone,
    NetworkDomainState,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    KeyValueList,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useInspectDomain, usePrepareDomain } from '../../hooks'

import { NameServers, UsedBy } from './small-parts'
import { usePlatformNetwork, useZoneUsage } from '../hooks/use-zones'
import { platformDomainRole, zoneStatus } from '../models/zone-model'

/**
 * One zone's facts: its status in words, its name servers, the groups that use it, and, when the
 * zone is or holds the platform's public domain, whether this account can write that domain's
 * records (the zone exists, only its parent does, or neither).
 */
export function ZoneHeader({
    providerId,
    zone,
}: {
    providerId: string
    zone: NetworkDnsZone
}) {
    const usage = useZoneUsage()
    const platform = usePlatformNetwork()
    const status = zoneStatus(zone.status)
    const domain = platform.publicDomain
    const role = platformDomainRole(zone.name, domain)
    const inspect = useInspectDomain(
        { providerId, domain: domain ?? '' },
        role !== null && domain !== null
    )
    const prepare = usePrepareDomain()
    const [confirming, setConfirming] = useState(false)
    const state = inspect.data

    return (
        <Panel title={zone.name} padded>
            <KeyValueList
                items={[
                    {
                        label: 'Status',
                        value: (
                            <div className="space-y-0.5">
                                <StatusMark
                                    tone={status.tone}
                                    word={status.word}
                                />
                                {status.hint === undefined ? null : (
                                    <p className="text-muted-foreground text-sm">
                                        {status.hint}
                                    </p>
                                )}
                            </div>
                        ),
                    },
                    {
                        label: 'Name servers',
                        value: <NameServers servers={zone.nameServers} />,
                    },
                    {
                        label: 'Used by',
                        value: (
                            <UsedBy
                                uses={usage.usesOf(zone.name)}
                                status={usage.status}
                                max={0}
                            />
                        ),
                    },
                    {
                        label: 'Platform',
                        hidden: role === null,
                        value:
                            role === 'exact'
                                ? 'This zone is the platform’s public domain.'
                                : `The platform’s public domain, ${domain ?? ''}, is a name inside this zone.`,
                    },
                    {
                        label: 'Delegation',
                        hidden: role === null || domain === null,
                        value:
                            domain === null ? null : (
                                <Delegation
                                    domain={domain}
                                    state={state}
                                    pending={inspect.isPending}
                                    failed={inspect.isError}
                                    onRetry={() => void inspect.refetch()}
                                    onPrepare={() => {
                                        setConfirming(true)
                                    }}
                                />
                            ),
                    },
                    { label: 'Zone id', value: zone.id, mono: true },
                ]}
            />

            {state === undefined || domain === null ? null : (
                <ConfirmDialog
                    open={confirming}
                    onOpenChange={setConfirming}
                    title={`Create the zone for ${domain} and delegate it?`}
                    consequence={`This creates a zone for ${domain} in this account and adds the delegation records to ${state.parent?.name ?? 'the parent zone'}, so the new zone answers. The records are marked as the platform’s. Running it again is safe.`}
                    confirmLabel="Create and delegate"
                    destructive={false}
                    pending={prepare.pending}
                    onConfirm={() =>
                        prepare.mutateAsync({ providerId, domain })
                    }
                />
            )}
        </Panel>
    )
}

function Delegation({
    domain,
    state,
    pending,
    failed,
    onRetry,
    onPrepare,
}: {
    domain: string
    state: NetworkDomainState | undefined
    pending: boolean
    failed: boolean
    onRetry: () => void
    onPrepare: () => void
}) {
    if (state === undefined) {
        if (pending) {
            return (
                <span className="text-muted-foreground">Checking {domain}</span>
            )
        }
        return (
            <div className="flex flex-wrap items-center gap-3">
                <span className="text-muted-foreground">
                    {failed
                        ? `Not checked: could not read whether ${domain} is delegated.`
                        : 'Not checked.'}
                </span>
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            </div>
        )
    }
    return (
        <div className="space-y-1.5">
            {state.status === 'zone' ? (
                <>
                    <StatusMark tone="live" word="Zone exists" />
                    <p>{`This account owns the zone for ${domain}, so the platform can write its records.`}</p>
                </>
            ) : state.status === 'parent-zone' ? (
                <>
                    <StatusMark tone="idle" word="No zone of its own yet" />
                    <p>{`This account owns the parent zone ${state.parent?.name ?? ''}. The zone for ${domain} does not exist yet.`}</p>
                    <Button size="sm" onClick={onPrepare}>
                        Create the zone and delegate it
                    </Button>
                </>
            ) : (
                <>
                    <StatusMark tone="fault" word="No zone here" />
                    <p>{`This account owns neither the zone for ${domain} nor its parent, so the platform cannot write records for it here.`}</p>
                </>
            )}
            {state.managedByDeployer ? (
                <p className="text-muted-foreground text-sm">
                    The delegation records were created by the platform.
                </p>
            ) : null}
            {state.detail === '' ? null : (
                <p className="text-muted-foreground text-sm">{state.detail}</p>
            )}
        </div>
    )
}
