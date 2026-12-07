'use client'

import { useCallback, useEffect, useState } from 'react'

import { urlBase64ToBytes } from '../model'

export interface BrowserPushState {
    /** The browser has been inspected (false during the first render, so nothing flashes). */
    checked: boolean
    supported: boolean
    permission: NotificationPermission | 'unsupported'
    /** The push address of this browser's subscription, when it has one. */
    endpoint: string | null
}

const INITIAL: BrowserPushState = {
    checked: false,
    supported: false,
    permission: 'unsupported',
    endpoint: null,
}

function isSupported(): boolean {
    return (
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window
    )
}

/**
 * This browser's side of web push: permission, the worker and the subscription.
 *
 * The page's own state comes from the server (which devices are registered); this is only
 * what the browser knows, so the page can tell "this browser" apart in that list.
 */
export function useBrowserPush() {
    const [state, setState] = useState<BrowserPushState>(INITIAL)

    const refresh = useCallback(async () => {
        if (!isSupported()) {
            setState({
                checked: true,
                supported: false,
                permission: 'unsupported',
                endpoint: null,
            })
            return
        }
        let endpoint: string | null
        try {
            const registration =
                await navigator.serviceWorker.getRegistration('/')
            const subscription =
                await registration?.pushManager.getSubscription()
            endpoint = subscription?.endpoint ?? null
        } catch {
            endpoint = null
        }
        setState({
            checked: true,
            supported: true,
            permission: Notification.permission,
            endpoint,
        })
    }, [])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- notification permission and the push subscription are browser state read after mount
        void refresh()
    }, [refresh])

    /**
     * Ask permission, register the worker and subscribe with the platform's key. Throws an
     * Error whose message says what to do; returns what the server needs to store.
     */
    const subscribe = useCallback(
        async (publicKey: string) => {
            const permission = await Notification.requestPermission()
            if (permission !== 'granted') {
                await refresh()
                throw new Error(
                    'The browser did not allow notifications. Allow them for this site in the browser settings, then try again.'
                )
            }
            let registration: ServiceWorkerRegistration
            try {
                registration = await navigator.serviceWorker.register(
                    '/sw.js',
                    {
                        scope: '/',
                    }
                )
            } catch {
                throw new Error(
                    'The notification worker (/sw.js) could not be registered. Check that this site serves it.'
                )
            }
            await navigator.serviceWorker.ready
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToBytes(
                    publicKey
                ) as BufferSource,
            })
            const json = subscription.toJSON()
            const p256dh = json.keys?.p256dh
            const auth = json.keys?.auth
            if (p256dh === undefined || auth === undefined) {
                throw new Error(
                    'The browser returned an incomplete subscription.'
                )
            }
            await refresh()
            return { endpoint: subscription.endpoint, p256dh, auth }
        },
        [refresh]
    )

    /** Drop this browser's own subscription (after the server forgot it). */
    const release = useCallback(async () => {
        try {
            const registration =
                await navigator.serviceWorker.getRegistration('/')
            const subscription =
                await registration?.pushManager.getSubscription()
            await subscription?.unsubscribe()
        } finally {
            await refresh()
        }
    }, [refresh])

    return { ...state, subscribe, release, refresh }
}
