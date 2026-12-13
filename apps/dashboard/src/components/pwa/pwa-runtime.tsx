'use client'

import { X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button, InlineAlert } from '@deployer/ui/dashboard'

import { formatCachedAt } from '@/lib/offline/cache'
import { useOnline } from '@/lib/offline/use-online'
import {
    useOfflineServed,
    useServiceWorkerUpdate,
} from '@/lib/offline/use-sw-message'

/**
 * The browser's install prompt. It is not in the DOM lib yet: Chrome fires it, Safari
 * does not implement it, and `prompt()` resolves once the user answers.
 */
interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>
    readonly userChoice: Promise<{
        outcome: 'accepted' | 'dismissed'
        platform: string
    }>
}

function isStandalone(): boolean {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(display-mode: standalone)').matches
}

/**
 * The installable/offline shell, mounted once for the whole console.
 *
 * It does three jobs and never pretends to do a fourth:
 * - registers `/sw.js` (production only: a dev worker would cache hot-reload assets);
 * - says when the screen is offline and names the cached data's age, or says that no
 *   cached response has been served yet;
 * - offers the waiting update and the install prompt.
 *
 * Writes are refused by the worker and by each mutation's offline guard; this component
 * only tells the truth about the state.
 */
export function PwaRuntime() {
    const online = useOnline()
    const served = useOfflineServed()
    const [registration, setRegistration] =
        useState<ServiceWorkerRegistration | null>(null)
    const update = useServiceWorkerUpdate(registration)
    const [installEvent, setInstallEvent] =
        useState<BeforeInstallPromptEvent | null>(null)
    const [installDismissed, setInstallDismissed] = useState(false)
    const [installed, setInstalled] = useState(false)

    useEffect(() => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator))
            return
        if (process.env.NODE_ENV !== 'production') return
        let cancelled = false
        navigator.serviceWorker
            .register('/sw.js', { scope: '/', updateViaCache: 'none' })
            .then((next) => {
                if (!cancelled) setRegistration(next)
                return next.update()
            })
            .catch(() => {
                /* registration is an enhancement; the console still works without it */
            })
        return () => {
            cancelled = true
        }
    }, [])

    useEffect(() => {
        const onPrompt = (event: Event) => {
            event.preventDefault()
            setInstallEvent(event as BeforeInstallPromptEvent)
        }
        const onInstalled = () => {
            setInstalled(true)
            setInstallEvent(null)
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- display-mode is browser state read after mount
        setInstalled(isStandalone())
        window.addEventListener('beforeinstallprompt', onPrompt)
        window.addEventListener('appinstalled', onInstalled)
        return () => {
            window.removeEventListener('beforeinstallprompt', onPrompt)
            window.removeEventListener('appinstalled', onInstalled)
        }
    }, [])

    const install = () => {
        if (installEvent === null) return
        const prompt = installEvent
        setInstallEvent(null)
        prompt.prompt().catch(() => {
            /* the user dismissed the native prompt; nothing to report */
        })
    }

    const offlineTitle =
        served === null
            ? 'Offline — read-only; no cached response has been served yet'
            : `Offline — showing data cached at ${formatCachedAt(served.cachedAt)}`

    return (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col gap-2 p-3 sm:p-4">
            {online ? null : (
                <div className="pointer-events-auto mx-auto w-full max-w-2xl">
                    <InlineAlert tone="warn" title={offlineTitle}>
                        Writes are refused while offline and nothing is queued.
                        Reconnect, then act.
                    </InlineAlert>
                </div>
            )}

            {update.ready ? (
                <div className="pointer-events-auto mx-auto w-full max-w-2xl">
                    <InlineAlert
                        tone="info"
                        title="A new version of Deployer is ready"
                        action={
                            <Button size="sm" onClick={update.apply}>
                                Reload
                            </Button>
                        }
                    >
                        Reload to use it. Unsaved form input is lost.
                    </InlineAlert>
                </div>
            ) : null}

            {installEvent !== null && !installed && !installDismissed ? (
                <section
                    aria-label="Install Deployer"
                    className="bg-card border-border pointer-events-auto mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
                >
                    <div className="min-w-0">
                        <p className="font-medium">Install Deployer</p>
                        <p className="text-muted-foreground text-sm">
                            Add the console to your home screen for approvals
                            and offline reads.
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button
                            variant="quiet"
                            size="sm"
                            onClick={() => {
                                setInstallDismissed(true)
                            }}
                        >
                            <X aria-hidden />
                            Not now
                        </Button>
                        <Button variant="primary" size="sm" onClick={install}>
                            Install
                        </Button>
                    </div>
                </section>
            ) : null}
        </div>
    )
}
