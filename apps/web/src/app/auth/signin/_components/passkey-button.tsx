'use client'

import { Fingerprint } from 'lucide-react'
import * as React from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { authClient } from '@/lib/auth'

import { readErrorCode } from '../../_utils/copy'
import { getPostSignInTarget } from '../../_utils/url'

function subscribeNoop(): () => void {
    return () => undefined
}

function readIsLastUsed(method: string): boolean {
    try {
        return authClient.isLastUsedLoginMethod(method)
    } catch {
        // The helper is absent when the plugin is not registered.
        return false
    }
}

/** A dismissed OS prompt is not a failure and needs no alert. */
function isCancellation(message: string | undefined): boolean {
    return /cancel|abort|not allowed/i.test(message ?? '')
}

/**
 * "Last used" badge, driven by the Last Login Method plugin (a cookie read, no
 * request). Read after mount only: the helper touches `document.cookie`, so
 * reading during render would diverge between server and client HTML.
 */
export function LastUsedBadge({ method }: { method: string }) {
    const isLast = React.useSyncExternalStore(
        subscribeNoop,
        () => readIsLastUsed(method),
        () => false
    )

    if (!isLast) return null

    return (
        <Badge variant="secondary" className="ml-2 text-xs font-normal">
            last used
        </Badge>
    )
}

/**
 * Passkey sign-in, offered FIRST and using conditional UI.
 *
 * With `autoFill: true` the browser lists only the passkeys that actually
 * exist for this site in the email field's autofill; an account without one
 * never meets a control that fails. The button is the explicit path for
 * browsers that do not surface the autofill entry.
 */
export function PasskeySignInButton({
    onError,
}: {
    onError: (code: string) => void
}) {
    const hasPasskeyPlugin =
        typeof (authClient as { passkey?: unknown }).passkey !== 'undefined'
    const [busy, setBusy] = React.useState(false)
    const conditionalStarted = React.useRef(false)

    React.useEffect(() => {
        if (!hasPasskeyPlugin || conditionalStarted.current) return
        conditionalStarted.current = true
        void authClient.signIn
            .passkey({ autoFill: true })
            .then((result) => {
                if (result.error) return
                window.location.assign(getPostSignInTarget())
            })
            .catch(() => undefined)
    }, [hasPasskeyPlugin])

    if (!hasPasskeyPlugin) return null

    const handleClick = async () => {
        setBusy(true)
        try {
            const result = await authClient.signIn.passkey({ autoFill: false })
            if (result.error) {
                if (!isCancellation(result.error.message)) {
                    onError(readErrorCode(result.error))
                }
                return
            }
            // Full reload: the session cookie changed, so cached user-scoped
            // data from the previous session must not render.
            window.location.assign(getPostSignInTarget())
        } catch (error) {
            if (!isCancellation(error instanceof Error ? error.message : '')) {
                onError('UNKNOWN')
            }
        } finally {
            setBusy(false)
        }
    }

    return (
        <Button
            type="button"
            className="h-12 w-full text-base"
            disabled={busy}
            onClick={() => void handleClick()}
        >
            {busy ? null : <Fingerprint className="size-4" aria-hidden />}
            <span className={busy ? undefined : 'ml-2'}>
                {busy ? 'Waiting for this device…' : 'Continue with a passkey'}
            </span>
            <LastUsedBadge method="passkey" />
        </Button>
    )
}
