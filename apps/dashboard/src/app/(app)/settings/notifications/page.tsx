'use client'

import { useNotificationPrefs, useSetDigest, useSetQuietHours, useSetRoute } from '@/domains/notifications/hooks'
import {
    DIGEST_LABEL,
    DIGESTS,
    isTime,
    ROUTE_LABEL,
    ROUTES,
    type Digest,
    type NotificationEvent,
    type Route,
} from '@/domains/notifications/mock-data'
import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Button,
    DataTable,
    Field,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    Switch,
    TextInput,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

function toDigest(value: string): Digest {
    return DIGESTS.find((digest) => digest === value) ?? 'off'
}

/**
 * Notifications: what reaches you and how. Routing per event (inbox, email, push), a digest,
 * and quiet hours. The channels the platform sends alerts to (Slack, Discord, webhooks) are
 * shared and live under Integrations.
 */
export default function NotificationsPage() {
    const query = useNotificationPrefs()
    const setRoute = useSetRoute()
    const setDigest = useSetDigest()
    const setQuiet = useSetQuietHours()
    const data = query.data

    const routeColumns: DataTableColumn<NotificationEvent>[] = ROUTES.map(
        (route: Route) => ({
            id: route,
            header: ROUTE_LABEL[route],
            align: 'end' as const,
            width: '6rem',
            cell: (event: NotificationEvent) => (
                <Switch
                    aria-label={`${ROUTE_LABEL[route]} for: ${event.label}`}
                    checked={event.routes[route]}
                    disabled={setRoute.pending}
                    onCheckedChange={(on) => {
                        setRoute.mutate({ eventId: event.id, route, on })
                    }}
                />
            ),
        })
    )

    return (
        <PageFrame>
            <PageHeader
                title="Notifications"
                description="Choose which events reach you, and through which route."
                actions={
                    <Button asChild variant="secondary">
                        <AppLink href="/settings/integrations/notifications">Manage channels</AppLink>
                    </Button>
                }
            />
            <PreviewNote what="Your notification routing">
                <p>
                    Your notification routing is sample data and resets on reload. The shared
                    channels under Integrations are real.
                </p>
            </PreviewNote>

            <Panel title="Events" description="Each switch turns one route on or off for that event.">
                <DataTable
                    caption="Notification events and routes"
                    rows={data?.events ?? []}
                    getRowId={(event) => event.id}
                    minWidth={560}
                    columns={[
                        {
                            id: 'event',
                            header: 'Event',
                            primary: true,
                            cell: (event) => (
                                <span>
                                    {event.label}
                                    <span className="text-muted-foreground block text-xs font-normal">
                                        {event.description}
                                    </span>
                                </span>
                            ),
                        },
                        ...routeColumns,
                    ]}
                    loading={query.isPending && !query.isError}
                    error={
                        query.isError && !data ? (
                            <ReadError what="your notification settings" onRetry={() => void query.refetch()} />
                        ) : undefined
                    }
                />
            </Panel>

            <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Digest" padded description="One summary instead of a message per event.">
                    <Field label="Send a digest" hint="Events already sent to you are not repeated in the digest.">
                        <Select
                            value={data?.digest ?? 'off'}
                            disabled={data === undefined}
                            onValueChange={(value) => {
                                setDigest.mutate(toDigest(value))
                            }}
                            options={DIGESTS.map((digest) => ({
                                value: digest,
                                label: DIGEST_LABEL[digest],
                            }))}
                        />
                    </Field>
                </Panel>

                <Panel title="Quiet hours" padded description="Push and email wait until the quiet period ends. The inbox always fills.">
                    <div className="space-y-4">
                        <Switch
                            label="Hold push and email during quiet hours"
                            checked={data?.quietHours.enabled ?? false}
                            disabled={data === undefined}
                            onCheckedChange={(enabled) => {
                                setQuiet.mutate({ enabled })
                            }}
                        />
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                                label="From"
                                error={
                                    data !== undefined && !isTime(data.quietHours.from)
                                        ? 'Enter a time like 22:00'
                                        : undefined
                                }
                            >
                                <TextInput
                                    type="time"
                                    value={data?.quietHours.from ?? '22:00'}
                                    disabled={data === undefined || !data.quietHours.enabled}
                                    onChange={(event) => {
                                        setQuiet.mutate({ from: event.target.value })
                                    }}
                                />
                            </Field>
                            <Field
                                label="Until"
                                error={
                                    data !== undefined && !isTime(data.quietHours.to)
                                        ? 'Enter a time like 07:00'
                                        : undefined
                                }
                            >
                                <TextInput
                                    type="time"
                                    value={data?.quietHours.to ?? '07:00'}
                                    disabled={data === undefined || !data.quietHours.enabled}
                                    onChange={(event) => {
                                        setQuiet.mutate({ to: event.target.value })
                                    }}
                                />
                            </Field>
                        </div>
                    </div>
                </Panel>
            </div>
        </PageFrame>
    )
}
