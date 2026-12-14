'use client'

import { useState, type ReactNode } from 'react'

import type { NetworkDnsProvider } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    KeyValueList,
    NotChecked,
    Panel,
    SkeletonCard,
    Stack,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { validateWrite } from '@/domains/tree/settings-previews/settings'
import { removeSetting, setSetting } from '@/domains/tree/core/state'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceId } from '@/routes'

import { ReplaceTokenSheet } from '../../components/dns-providers'
import {
    useInspectDomain,
    useNetworkOverview,
    useNetworkTunnels,
    useUpdateDnsProvider,
    useVerifyDnsProvider,
} from '../../hooks'
import {
    capabilitiesOf,
    kindOf,
    providerHref,
    usable,
} from '../models/provider-model'
import { edgeMark, laneMark, tunnelMark } from '../../core/words'

import { TokenLine } from './provider-card'
import { companyDefault } from '../models/provider-default'
import {
    carriesPublicEdge,
    carryingTunnel,
    groupSettingsHref,
} from '../models/provider-usage'
import { useProviderHealth } from '../hooks/use-provider-health'
import { useProviderUsage } from '../hooks/use-provider-usage'

import type { CapabilityCheck, Finding } from '../models/provider-findings'

/**
 * What this account does for the platform, in three honest blocks (the edge, the DNS, who uses it),
 * then the facts about the account. Every line is read from the API or the tree; a source that did
 * not answer is said so, never drawn as "no".
 */
export function ProviderOverview({
    provider,
}: {
    provider: NetworkDnsProvider
}) {
    return (
        <Stack gap={6}>
            <FindingsBlock provider={provider} />
            <EdgeBlock provider={provider} />
            <DnsBlock provider={provider} />
            <UsedByBlock provider={provider} />
            <DefaultBlock provider={provider} />
            <AccessBlock provider={provider} />
            <FactsBlock provider={provider} />
        </Stack>
    )
}

const SEVERITY_WORD: Record<Finding['severity'], string> = {
    problem: 'Problem',
    warning: 'Warning',
    unchecked: 'Could not check',
}

/** What is worth a look on this account, worst first, each with the action that answers it. */
function FindingsBlock({ provider }: { provider: NetworkDnsProvider }) {
    const health = useProviderHealth(provider)
    const verify = useVerifyDnsProvider()
    const update = useUpdateDnsProvider()
    const [replacing, setReplacing] = useState(false)

    const action = (finding: Finding): ReactNode => {
        const entry = finding.action
        if (entry === null) return null
        switch (entry.kind) {
            case 'verify':
                return (
                    <Button
                        size="sm"
                        loading={verify.pending}
                        onClick={() => {
                            verify.mutate({ id: provider.id })
                        }}
                    >
                        {entry.label}
                    </Button>
                )
            case 'replaceToken':
                return (
                    <Button
                        size="sm"
                        onClick={() => {
                            setReplacing(true)
                        }}
                    >
                        {entry.label}
                    </Button>
                )
            case 'activate':
                return (
                    <Button
                        size="sm"
                        loading={update.pending}
                        onClick={() => {
                            update.mutate({ id: provider.id, isActive: true })
                        }}
                    >
                        {entry.label}
                    </Button>
                )
            case 'retry':
                return (
                    <Button size="sm" onClick={health.refetch}>
                        {entry.label}
                    </Button>
                )
            case 'open':
                return (
                    <Button size="sm" asChild>
                        <AppLink href={providerHref(provider.id, entry.page)}>
                            {entry.label}
                        </AppLink>
                    </Button>
                )
        }
    }

    let body: ReactNode
    if (!health.settled && health.findings.length === 0) {
        body = (
            <div role="status" aria-live="polite">
                <SkeletonCard lines={2} />
                <span className="sr-only">
                    Checking this account’s tunnels, zones and records
                </span>
            </div>
        )
    } else if (health.findings.length === 0) {
        body = (
            <p className="text-muted-foreground">
                The account, its tunnels, its zones and the records the platform
                needs were checked: nothing needs a look.
            </p>
        )
    } else {
        body = (
            <ul className="divide-border divide-y">
                {health.findings.map((finding) => (
                    <li
                        key={finding.id}
                        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
                    >
                        <div className="min-w-0 space-y-1">
                            <p className="text-sm">
                                <span
                                    className={
                                        finding.severity === 'problem'
                                            ? 'text-fault font-medium'
                                            : finding.severity === 'unchecked'
                                              ? 'text-muted-foreground font-medium'
                                              : 'font-medium'
                                    }
                                >
                                    {`${SEVERITY_WORD[finding.severity]} — `}
                                </span>
                                {finding.sentence}
                            </p>
                        </div>
                        {action(finding)}
                    </li>
                ))}
            </ul>
        )
    }

    return (
        <>
            <Panel
                title="Needs a look"
                meta={
                    health.findings.length === 0
                        ? undefined
                        : String(health.findings.length)
                }
                description="Everything the dashboard can read about this account, and what is wrong with it. A source that did not answer is named here, never left out."
                padded
            >
                {/* `Stack` keeps the panel's text rhythm inside the padded body. */}
                <Stack gap={3}>
                    {body}
                    {health.settled ? null : (
                        <p className="text-muted-foreground text-sm">
                            Still checking some sources.
                        </p>
                    )}
                </Stack>
            </Panel>
            {replacing ? (
                <ReplaceTokenSheet
                    provider={provider}
                    onClose={() => {
                        setReplacing(false)
                    }}
                />
            ) : null}
        </>
    )
}

