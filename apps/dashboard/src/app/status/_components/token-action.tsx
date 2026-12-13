'use client'

import { useEffect, useRef } from 'react'

import { InlineAlert, Panel } from '@deployer/ui/dashboard'

import {
    useConfirmStatusSubscription,
    useUnsubscribeStatusPage,
} from '@/domains/status-page/hooks'

type TokenActionKind = 'confirm' | 'unsubscribe'

const COPY: Record<
    TokenActionKind,
    { title: string; doneTitle: string; done: string; invalidTitle: string }
> = {
    confirm: {
        title: 'Confirm your subscription',
        doneTitle: 'Subscription confirmed',
        done: 'You will receive status updates for this page. To stop them, use the unsubscribe link in any update message.',
        invalidTitle: 'This confirmation link is invalid or has expired',
    },
    unsubscribe: {
        title: 'Unsubscribe',
        doneTitle: 'Unsubscribed',
        done: 'You will no longer receive status updates from this subscription.',
        invalidTitle: 'This unsubscribe link is invalid or has expired',
    },
}

/**
 * The one-shot action behind a confirmation / unsubscribe link.
 *
 * The token arrives by prop from the server page (which read it from
 * `searchParams`); it is spent exactly once here and never rendered or
 * stored. A missing, spent or expired token gets the same honest refusal —
 * the page does not guess which.
 */
export function TokenAction({
    kind,
    token,
}: {
    kind: TokenActionKind
    token: string | null
}) {
    const confirm = useConfirmStatusSubscription()
    const unsubscribe = useUnsubscribeStatusPage()
    const fired = useRef(false)
    const copy = COPY[kind]
    const mutation = kind === 'confirm' ? confirm : unsubscribe

    useEffect(() => {
        if (token === null || fired.current) return
        fired.current = true
        mutation.mutate(token)
        // The mutation is chosen by `kind`, which never changes for a mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token])

    return (
        <Panel title={copy.title}>
            {token === null ? (
                <InlineAlert tone="danger" title={copy.invalidTitle}>
                    Open the link from the message again, or subscribe on the
                    status page to get a fresh one.
                </InlineAlert>
            ) : mutation.isPending ? (
                <p className="text-muted-foreground text-sm">Working…</p>
            ) : mutation.isSuccess ? (
                <InlineAlert tone="info" title={copy.doneTitle}>
                    {copy.done}
                </InlineAlert>
            ) : mutation.isError ? (
                <InlineAlert tone="danger" title={copy.invalidTitle}>
                    Open the link from the message again, or subscribe on the
                    status page to get a fresh one.
                </InlineAlert>
            ) : (
                <p className="text-muted-foreground text-sm">Working…</p>
            )}
        </Panel>
    )
}
