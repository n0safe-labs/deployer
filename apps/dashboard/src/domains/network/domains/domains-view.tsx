'use client'

import { useState } from 'react'

import type { NetworkDomainState } from '@deployer/bff-contracts'
import {
    ActionMenu,
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    errorMessage,
    InlineAlert,
    Panel,
    ReadError,
    SearchInput,
    SkeletonRows,
    StatusMark,
    Time,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { useCheckHostname, useInspectDomain, usePrepareDomain } from '../hooks'
import { providerHref } from '../provider/models/provider-model'
import { useZoneProvider } from '../zones/hooks/use-zones'

import {
    describeCheck,
    filterDomains,
    stateOf,
    summarise,
    type DomainEntry,
    type DomainFilter,
    type DomainSummary,
    type DomainUser,
} from './domain-model'
import { useDomainsData } from './use-domains'

/**
 * The Domains tab of a provider account: every domain the platform and the groups use, and whether
 * THIS account has a zone that answers for it. The provider layout draws the header and the tabs;
 * this is the body only.
 */

const GRID =
    'md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_auto] md:gap-4'

export function DomainsView({ providerId }: { providerId: string }) {
    const data = useDomainsData(providerId)
    const { provider, label } = useZoneProvider(providerId)
    const providerName = provider?.name ?? label
    const [filter, setFilter] = useState<DomainFilter>('all')
    const [query, setQuery] = useState('')

    if (data.treeStatus === 'loading') return <LoadingRows what="the domains" />
    if (data.treeStatus === 'error') {
        return (
            <div className="border-border bg-card overflow-hidden rounded-lg border">
                <ReadError
                    what="the groups"
                    onRetry={() => void data.refetchTree()}
                />
            </div>
        )
    }

    const zonesFailed =
        data.zones.isError || (data.zones.data?.notChecked.length ?? 0) > 0
    if (zonesFailed) {
        const detail =
            data.zones.data?.detail ??
            (data.zones.isError ? errorMessage(data.zones.error) : null)
        return (
            <InlineAlert
                tone="warn"
                title={`Could not read this account’s zones: ${detail === null || detail === '' ? 'the provider did not answer' : detail}`}
                action={
                    <Button size="sm" onClick={() => void data.zones.refetch()}>
                        Try again
                    </Button>
                }
            >
                Without its zones, the state of each domain is not known. This
                is not the same as there being none.
            </InlineAlert>
        )
    }
    if (data.entries === null) return <LoadingRows what="the domains" />

    const entries = data.entries
    const summary = summarise(entries)
    const shown = filterDomains(entries, filter, query)

    if (entries.length === 0) {
        const names = data.zoneNames
        const listed = names.slice(0, 5).join(', ')
        const more = names.length - 5
        return (
            <div className="space-y-4">
                {data.overviewFailed ? <PlatformNote /> : null}
                <div className="border-border bg-card rounded-lg border">
                    <EmptyState
                        title="No group uses a domain yet"
                        hint={
                            names.length === 0
                                ? 'Set a domain on a group and it appears here, with whether this account answers for it.'
                                : `This account has ${names.length === 1 ? 'a zone' : 'zones'}: ${listed}${more > 0 ? ` and ${String(more)} more` : ''}. Set one as a group’s domain and it appears here, with its state.`
                        }
                        action={
                            data.rootSettingsHref === null ? undefined : (
                                <Button asChild>
                                    <AppLink href={data.rootSettingsHref}>
                                        Set a domain on the root group
                                    </AppLink>
                                </Button>
                            )
                        }
                    />
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {data.overviewFailed ? <PlatformNote /> : null}
            <ReadinessStrip
                summary={summary}
                filter={filter}
                onFilter={setFilter}
            />
            <Panel
                title="Domains in use"
                meta={`${String(shown.length)} of ${String(entries.length)}`}
                actions={
                    <SearchInput
                        className="w-full sm:w-64"
                        aria-label="Search domains"
                        placeholder="Domain or group name"
                        value={query}
                        onValueChange={setQuery}
                        debounceMs={150}
                    />
                }
            >
                {shown.length === 0 ? (
                    <EmptyState
                        title="No domain matches"
                        hint="Change the search or the filter to see the others."
                        action={
                            <Button
                                onClick={() => {
                                    setFilter('all')
                                    setQuery('')
                                }}
                            >
                                Clear the filter and search
                            </Button>
                        }
                    />
                ) : (
                    <div>
                        <div
                            className={`text-muted-foreground border-border hidden border-b px-4 py-2 text-sm font-medium ${GRID}`}
                        >
                            <span>Domain</span>
                            <span>Used by</span>
                            <span>State</span>
                            <span className="sr-only">Actions</span>
                        </div>
                        <ul className="divide-border divide-y">
                            {shown.map((entry) => (
                                <DomainRow
                                    key={entry.row.domain}
                                    entry={entry}
                                    providerId={providerId}
                                    providerName={providerName}
                                    writeDnsProvider={data.writeDnsProvider}
                                    problemFor={data.problemFor}
                                    onRecheckZones={() =>
                                        void data.zones.refetch()
                                    }
                                />
                            ))}
                        </ul>
                    </div>
                )}
            </Panel>
        </div>
    )
}

function LoadingRows({ what }: { what: string }) {
    return (
        <div role="status" aria-live="polite" aria-busy="true">
            <span className="sr-only">Loading {what}</span>
            <div className="border-border bg-card overflow-hidden rounded-lg border">
                <SkeletonRows rows={5} />
            </div>
        </div>
    )
}

function PlatformNote() {
    return (
        <InlineAlert tone="info" title="The platform’s own domain was not read">
            It is not listed below until the network overview answers. The
            domains your groups use are listed.
        </InlineAlert>
    )
}

// ─── The strip ────────────────────────────────────────────────────────────

function ReadinessStrip({
    summary,
    filter,
    onFilter,
}: {
    summary: DomainSummary
    filter: DomainFilter
    onFilter: (next: DomainFilter) => void
}) {
    const figures: { id: DomainFilter; count: number; label: string }[] = [
        {
            id: 'all',
            count: summary.total,
            label: summary.total === 1 ? 'Domain' : 'Domains',
        },
        {
            id: 'answered',
            count: summary.answered,
            label: 'Answered by this account',
        },
        {
            id: 'unresolved',
            count: summary.unresolved,
            label: 'No zone in this account',
        },
        { id: 'action', count: summary.action, label: 'Need action' },
    ]
    return (
        <div
            role="group"
            aria-label="Domain readiness. Choose a figure to filter the list."
            className="border-border bg-card grid grid-cols-2 overflow-hidden rounded-lg border sm:grid-cols-4"
        >
            {figures.map((figure, index) => {
                const active = filter === figure.id
                return (
                    <button
                        key={figure.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                            onFilter(figure.id)
                        }}
                        className={`border-border hover:bg-muted/60 flex flex-col items-start gap-0.5 p-4 text-left ${active ? 'bg-muted ring-primary ring-2 ring-inset' : ''} ${index % 2 === 0 ? 'border-r' : ''} ${index < 2 ? 'border-b' : ''} sm:border-b-0 sm:border-r sm:last:border-r-0`}
                    >
                        <span className="text-2xl leading-8 font-semibold tabular-nums">
                            {figure.count}
                        </span>
                        <span className="text-muted-foreground text-sm">
                            {figure.label}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}

// ─── One domain ───────────────────────────────────────────────────────────

function DomainRow({
    entry,
    providerId,
    providerName,
    writeDnsProvider,
    problemFor,
    onRecheckZones,
}: {
    entry: DomainEntry
    providerId: string
    providerName: string
    writeDnsProvider: (
        nodeId: string,
        providerId: string,
        label: string
    ) => void
    problemFor: (nodeId: string, providerId: string) => string | null
    onRecheckZones: () => void
}) {
    const { row, assessment } = entry
    const domain = row.domain
    const state = stateOf(assessment, providerName)
    const zone = assessment.zone

    const [inspecting, setInspecting] = useState(false)
    const inspect = useInspectDomain({ providerId, domain }, inspecting)
    const check = useCheckHostname()
    const prepare = usePrepareDomain()
    const [preparing, setPreparing] = useState(false)
    const [gap, setGap] = useState<DomainUser | null>(null)

    const delegation = inspect.data
    const canDelegate = delegation?.status === 'parent-zone'
    const gapProblem = gap === null ? null : problemFor(gap.nodeId, providerId)

    function recheck() {
        onRecheckZones()
        if (inspecting) void inspect.refetch()
        else setInspecting(true)
        if (!check.isIdle) check.mutate({ domain })
    }

    const firstGap = assessment.gaps[0]
    const zoneHref =
        zone === null ? null : providerHref(providerId, 'zones', zone.id)

    const items: ActionMenuItem[] = []
    if (zoneHref !== null && firstGap !== undefined)
        items.push({ label: 'Open the zone', href: zoneHref })
    for (const other of assessment.gaps.slice(1)) {
        items.push({
            label: `Set this account as the DNS provider for ${other.name}`,
            onSelect: () => {
                setGap(other)
            },
        })
    }
    if (canDelegate) {
        items.push({
            label: 'Create the zone and delegate it',
            onSelect: () => {
                setPreparing(true)
            },
        })
    }
    if (assessment.relation !== 'no-zone') {
        items.push({
            label: inspecting ? 'Check delegation again' : 'Check delegation',
            onSelect: recheck,
        })
    }
    items.push({
        label: check.isIdle
            ? 'Check where it resolves'
            : 'Check where it resolves again',
        onSelect: () => {
            check.mutate({ domain })
        },
    })

    return (
        <li className={`space-y-3 p-4 md:space-y-0 ${GRID}`}>
            <div className="min-w-0">
                <p className="text-muted-foreground text-sm md:hidden">
                    Domain
                </p>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-all">{domain}</span>
                    {row.platform ? <Badge>Platform</Badge> : null}
                </div>
            </div>

            <div className="min-w-0">
                <p className="text-muted-foreground text-sm md:hidden">
                    Used by
                </p>
                <ul className="space-y-0.5">
                    {row.users.map((user) => (
                        <li key={user.nodeId}>
                            {user.href === null ? (
                                <span>
                                    {user.kind === 'platform'
                                        ? 'The platform’s public domain'
                                        : user.name}
                                </span>
                            ) : (
                                <AppLink
                                    href={user.href}
                                    className="text-primary font-medium hover:underline"
                                >
                                    {user.name}
                                </AppLink>
                            )}
                            {user.kind === 'service' ? (
                                <span className="text-muted-foreground text-sm">
                                    {' '}
                                    (service)
                                </span>
                            ) : null}
                            {user.kind !== 'platform' &&
                            assessment.zone !== null ? (
                                <span className="text-muted-foreground block text-sm">
                                    {user.dnsProvider === providerId
                                        ? 'Writes to this account'
                                        : user.dnsProvider === null
                                          ? 'No DNS account chosen'
                                          : 'Writes to another account'}
                                </span>
                            ) : null}
                        </li>
                    ))}
                </ul>
            </div>

            <div className="min-w-0 space-y-1.5">
                <p className="text-muted-foreground text-sm md:hidden">State</p>
                <StatusMark tone={state.tone} word={state.word} />
                <p className="text-muted-foreground text-sm">{state.detail}</p>
                {zone !== null && zoneHref !== null ? (
                    <p className="text-sm">
                        <span className="text-muted-foreground">Zone </span>
                        <AppLink
                            href={zoneHref}
                            className="text-primary font-medium hover:underline"
                        >
                            {zone.name}
                        </AppLink>
                    </p>
                ) : null}
                <div aria-live="polite" className="space-y-1.5">
                    {inspecting ? (
                        <DelegationNote
                            domain={domain}
                            pending={inspect.isFetching}
                            failed={inspect.isError}
                            state={delegation}
                        />
                    ) : null}
                    <ResolutionNote check={check} />
                </div>
            </div>

            <div className="flex items-start gap-2 md:justify-end">
                {assessment.relation === 'no-zone' ? (
                    <Button
                        size="sm"
                        onClick={recheck}
                        loading={inspect.isFetching}
                    >
                        Check again
                    </Button>
                ) : firstGap !== undefined ? (
                    <Button
                        size="sm"
                        onClick={() => {
                            setGap(firstGap)
                        }}
                    >
                        {`Set this account as the DNS provider for ${firstGap.name}`}
                    </Button>
                ) : zoneHref !== null ? (
                    <Button size="sm" asChild>
                        <AppLink href={zoneHref}>Open the zone</AppLink>
                    </Button>
                ) : null}
                <ActionMenu
                    items={items}
                    label={`Actions for ${domain}`}
                    link={AppLink}
                />
            </div>

            <ConfirmDialog
                open={preparing}
                onOpenChange={setPreparing}
                title={`Create the zone for ${domain} and delegate it?`}
                consequence={`This creates a zone for ${domain} in ${providerName} and adds the delegation records to ${delegation?.parent?.name ?? 'the parent zone'}, so the new zone answers. The records are marked as the platform’s. Running it again is safe.`}
                confirmLabel="Create and delegate"
                destructive={false}
                pending={prepare.pending}
                onConfirm={() => prepare.mutateAsync({ providerId, domain })}
            >
                <p>
                    {`If ${delegation?.parent?.name ?? 'the parent zone'} is not served by ${providerName} itself, its name servers must also be set at the registrar, or whoever serves the parent, before the new zone is reached. The zone page lists the name servers once it exists.`}
                </p>
            </ConfirmDialog>

            <ConfirmDialog
                open={gap !== null}
                onOpenChange={(open) => {
                    if (!open) setGap(null)
                }}
                title={`Use ${providerName} for ${gap?.name ?? 'this group'}?`}
                consequence={`${gap?.name ?? 'It'} will write the DNS records for ${domain} to ${providerName}. Nothing is written to DNS now. This changes the DNS provider setting of the ${gap?.kind === 'service' ? 'service' : 'group'}, and you can undo it from the message that follows.`}
                confirmLabel="Use this account"
                destructive={false}
                onConfirm={() => {
                    if (gap === null) return
                    const problem = problemFor(gap.nodeId, providerId)
                    if (problem !== null) throw new Error(problem)
                    writeDnsProvider(
                        gap.nodeId,
                        providerId,
                        `Set ${providerName} as the DNS provider for ${gap.name}`
                    )
                }}
            >
                {gapProblem === null ? null : (
                    <p className="text-fault font-medium">{`Cannot change this: ${gapProblem}`}</p>
                )}
            </ConfirmDialog>
        </li>
    )
}

function DelegationNote({
    domain,
    pending,
    failed,
    state,
}: {
    domain: string
    pending: boolean
    failed: boolean
    state: NetworkDomainState | undefined
}) {
    if (state === undefined) {
        return (
            <p className="text-muted-foreground text-sm">
                {pending
                    ? `Checking whether ${domain} can be delegated`
                    : failed
                      ? `Not checked: could not read whether ${domain} is delegated.`
                      : 'Not checked.'}
            </p>
        )
    }
    const text =
        state.status === 'zone'
            ? 'Delegation: this account has its own zone for this name.'
            : state.status === 'parent-zone'
              ? `Delegation: it can get its own zone, delegated from ${state.parent?.name ?? 'the parent zone'}.`
              : 'Delegation: neither it nor a parent zone is in this account.'
    return (
        <p className="text-muted-foreground text-sm">
            {text}
            {state.managedByDeployer
                ? ' The delegation records were created by the platform.'
                : ''}
            {state.detail === '' ? '' : ` ${state.detail}`}
        </p>
    )
}

function ResolutionNote({
    check,
}: {
    check: ReturnType<typeof useCheckHostname>
}) {
    if (check.isPending)
        return (
            <p className="text-muted-foreground text-sm">
                Checking where it resolves
            </p>
        )
    if (check.isError)
        return (
            <p className="text-muted-foreground text-sm">
                Not checked: the resolution check could not run.
            </p>
        )
    if (check.data === undefined) return null
    const model = describeCheck(check.data)
    return (
        <div className="space-y-0.5">
            <StatusMark tone={model.tone} word={model.word} />
            <p className="text-muted-foreground text-sm">
                {model.detail} Checked <Time value={check.data.checkedAt} />.
            </p>
        </div>
    )
}
