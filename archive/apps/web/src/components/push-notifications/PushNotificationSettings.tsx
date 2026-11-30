'use client'

import { Bell, BellOff, Send } from 'lucide-react'
import { useState, useEffect, useCallback, useSyncExternalStore } from 'react'

import { logger } from '@n0safe-labs/logger'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { Time } from '@/components/dashboard/relative-time'
import { usePushActions, usePushNotifications } from '@/domains/push/hooks'
import {
    ensurePushWorker,
    usePushNotificationSupport,
} from '@/domains/push/utils'
import { notify } from '@/lib/notify'

// Helper to convert VAPID key from base64 to Uint8Array
function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
    const base64 = (base64String + padding)
        .replace(/-/g, '+')
        .replace(/_/g, '/')

    const rawData = window.atob(base64)
    const outputArray = new Uint8Array(rawData.length)

    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i)
    }
    return outputArray
}

// Helper to get device name from user agent
function subscribeNoop(): () => void {
    return () => undefined
}

function getBrowserPermission(): NotificationPermission {
    return 'Notification' in window ? Notification.permission : 'default'
}

function getDeviceName(): string {
    const ua = navigator.userAgent
    if (ua.includes('Chrome')) return 'Chrome'
    if (ua.includes('Firefox')) return 'Firefox'
    if (ua.includes('Safari')) return 'Safari'
    if (ua.includes('Edge')) return 'Edge'
    return 'Unknown Browser'
}

/**
 * Push Notification Settings Component
 * Allows users to enable/disable push notifications and send test notifications
 */