const CHECK_WORD: Record<
    CapabilityCheck['state'],
    { tone: 'live' | 'fault' | 'idle'; word: string }
> = {
    working: { tone: 'live', word: 'Working' },
    cannot: { tone: 'fault', word: 'Cannot' },
    notChecked: { tone: 'idle', word: 'Not checked' },
}

/** Whether zones and tunnels actually work for this account, so a missing permission is named. */
function AccessBlock({ provider }: { provider: NetworkDnsProvider }) {
    const health = useProviderHealth(provider)
    if (health.checks.length === 0) return null
    return (
        <Panel
            title="What works"
            description="Each capability is checked against this account’s own data. When one fails, the permission the token needs is named."
            padded
        >
            <ul className="divide-border divide-y">
                {health.checks.map((check) => {
                    const mark = CHECK_WORD[check.state]
                    return (
                        <li
                            key={check.capability}
                            className="space-y-1 py-3 first:pt-0 last:pb-0"
                        >
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                <span className="font-medium">
                                    {check.label}
                                </span>
                                <StatusMark tone={mark.tone} word={mark.word} />
                            </div>
                            <p className="text-muted-foreground text-sm">
                                {check.summary}
                                {check.detail === null
                                    ? ''
                                    : ` · ${check.detail}`}
                            </p>
                            {check.state === 'cannot' &&
                            check.needs.length > 0 ? (
                                <p className="text-sm">{`The token needs: ${check.needs.join(', ')}.`}</p>
                            ) : null}
                        </li>
                    )
                })}
            </ul>
        </Panel>
    )
}

/**
 * Whether this account is the company default: the DNS account set on the root group, which every
 * group below inherits unless it chooses its own. Setting or clearing it is a tree change, so it is
 * stated and confirmed first.
 */
