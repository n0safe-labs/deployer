'use client'

import type {
    IntegrationChannel,
    IntegrationChannelKind,
} from '@deployer/bff-contracts'
import {
    Button,
    EmptyState,
    InlineAlert,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { PushPanel } from '@/domains/integrations/components/push-panel'
import { useChannels } from '@/domains/integrations/hooks'
import { CHANNEL_KIND_LABEL } from '@/domains/integrations/model'
import { AppLink } from '@/lib/app-link'

const KINDS: readonly IntegrationChannelKind[] = [
    'slack',
    'discord',
    'webhook',
    'push',
    'ntfy',
    'gotify',
    'pushover',
    'mattermost',
    'teams',
    'lark',
    'resend',
    'apprise',
]

interface KindCount {
    total: number
    enabled: number
}

function countByKind(
    channels: readonly IntegrationChannel[]
): Record<IntegrationChannelKind, KindCount> {
    const counts: Record<IntegrationChannelKind, KindCount> = {
        slack: { total: 0, enabled: 0 },
        discord: { total: 0, enabled: 0 },
        webhook: { total: 0, enabled: 0 },
        push: { total: 0, enabled: 0 },
        ntfy: { total: 0, enabled: 0 },
        gotify: { total: 0, enabled: 0 },
        pushover: { total: 0, enabled: 0 },
        mattermost: { total: 0, enabled: 0 },
        teams: { total: 0, enabled: 0 },
        lark: { total: 0, enabled: 0 },
        resend: { total: 0, enabled: 0 },
        apprise: { total: 0, enabled: 0 },
    }
    for (const channel of channels) {
        counts[channel.kind].total += 1
        if (channel.enabled) counts[channel.kind].enabled += 1
    }
    return counts
}

function channelWord(count: number): string {
    return `${String(count)} ${count === 1 ? 'channel' : 'channels'}`
}

/**
 * Settings → Notifications: this person's own push devices, and a read-only view of the shared
 * channels the platform sends alerts through.
 *
 * The platform-channel manager (create/edit/delete/test and the delivery log) lives at
 * `/settings/integrations/notifications`; this page links there instead of keeping a second
 * copy. Per-person quiet hours, digests and event-by-event routing have no store yet, and the
 * page says so rather than drawing controls that do nothing.
 */
export default function NotificationsPage() {
    const channelsQuery = useChannels()
    const data = channelsQuery.data
    const channels = data?.channels ?? []
    const counts = countByKind(channels)
    const total = channels.length
    const enabled = channels.filter((channel) => channel.enabled).length
    const channelsUnread = data?.notChecked.includes('channels')
    const retry = () => void channelsQuery.refetch()

    return (
        <PageFrame>
            <PageHeader
                title="Notifications"
                description="Your own push devices, and the shared channels the platform sends alerts through."
            />

            <InlineAlert
                tone="info"
                title="Per-person routing is not stored yet"
            >
                Quiet hours, digests and event-by-event routing have no
                per-account store. The shared delivery channels below are real;
                manage them under Integrations.
            </InlineAlert>

            <PushPanel />

            <Panel
                title="Platform delivery channels"
                description="Shared Slack, Discord, webhook and push channels. The counts are from the same list the Integrations page manages."
                meta={
                    data === undefined
                        ? undefined
                        : `${channelWord(total)} · ${String(enabled)} enabled`
                }
                actions={
                    <Button asChild variant="secondary">
                        <AppLink href="/settings/integrations/notifications">
                            Manage channels
                        </AppLink>
                    </Button>
                }
            >
                {channelsUnread ? (
                    <div className="p-4">
                        <NotChecked
                            sources={['the platform delivery channels']}
                            onRetry={retry}
                        />
                    </div>
                ) : channelsQuery.isError && data === undefined ? (
                    <ReadError
                        what="the platform delivery channels"
                        onRetry={retry}
                    />
                ) : channelsQuery.isPending && data === undefined ? (
                    <div className="p-4">
                        <SkeletonRows rows={4} />
                    </div>
                ) : total === 0 ? (
                    <div className="p-4">
                        <EmptyState
                            title="No platform channel yet"
                            hint="A shared channel is one place alerts go: a Slack or Discord webhook, a signed webhook, or the devices of named accounts."
                            action={
                                <Button asChild variant="primary">
                                    <AppLink href="/settings/integrations/notifications">
                                        Add a channel
                                    </AppLink>
                                </Button>
                            }
                        />
                    </div>
                ) : (
                    <div className="p-4">
                        <KeyValueList
                            items={KINDS.map((kind) => ({
                                label: CHANNEL_KIND_LABEL[kind],
                                value: `${channelWord(counts[kind].total)} · ${String(
                                    counts[kind].enabled
                                )} enabled`,
                            }))}
                        />
                    </div>
                )}
            </Panel>
        </PageFrame>
    )
}