export function PushNotificationSettings() {
    // Use composite hook for all push notification functionality
    const push = usePushNotifications()
    const actions = usePushActions()
    const isSupported = usePushNotificationSupport()

    // Notification permission: read from the browser (server snapshot is 'default'),
    // overridden by the answer to our own request so the UI updates immediately.
    const browserPermission = useSyncExternalStore(
        subscribeNoop,
        getBrowserPermission,
        () => 'default'
    )
    const [requestedPermission, setRequestedPermission] =
        useState<NotificationPermission | null>(null)
    const permission = requestedPermission ?? browserPermission

    const requestPermission = useCallback(async () => {
        if ('Notification' in window) {
            const result = await Notification.requestPermission()
            setRequestedPermission(result)
            return result
        }
        return 'denied'
    }, [])

    const isGranted = permission === 'granted'

    // Register the worker before anyone subscribes: a push with no worker has
    // nowhere to land, and the browser cannot show it.
    useEffect(() => {
        if (!isSupported) return
        void ensurePushWorker()
    }, [isSupported])

    // Subscription state
    const [isSubscribed, setIsSubscribed] = useState(false)
    const [currentSubscription, setCurrentSubscription] =
        useState<PushSubscription | null>(null)

    // Check current subscription status
    useEffect(() => {
        if (!isSupported) return

        const checkSubscription = async () => {
            try {
                const registration = await navigator.serviceWorker.ready
                const browserSubscription =
                    await registration.pushManager.getSubscription()

                const backendSubscriptions =
                    push.subscriptions?.subscriptions ?? []
                const isBackendSubscribed = browserSubscription
                    ? backendSubscriptions.some(
                          (sub) => sub.endpoint === browserSubscription.endpoint
                      )
                    : false

                if (browserSubscription && !isBackendSubscribed) {
                    setIsSubscribed(false)
                    setCurrentSubscription(null)
                } else {
                    setCurrentSubscription(browserSubscription)
                    setIsSubscribed(isBackendSubscribed)
                }
            } catch (error) {
                logger.error('Error checking push subscription', { error })
            }
        }

        void checkSubscription()
    }, [isSupported, push.subscriptions])

    // Subscribe action
    const subscribe = useCallback(async () => {
        if (!isSupported) {
            notify.failed('Push notifications are not supported in your browser')
            return
        }

        try {
            const permissionResult = await Notification.requestPermission()
            if (permissionResult !== 'granted') {
                notify.failed(
                    'Push permission denied',
                    'The browser refused the notification permission.'
                )
                return
            }

            const registration = await ensurePushWorker()
            if (registration === null) {
                throw new Error(
                    'The push service worker could not be registered'
                )
            }
            await navigator.serviceWorker.ready

            const { publicKey } = push.publicKey ?? { publicKey: '' }
            if (!publicKey) {
                throw new Error('Failed to get VAPID public key')
            }

            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(
                    publicKey
                ) as BufferSource,
            })

            await actions.subscribe.mutateAsync({
                endpoint: subscription.endpoint,
                keys: {
                    p256dh: subscription.toJSON().keys?.p256dh ?? '',
                    auth: subscription.toJSON().keys?.auth ?? '',
                },
                deviceName: getDeviceName(),
                userAgent: navigator.userAgent,
            })

            setCurrentSubscription(subscription)
            setIsSubscribed(true)
        } catch (error) {
            logger.error('Failed to subscribe', { error })
            notify.failed(
                'Failed to subscribe to notifications',
                error instanceof Error ? error.message : undefined
            )
        }
    }, [isSupported, push.publicKey, actions.subscribe])

    // Unsubscribe action
    const unsubscribe = useCallback(async () => {
        if (!currentSubscription) return

        try {
            await actions.unsubscribe.mutateAsync({
                endpoint: currentSubscription.endpoint,
            })

            await currentSubscription.unsubscribe()
            setCurrentSubscription(null)
            setIsSubscribed(false)
        } catch (error) {
            logger.error('Failed to unsubscribe', { error })
            notify.failed(
                'Failed to unsubscribe from notifications',
                error instanceof Error ? error.message : undefined
            )
        }
    }, [currentSubscription, actions.unsubscribe])

    // Send test notification
    const sendTest = useCallback(async () => {
        try {
            await actions.sendTest.mutateAsync({})
        } catch (error) {
            logger.error('Failed to send test notification', { error })
        }
    }, [actions.sendTest])

    const isLoading =
        push.isLoading.publicKey ||
        actions.subscribe.isPending ||
        actions.unsubscribe.isPending
    const isSendingTest = actions.sendTest.isPending
    const subscriptions = push.subscriptions?.subscriptions ?? []

    if (!isSupported) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>Push Notifications</CardTitle>
                    <CardDescription>
                        Push notifications are not supported in your browser
                    </CardDescription>
                </CardHeader>
            </Card>
        )
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Bell aria-hidden className="size-5" />
                    Push Notifications
                </CardTitle>
                <CardDescription>
                    Manage your push notification preferences
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {/* Permission Status */}
                <div className="flex items-center justify-between">
                    <div>
                        <p className="font-medium">Permission Status</p>
                        <p className="text-muted-foreground text-sm">
                            {permission === 'granted' && '✓ Granted'}
                            {permission === 'denied' && '✗ Denied'}
                            {permission === 'default' && 'Not yet requested'}
                        </p>
                    </div>
                    {permission === 'default' && (
                        <Button
                            onClick={() => {
                                void requestPermission()
                            }}
                            variant="outline"
                        >
                            Request Permission
                        </Button>
                    )}
                </div>

                {/* Subscription Status */}
                <div className="flex items-center justify-between">
                    <div>
                        <p className="font-medium">Subscription Status</p>
                        <p className="text-muted-foreground text-sm">
                            {isSubscribed ? 'Subscribed' : 'Not subscribed'}
                        </p>
                    </div>
                    {isGranted && (
                        <Button
                            onClick={() => {
                                void (isSubscribed
                                    ? unsubscribe()
                                    : subscribe())
                            }}
                            disabled={isLoading}
                            variant={isSubscribed ? 'destructive' : 'default'}
                        >
                            {isLoading ? (
                                'Loading...'
                            ) : isSubscribed ? (
                                <>
                                    <BellOff aria-hidden className="mr-2 size-4" />
                                    Disable Notifications
                                </>
                            ) : (
                                <>
                                    <Bell aria-hidden className="mr-2 size-4" />
                                    Enable Notifications
                                </>
                            )}
                        </Button>
                    )}
                </div>

                {/* Statistics */}
                {isSubscribed && push.stats && (
                    <div className="space-y-2 rounded-lg border p-4">
                        <p className="font-medium">Statistics</p>
                        <div className="grid grid-cols-2 gap-4 text-sm">
                            <div>
                                <p className="text-muted-foreground">
                                    Active Devices
                                </p>
                                <p className="text-2xl font-bold">
                                    {push.stats.activeSubscriptions}
                                </p>
                            </div>
                            <div>
                                <p className="text-muted-foreground">
                                    Total Subscriptions
                                </p>
                                <p className="text-2xl font-bold">
                                    {push.stats.totalSubscriptions}
                                </p>
                            </div>
                        </div>
                        {push.stats.devices.length > 0 && (
                            <div className="mt-4">
                                <p className="mb-2 text-sm font-medium">
                                    Your Devices
                                </p>
                                <ul className="space-y-1">
                                    {push.stats.devices.map((device, index) => (
                                        <li
                                            key={index}
                                            className="text-muted-foreground text-sm"
                                        >
                                            {device.deviceName} - Last used:{' '}
                                            <Time iso={device.lastUsed} />
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                )}

                {/* Test Notification */}
                {isSubscribed && (
                    <div className="flex items-center justify-between border-t pt-4">
                        <div>
                            <p className="font-medium">Test Notification</p>
                            <p className="text-muted-foreground text-sm">
                                Send a test notification to all your devices
                            </p>
                        </div>
                        <Button
                            onClick={() => {
                                void sendTest()
                            }}
                            disabled={isSendingTest}
                            variant="outline"
                        >
                            {isSendingTest ? (
                                'Sending...'
                            ) : (
                                <>
                                    <Send aria-hidden className="mr-2 size-4" />
                                    Send Test
                                </>
                            )}
                        </Button>
                    </div>
                )}

                {/* Active Subscriptions List */}
                {subscriptions.length > 0 && (
                    <div className="border-t pt-4">
                        <p className="mb-2 font-medium">Active Subscriptions</p>
                        <div className="space-y-2">
                            {subscriptions.map((sub) => (
                                <div
                                    key={sub.id}
                                    className="bg-muted rounded-lg p-2 text-sm"
                                >
                                    <p className="font-medium">
                                        {sub.deviceName ?? 'Unknown Device'}
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        {sub.userAgent &&
                                        sub.userAgent.length > 50
                                            ? sub.userAgent.substring(0, 50) +
                                              '...'
                                            : (sub.userAgent ??
                                              'No user agent')}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
