'use client'

import type { IntegrationOutboundWebhook } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useWebhooks } from '@/domains/integrations/hooks'
import { AppLink } from '@/lib/nav/app-link'
import {
    Network,
    SettingsIntegrationsDeliveries,
    SettingsIntegrationsNotifications,
} from '@/routes'

export default function WebhooksPage() {
    const query = useWebhooks()
    const data = query.data
    const retry = () => void query.refetch()
    const wholeFailure = query.isError && !data
    const inboundUnread =
        data?.notChecked.includes('inbound') && data.inbound === null
    const outboundUnread = data?.notChecked.includes('outbound')
    const appsUnread = data?.notChecked.includes('githubApps')
    const inbound = data?.inbound ?? null
    const outbound = data?.outbound ?? []

    return (
        <>
            <Panel
                title="From GitHub"
                description="GitHub calls this address on every push. Reachability is measured now, by calling the address from the platform."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching && !query.isPending}
                        onClick={retry}
                    >
                        Check again
                    </Button>
                }
                padded
            >
                {query.isPending ? (
                    <SkeletonRows rows={3} />
                ) : wholeFailure ? (
                    <ReadError what="the GitHub webhook" onRetry={retry} />
                ) : inboundUnread || inbound === null ? (
                    <NotChecked
                        sources={['the GitHub webhook']}
                        onRetry={retry}
                    />
                ) : (
                    <div className="space-y-4">
                        {inbound.url === null ? (
                            <InlineAlert
                                tone="warn"
                                title="This platform has no public address"
                                action={
                                    <Button asChild variant="secondary">
                                        <AppLink href={Network()}>
                                            Open Network
                                        </AppLink>
                                    </Button>
                                }
                            >
                                GitHub cannot call a webhook until the platform
                                is reachable from the internet.
                            </InlineAlert>
                        ) : null}
                        <KeyValueList
                            items={[
                                {
                                    label: 'Webhook address',
                                    value:
                                        inbound.url === null ? null : (
                                            <MonoId
                                                value={inbound.url}
                                                label="webhook address"
                                            />
                                        ),
                                },
                                {
                                    label: 'Reachability',
                                    value: inbound.reachable ? (
                                        <StatusMark
                                            tone="live"
                                            word={
                                                inbound.latencyMs === null
                                                    ? 'Reachable'
                                                    : `Reachable, ${String(Math.round(inbound.latencyMs))} ms`
                                            }
                                        />
                                    ) : (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <StatusMark
                                                tone="fault"
                                                word="Not reachable"
                                            />
                                            {inbound.error === null ? null : (
                                                <span className="text-muted-foreground text-sm">
                                                    {inbound.error}
                                                </span>
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Public address',
                                    value: inbound.publicUrl,
                                    mono: true,
                                },
                                {
                                    label: 'Internal address',
                                    value: inbound.localUrl,
                                    mono: true,
                                },
                                {
                                    label: 'Checked',
                                    value: <Time value={inbound.checkedAt} />,
                                },
                            ]}
                        />
                        <div className="space-y-1 text-sm">
                            <p className="font-medium">
                                Apps this address serves
                            </p>
                            {appsUnread ? (
                                <NotChecked
                                    sources={['GitHub apps']}
                                    onRetry={retry}
                                />
                            ) : (data?.githubApps.length ?? 0) === 0 ? (
                                <p className="text-muted-foreground">
                                    No GitHub app is connected, so nothing signs
                                    deliveries yet.
                                </p>
                            ) : (
                                <ul className="list-disc pl-5">
                                    {data?.githubApps.map((app) => (
                                        <li key={app.id}>
                                            {app.name}
                                            {app.isActive ? '' : ' (inactive)'}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <p className="text-muted-foreground text-sm">
                            GitHub signs each delivery and the platform checks
                            it with the app's own webhook secret. The platform
                            does not record inbound deliveries; GitHub shows
                            them on the app's Advanced tab.
                        </p>
                    </div>
                )}
            </Panel>

            <Panel
                title="To your systems"
                description="Webhook channels the platform posts alerts to."
                meta={
                    wholeFailure || outboundUnread
                        ? undefined
                        : String(outbound.length)
                }
                actions={
                    <Button asChild variant="secondary">
                        <AppLink
                            href={SettingsIntegrationsNotifications(undefined, {
                                new: 'webhook',
                            })}
                        >
                            Add webhook channel
                        </AppLink>
                    </Button>
                }
            >
                <DataTable<IntegrationOutboundWebhook>
                    caption="Webhook channels"
                    rows={outbound}
                    getRowId={(row) => row.channelId}
                    columns={[
                        {
                            id: 'name',
                            header: 'Channel',
                            primary: true,
                            cell: (row) => (
                                <span className="font-medium">{row.name}</span>
                            ),
                        },
                        {
                            id: 'target',
                            header: 'Address',
                            cell: (row) => (
                                <span className="font-mono text-sm">
                                    {row.maskedTarget ?? 'No address'}
                                </span>
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Sending',
                            cell: (row) => (
                                <StatusMark
                                    tone={row.enabled ? 'live' : 'idle'}
                                    word={row.enabled ? 'On' : 'Paused'}
                                />
                            ),
                        },
                    ]}
                    rowActions={(row) => [
                        {
                            label: 'View delivery log',
                            href: SettingsIntegrationsDeliveries(undefined, {
                                channel: row.channelId,
                            }),
                        },
                        {
                            label: 'Edit channel',
                            href: SettingsIntegrationsNotifications(undefined, {
                                edit: row.channelId,
                            }),
                        },
                    ]}
                    rowActionsLabel={(row) => `Actions for ${row.name}`}
                    link={AppLink}
                    loading={query.isPending}
                    error={
                        wholeFailure ? (
                            <ReadError
                                what="the webhook channels"
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    notChecked={
                        outboundUnread ? (
                            <NotChecked
                                sources={['webhook channels']}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No webhook channel"
                            hint="Add one to post signed alerts to your own endpoint."
                            action={
                                <Button asChild variant="primary">
                                    <AppLink
                                        href={SettingsIntegrationsNotifications(
                                            undefined,
                                            {
                                                new: 'webhook',
                                            }
                                        )}
                                    >
                                        Add webhook channel
                                    </AppLink>
                                </Button>
                            }
                        />
                    }
                    maxHeight="none"
                />
            </Panel>
        </>
    )
}