function DefaultBlock({ provider }: { provider: NetworkDnsProvider }) {
    const tree = useTree()
    const info = companyDefault(tree.state, provider.id)
    const [confirming, setConfirming] = useState<'set' | 'clear' | null>(null)
    const rootId = info.rootId
    const problem =
        rootId === null
            ? null
            : validateWrite(
                  tree.state,
                  rootId,
                  'domains.dnsProvider',
                  provider.id
              )

    let body: ReactNode
    if (!tree.restored) {
        body = tree.isError ? (
            <p className="text-muted-foreground">
                The groups could not be read, so whether this account is the
                company default is not known.
            </p>
        ) : (
            <SkeletonCard lines={2} />
        )
    } else if (rootId === null) {
        body = (
            <p className="text-muted-foreground">
                The group tree has no root group, so there is no company
                default.
            </p>
        )
    } else if (info.isDefault) {
        body = (
            <div className="space-y-3">
                <p>
                    Every group that does not choose its own account writes its
                    records through this account.
                    {info.enforced
                        ? ' The value is enforced here, so no group below can choose another.'
                        : ''}
                </p>
                {info.overrides.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No group below chooses another account.
                    </p>
                ) : (
                    <div className="space-y-1">
                        <p className="text-sm">
                            {`${String(info.overrides.length)} ${info.overrides.length === 1 ? 'group chooses' : 'groups choose'} another account:`}
                        </p>
                        <ul className="text-sm">
                            {info.overrides.map((override) => (
                                <li key={override.groupId}>
                                    <AppLink
                                        href={groupSettingsHref(override.path)}
                                        className="text-primary font-medium hover:underline"
                                    >
                                        {override.path}
                                    </AppLink>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                <Button
                    size="sm"
                    onClick={() => {
                        setConfirming('clear')
                    }}
                >
                    Clear this default
                </Button>
            </div>
        )
    } else {
        body = (
            <div className="space-y-3">
                <p>
                    {info.currentId === null
                        ? 'No account is the company default. Each group chooses its own account, or none, and the platform uses no DNS account where none is chosen.'
                        : 'Another account is the company default. Groups that do not choose their own account write through it.'}
                </p>
                {problem === null ? null : (
                    <p className="text-muted-foreground text-sm">{problem}</p>
                )}
                <Button
                    size="sm"
                    variant="primary"
                    disabled={problem !== null}
                    onClick={() => {
                        setConfirming('set')
                    }}
                >
                    Use as the company default
                </Button>
            </div>
        )
    }

    return (
        <Panel
            title="Company default"
            description="The DNS account groups inherit when they do not choose one themselves."
            padded
        >
            {body}

            <ConfirmDialog
                open={confirming === 'set'}
                onOpenChange={(open) => {
                    if (!open) setConfirming(null)
                }}
                title={`Make ${provider.name} the company default?`}
                consequence="Every group that does not choose its own DNS account writes its records through this account. A group that already chooses another account keeps its choice."
                confirmLabel="Make it the default"
                onConfirm={() => {
                    if (rootId === null) return
                    tree.apply(
                        (current) =>
                            setSetting(
                                current,
                                rootId,
                                'domains.dnsProvider',
                                provider.id
                            ),
                        `${provider.name} is the company default`
                    )
                }}
            />

            <ConfirmDialog
                open={confirming === 'clear'}
                onOpenChange={(open) => {
                    if (!open) setConfirming(null)
                }}
                title="Clear the company default?"
                consequence="The root group stops choosing an account, so groups inherit from nothing and the platform uses no DNS account where none is chosen. Records already written are not touched."
                confirmLabel="Clear the default"
                onConfirm={() => {
                    if (rootId === null) return
                    tree.apply(
                        (current) =>
                            removeSetting(
                                current,
                                rootId,
                                'domains.dnsProvider'
                            ),
                        'Cleared the company default'
                    )
                }}
            />
        </Panel>
    )
}

function EdgeBlock({ provider }: { provider: NetworkDnsProvider }) {
    const tunnels = useNetworkTunnels()
    const overview = useNetworkOverview()
    const canRunTunnels = capabilitiesOf(provider).includes('tunnels')

    let body: ReactNode
    if (!canRunTunnels) {
        body = (
            <p className="text-muted-foreground">
                This account is not set to run tunnels, so the public lane
                cannot run on it. Turn on “Run tunnels” with Edit to change
                that.
            </p>
        )
    } else if (tunnels.data === undefined) {
        body = tunnels.isError ? (
            <NotChecked
                sources={['the tunnels']}
                onRetry={() => void tunnels.refetch()}
            >
                Whether the public lane runs on this account is not known.
            </NotChecked>
        ) : (
            <SkeletonCard lines={2} />
        )
    } else {
        const carries = carriesPublicEdge(tunnels.data, provider.id)
        const account = tunnels.data.accounts.find(
            (entry) => entry.providerId === provider.id
        )
        if (carries === null) {
            body = (
                <NotChecked
                    sources={['the tunnels']}
                    onRetry={() => void tunnels.refetch()}
                >
                    Not everything could be read, so it is not known whether the
                    public lane runs on this account.
                </NotChecked>
            )
        } else if (!carries) {
            body = (
                <p className="text-muted-foreground">
                    The public lane does not run on a tunnel of this account.
                </p>
            )
        } else {
            const tunnel = carryingTunnel(account)
            const lane = overview.data?.lanes.find(
                (entry) => entry.key === 'public'
            )
            const edge = lane?.edge ?? null
            const tunnelState =
                tunnel === undefined ? null : tunnelMark(tunnel.status)
            const edgeState = edge === null ? null : edgeMark(edge.health)
            const laneState = lane === undefined ? null : laneMark(lane)
            const items: KeyValueItem[] = [
                {
                    label: 'Tunnel',
                    value:
                        tunnel === undefined
                            ? null
                            : (tunnel.name ?? 'Unnamed tunnel'),
                },
                {
                    label: 'Tunnel state',
                    value:
                        tunnelState === null ? null : (
                            <StatusMark
                                tone={tunnelState.tone}
                                word={tunnelState.word}
                            />
                        ),
                    hidden: tunnelState === null,
                },
                {
                    label: 'Edge health',
                    value:
                        edgeState === null ? null : (
                            <StatusMark
                                tone={edgeState.tone}
                                word={edgeState.word}
                            />
                        ),
                    hidden: edgeState === null,
                },
                {
                    label: 'Public lane',
                    value:
                        laneState === null ? null : (
                            <StatusMark
                                tone={laneState.tone}
                                word={laneState.word}
                            />
                        ),
                    hidden: laneState === null,
                },
                {
                    label: 'Hostname',
                    value: lane?.hostname ?? null,
                    mono: true,
                    hidden: lane === undefined,
                },
                {
                    label: 'Detail',
                    value: edge?.detail ?? null,
                    hidden: edge?.detail === null || edge === null,
                },
            ]
            body = (
                <div className="space-y-3">
                    <p>
                        The public lane runs on a tunnel of this account. Taking
                        the tunnel or the account away takes the lane down.
                    </p>
                    <KeyValueList items={items} />
                </div>
            )
        }
    }

    return (
        <Panel
            title="Edge"
            description="Whether the public lane reaches the platform through this account."
            padded
            actions={
                canRunTunnels ? (
                    <Button asChild size="sm">
                        <AppLink href={providerHref(provider.id, 'tunnels')}>
                            Open the tunnels
                        </AppLink>
                    </Button>
                ) : undefined
            }
        >
            {body}
        </Panel>
    )
}

function DnsBlock({ provider }: { provider: NetworkDnsProvider }) {
    const overview = useNetworkOverview()
    const hasZones = capabilitiesOf(provider).includes('zones')
    const domain = overview.data?.settings?.publicDomain ?? null
    const inspect = useInspectDomain(
        { providerId: provider.id, domain: domain ?? '' },
        hasZones && usable(provider) && domain !== null
    )

    let body: ReactNode
    let zoneLink: string | null = null
    if (!hasZones) {
        body = (
            <p className="text-muted-foreground">
                This account is not set to manage DNS records. Turn on “Manage
                DNS records” with Edit to change that.
            </p>
        )
    } else if (overview.data === undefined) {
        body = overview.isError ? (
            <NotChecked
                sources={['the lanes']}
                onRetry={() => void overview.refetch()}
            >
                The platform’s domain is not known.
            </NotChecked>
        ) : (
            <SkeletonCard lines={2} />
        )
    } else if (
        overview.data.notChecked.includes('ingress') ||
        overview.data.settings === null
    ) {
        body = (
            <NotChecked
                sources={['the lanes']}
                onRetry={() => void overview.refetch()}
            >
                The platform’s domain could not be read.
            </NotChecked>
        )
    } else if (domain === null) {
        body = (
            <p className="text-muted-foreground">
                The platform has no public domain yet, so it writes no records
                for the public lane. A domain is chosen when the public lane is
                set up, on the Network overview.
            </p>
        )
    } else if (!usable(provider)) {
        body = (
            <p className="text-muted-foreground">
                The platform’s domain is{' '}
                <span className="text-foreground font-medium">{domain}</span>.
                This account cannot be asked about it until its token is
                accepted.
            </p>
        )
    } else if (inspect.data === undefined) {
        body = inspect.isError ? (
            <NotChecked
                sources={['the domain check']}
                onRetry={() => void inspect.refetch()}
            >
                The account could not be asked about {domain}.
            </NotChecked>
        ) : (
            <p className="text-muted-foreground" role="status">
                Asking the provider about {domain}
            </p>
        )
    } else {
        const state = inspect.data
        zoneLink =
            state.zone === null
                ? null
                : providerHref(provider.id, 'zones', state.zone.id)
        const mark =
            state.status === 'zone'
                ? { tone: 'live' as const, word: 'Owns the zone' }
                : state.status === 'parent-zone'
                  ? { tone: 'idle' as const, word: 'Owns the parent zone' }
                  : { tone: 'fault' as const, word: 'Does not own it' }
        body = (
            <div className="space-y-2">
                <p>
                    The platform’s domain is{' '}
                    <span className="font-medium">{domain}</span>.
                </p>
                <StatusMark tone={mark.tone} word={mark.word} />
                <p className="text-muted-foreground">{state.detail}</p>
            </div>
        )
    }

    return (
        <Panel
            title="DNS"
            description="Whether this account holds the domain the platform is served on."
            padded
            actions={
                hasZones ? (
                    <Button asChild size="sm">
                        <AppLink
                            href={
                                zoneLink ?? providerHref(provider.id, 'zones')
                            }
                        >
                            {zoneLink === null
                                ? 'Open the zones'
                                : 'Open the zone'}
                        </AppLink>
                    </Button>
                ) : undefined
            }
        >
            {body}
        </Panel>
    )
}

function UsedByBlock({ provider }: { provider: NetworkDnsProvider }) {
    const usage = useProviderUsage(provider.id)
    let body: ReactNode
    if (usage === null) {
        body = <SkeletonCard lines={2} />
    } else if (usage.groups.length === 0 && usage.services.length === 0) {
        body = (
            <p className="text-muted-foreground">
                No group or service points at this account. To use it, choose it
                as the DNS provider in a group’s Domains settings.
            </p>
        )
    } else {
        body = (
            <ul className="divide-border divide-y">
                {usage.groups.map((use) => (
                    <li
                        key={use.groupId}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
                    >
                        <AppLink
                            href={groupSettingsHref(use.path)}
                            className="font-medium underline-offset-2 hover:underline"
                        >
                            {use.path}
                        </AppLink>
                        <span className="text-muted-foreground text-sm">
                            {use.setHere
                                ? 'DNS provider is set on this group'
                                : `Inherited from ${use.fromPath ?? 'a group above'}`}
                        </span>
                    </li>
                ))}
                {usage.services.map((use) => (
                    <li
                        key={use.serviceId}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
                    >
                        <AppLink
                            href={ServicesServiceId({
                                serviceId: use.serviceId,
                            })}
                            className="font-medium underline-offset-2 hover:underline"
                        >
                            {use.path}
                        </AppLink>
                        <span className="text-muted-foreground text-sm">
                            Service sets the DNS provider itself
                        </span>
                    </li>
                ))}
            </ul>
        )
    }
    return (
        <Panel
            title="Used by"
            meta={
                usage === null
                    ? undefined
                    : String(usage.groups.length + usage.services.length)
            }
            description="The groups whose DNS records are written through this account."
            padded
        >
            {body}
        </Panel>
    )
}

function FactsBlock({ provider }: { provider: NetworkDnsProvider }) {
    const kind = kindOf(provider)
    const yes = (value: boolean) => (value ? 'Yes' : 'No')
    return (
        <Panel title="Account" padded>
            <KeyValueList
                items={[
                    { label: 'Provider', value: kind.label },
                    {
                        label: 'Account id',
                        value:
                            provider.accountId ??
                            'Not reported by the provider',
                        mono: provider.accountId !== null,
                    },
                    {
                        label: 'Token',
                        value: <TokenLine provider={provider} />,
                    },
                    {
                        label: 'Last checked',
                        value: (
                            <Time value={provider.checkedAt} mode="absolute" />
                        ),
                        hidden: provider.checkedAt === null,
                    },
                    { label: 'Switched on', value: yes(provider.isActive) },
                    {
                        label: 'Manages DNS records',
                        value: yes(provider.dnsManagement),
                    },
                    {
                        label: 'Runs tunnels',
                        value: yes(provider.tunnelManagement),
                    },
                    {
                        label: 'Last problem',
                        value: provider.error,
                        hidden: provider.error === null,
                    },
                ]}
            />
        </Panel>
    )
}
