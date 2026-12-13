'use client'

import { useCallback, useEffect, useState } from 'react'

import { isOfflineServedMessage, type OfflineServedMessage } from './cache'

/** The newest cached response the worker served, for the offline banner. */
export function useOfflineServed(): OfflineServedMessage | null {
    const [served, setServed] = useState<OfflineServedMessage | null>(null)

    useEffect(() => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator))
            return
        const onMessage = (event: MessageEvent) => {
            if (isOfflineServedMessage(event.data)) setServed(event.data)
        }
        // A stamp from a previous offline episode must not be announced as the
        // current episode's age when the tab goes offline again.
        const onOnline = () => {
            setServed(null)
        }
        navigator.serviceWorker.addEventListener('message', onMessage)
        window.addEventListener('online', onOnline)
        return () => {
            navigator.serviceWorker.removeEventListener('message', onMessage)
            window.removeEventListener('online', onOnline)
        }
    }, [])

    return served
}

export interface ServiceWorkerUpdate {
    /** A new worker finished installing and is waiting for this tab to let it take over. */
    readonly ready: boolean
    /** Post SKIP_WAITING and reload once the new worker controls the page. */
    readonly apply: () => void
}

/**
 * The update half of the worker contract.
 *
 * A worker that installs while an old one controls the page waits, which is what
 * makes an update non-destructive. `apply` sends the one message the worker accepts
 * (`SKIP_WAITING`) and reloads on `controllerchange`; a timer is only the fallback
 * for a browser that never fires it.
 */
export function useServiceWorkerUpdate(
    registration: ServiceWorkerRegistration | null
): ServiceWorkerUpdate {
    const [waiting, setWaiting] = useState<ServiceWorker | null>(null)

    useEffect(() => {
        if (registration === null) return
        const sync = () => {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the registration's waiting worker is browser state read after mount
            setWaiting(registration.waiting)
        }
        sync()
        let removeInstalling: (() => void) | undefined
        const onUpdate = () => {
            const installing = registration.installing
            if (installing === null) return
            const onState = () => {
                if (
                    installing.state === 'installed' &&
                    navigator.serviceWorker.controller !== null
                ) {
                    sync()
                }
            }
            installing.addEventListener('statechange', onState)
            removeInstalling = () => {
                installing.removeEventListener('statechange', onState)
            }
        }
        registration.addEventListener('updatefound', onUpdate)
        return () => {
            registration.removeEventListener('updatefound', onUpdate)
            removeInstalling?.()
        }
    }, [registration])

    const apply = useCallback(() => {
        const worker = waiting ?? registration?.waiting ?? null
        if (worker === null) return
        let reloaded = false
        const reload = () => {
            if (reloaded) return
            reloaded = true
            window.location.reload()
        }
        navigator.serviceWorker.addEventListener('controllerchange', reload, {
            once: true,
        })
        worker.postMessage({ type: 'SKIP_WAITING' })
        window.setTimeout(reload, 3_000)
    }, [registration, waiting])

    return { ready: waiting !== null, apply }
}
