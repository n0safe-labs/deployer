'use client'

import { useState } from 'react'

import type {
    IntegrationPushDevice,
    IntegrationPushTest,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    notify,
    NotChecked,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    usePushDevices,
    usePushSubscribe,
    usePushTest,
    usePushUnsubscribe,
} from '../hooks'
import { browserName } from '../model'

import { useBrowserPush } from './browser-push'

/** The caller's own devices: turn notifications on for this browser, test them, remove one. */
export function PushPanel() {
    const query = usePushDevices()
    const browser = useBrowserPush()
    const subscribe = usePushSubscribe()
    const unsubscribe = usePushUnsubscribe({
        label: 'Remove device',
        success: 'Device removed',
    })
    const test = usePushTest()
    const [removing, setRemoving] = useState<IntegrationPushDevice | null>(null)
    const [lastTest, setLastTest] = useState<IntegrationPushTest | null>(null)
    const [turningOn, setTurningOn] = useState(false)

    const data = query.data
    const devices = data?.devices ?? []
    const retry = () => void query.refetch()
    const devicesUnread =
        (query.isError && !data) || data?.notChecked.includes('devices')
    const keyUnread =
        (query.isError && !data) || data?.notChecked.includes('key')
    const thisDevice =
        browser.endpoint === null
            ? undefined
            : devices.find((device) => device.endpoint === browser.endpoint)
    const configured = data?.configured ?? null

    const turnOn = async () => {
        const key = data?.publicKey
        if (key === null || key === undefined) return
        setTurningOn(true)
        try {
            const keys = await browser.subscribe(key)
            subscribe.mutate({
                ...keys,
                deviceName: browserName(navigator.userAgent),
                userAgent: navigator.userAgent,
            })
        } catch (error) {
            notify.failure('turn on notifications', error)
        } finally {
            setTurningOn(false)
        }
    }

    const turnOff = () => {
        if (thisDevice === undefined) return
        unsubscribe.mutate(
            { endpoint: thisDevice.endpoint },
            { onSuccess: () => void browser.release() }
        )
    }

    const sendTest = () => {
        setLastTest(null)
        test.mutate(
            {},
            {
                onSuccess: (result) => {
                    setLastTest(result)
                },
            }
        )
    }

    return (
        <Panel
            title="Your devices"
            description="Browsers that receive push alerts. Alerts reach a device only when a web push channel lists your account."
            meta={devicesUnread ? undefined : String(devices.length)}
            actions={
                <div className="flex flex-wrap gap-2">
                    {thisDevice === undefined ? (
                        <Button
                            variant="primary"
                            loading={turningOn || subscribe.pending}
                            disabled={
                                !browser.supported ||
                                configured !== true ||
                                data?.publicKey == null
                            }
                            onClick={() => void turnOn()}
                        >
                            Turn on notifications here
                        </Button>
                    ) : (
                        <Button
                            variant="secondary"
                            loading={unsubscribe.pending}
                            onClick={turnOff}
                        >
                            Turn off notifications here
                        </Button>
                    )}
                    <Button
                        variant="secondary"
                        loading={test.isPending}
                        disabled={devices.length === 0 || configured !== true}
                        onClick={sendTest}
                    >
                        Send a test notification
                    </Button>
                </div>
            }
        >
            <div className="space-y-3 p-4 pb-0 empty:hidden">
                {browser.checked && !browser.supported ? (
                    <InlineAlert
                        tone="warn"
                        title="This browser cannot receive push"
                    >
                        It lacks service workers or the push API. Use a current
                        Chrome, Edge, Firefox or Safari over https.
                    </InlineAlert>
                ) : null}
                {browser.checked &&
                browser.supported &&
                browser.permission === 'denied' ? (
                    <InlineAlert
                        tone="warn"
                        title="Notifications are blocked for this site"
                    >
                        Allow them in the browser settings, then turn them on
                        here.
                    </InlineAlert>
                ) : null}
                {configured === false ? (
                    <InlineAlert
                        tone="info"
                        title="Push is not set up on this platform"
                    >
                        No VAPID keys are configured, so devices cannot
                        subscribe. Slack, Discord and webhook channels still
                        work.
                    </InlineAlert>
                ) : null}
                {keyUnread ? (
                    <NotChecked sources={['the push key']} onRetry={retry} />
                ) : null}
                {lastTest === null ? null : lastTest.configured ? (
                    <InlineAlert
                        tone={lastTest.failed === 0 ? 'info' : 'warn'}
                        title={`Test sent to ${String(lastTest.sent)} of ${String(lastTest.total)} devices`}
                    >
                        {lastTest.reason ??
                            'Every device accepted the message.'}
                    </InlineAlert>
                ) : (
                    <InlineAlert tone="warn" title="Nothing was sent">
                        {lastTest.reason ??
                            'Push is not set up on this platform.'}
                    </InlineAlert>
                )}
            </div>
            <DataTable<IntegrationPushDevice>
                caption="Your push devices"
                rows={devices}
                getRowId={(device) => device.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Device',
                        primary: true,
                        cell: (device) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <span>
                                    {device.name ??
                                        browserName(device.userAgent)}
                                </span>
                                {device.endpoint === browser.endpoint ? (
                                    <Badge>This browser</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (device) => (
                            <StatusMark
                                tone={device.isActive ? 'live' : 'idle'}
                                word={device.isActive ? 'Active' : 'Inactive'}
                            />
                        ),
                    },
                    {
                        id: 'added',
                        header: 'Added',
                        hideBelow: 'md',
                        cell: (device) => <Time value={device.createdAt} />,
                    },
                    {
                        id: 'lastUsed',
                        header: 'Last alert',
                        hideBelow: 'md',
                        cell: (device) =>
                            device.lastUsedAt === null ? (
                                <span className="text-muted-foreground">
                                    Never
                                </span>
                            ) : (
                                <Time value={device.lastUsedAt} />
                            ),
                    },
                ]}
                rowActions={(device) => [
                    {
                        label: 'Remove device',
                        tone: 'danger',
                        onSelect: () => {
                            setRemoving(device)
                        },
                    },
                ]}
                rowActionsLabel={(device) =>
                    `Actions for ${device.name ?? 'this device'}`
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="your devices" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    devicesUnread && !(query.isError && !data) ? (
                        <NotChecked
                            sources={['your devices']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No device receives push alerts"
                        hint="Turn notifications on in this browser to add it, then list your account on a web push channel."
                    />
                }
                maxHeight="none"
            />
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove ${removing?.name ?? 'this device'}?`}
                consequence="It stops receiving push alerts. Turn notifications on from that browser to add it again."
                confirmLabel="Remove device"
                destructive
                pending={unsubscribe.pending}
                onConfirm={async () => {
                    if (removing === null) return
                    const endpoint = removing.endpoint
                    await unsubscribe.mutateAsync({ endpoint })
                    if (endpoint === browser.endpoint) await browser.release()
                }}
            />
        </Panel>
    )
}
